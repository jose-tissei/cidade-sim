import type { World } from '../sim/world.ts';
import { JunctionPreview } from '../trafego/previa.ts';
import { emptyFlow, LOG, problems, type Flow, type Tape } from '../mandato/traffic-log.ts';

/** o que é problema: carros esperando num cruzamento, km de vias principais lentas na cidade */
const FLOOR = { junction: 6, city: 3 };
const STEP = LOG.step * 60;

/** Replay: repassa um período gravado, de `from` até `to`, em laço. Com um cruzamento aberto, os carros dele são simulados de novo com o controle de agora; no resto, valem as cores e as quantidades gravadas. */
export class Replay {
  tape!: Tape; from = 0; to = 0; /** s do dia */ t = 0; speed = 10; paused = false;
  /** por retrato, para a curva; e os trechos ruins do dia, do pior para o menos ruim */
  series: number[] = []; bad: [number, number][] = [];
  /** dias e trechos para escolher: [dia, k-ésimo pior trecho ou −1 = tudo, de, até] */
  readonly menu: [number, number, number, number][][];
  /** por chegada: quanto a espera gravada muda com o controle de agora (previsão), num dia gravado antes da mudança; assim a fila já aparece do tamanho novo */
  gain: ((d: Tape) => Map<number, number> | null) | null = null;
  readonly flow: Flow; preview: JunctionPreview | null = null; private fed = -1;
  constructor(private w: World, /** o que dá para rever */ readonly tapes: Tape[], readonly nodes: number[], private approaches: number[], /** abriu sozinho com o cruzamento */ readonly auto: boolean, /** velocidade do jogo antes do replay */ readonly back = 0) {
    this.flow = emptyFlow(w.graph.nE); this.menu = tapes.map((d, i) => [...this.measure(d).bad.map(([a, b], k): [number, number, number, number] => [i, k, d.time(a), d.time(b)]), [i, -1, d.t0, d.end]]);
    this.open(Math.max(0, tapes.findIndex((d) => d.ref || d.end >= 9 * 3600)));
  }
  /** continua do ponto em que `o` estava, se o dia dele também existe aqui */
  like(o: Replay): this { const i = this.tapes.findIndex((d) => d.day === o.tape.day); this.speed = o.speed; this.paused = o.paused; if (i >= 0) { this.open(i); this.from = o.from; this.to = o.to; this.seek(o.t); } return this; }
  get junction() { return this.nodes.length > 0; }
  private floor() { return this.junction ? FLOOR.junction : FLOOR.city; }
  measure(d: Tape) { const v = d.series(this.junction ? this.approaches : undefined); return { v, bad: problems(v, this.floor()) }; }
  /** escolhe o dia e o trecho: o k-ésimo pior; −1 = o dia todo */
  open(i: number, k = 0) {
    const d = (this.tape = this.tapes[i]), m = this.measure(d); this.series = m.v; this.bad = m.bad; const b = m.bad[k];
    if (b) this.span(d.time(b[0]), d.time(b[1])); else if (k < 0) this.span(d.t0, d.end); else { const a = Math.max(d.t0, Math.min(d.end - STEP, 7 * 3600)); this.span(a, Math.min(d.end, a + 5400)); }
  }
  /** passa a repetir de `a` até `b` */
  span(a: number, b: number) { const d = this.tape; this.from = Math.max(d.t0, Math.min(d.end - STEP, a)); this.to = Math.min(d.end, Math.max(this.from + STEP, b)); this.seek(this.from); }
  /** repete só a volta do pior momento do trecho aberto */
  peak() { let k = 0, m = -1; this.series.forEach((v, i) => { const t = this.tape.time(i); if (t >= this.from && t <= this.to && v > m) { m = v; k = i; } }); const t = this.tape.time(k); this.span(t - 300, t + 900); return this; }
  /** `rough`: arrastando a linha do tempo; as ruas mudam na hora e quem refaz os carros do cruzamento é `settle`, a cada quadro */
  seek(t: number, rough = false) {
    this.t = Math.max(this.from, Math.min(this.to, t)); this.fed = this.t; this.read(); if (rough) this.late = this.junction; else this.remake();
  }
  /** os carros do cruzamento ainda são os de outra hora */
  private late = false; private made = 0; private cost = 0;
  private remake() { const a = performance.now(); this.late = false; this.preview = this.junction ? new JunctionPreview(this.w, this.nodes, this.approaches, this.flow, this.t) : null; this.made = performance.now(); this.cost = this.made - a; }
  /** durante o arraste: refaz os carros para a hora mostrada, com folga para um celular lento não travar */
  settle() { if (this.late && performance.now() - this.made > Math.max(90, this.cost * 4)) this.remake(); }
  private read() { this.tape.frame(this.t, this.flow); this.gain?.(this.tape)?.forEach((r, e) => { this.flow.wait[e] *= r; }); }
  /** `s` segundos de verdade */
  advance(s: number) {
    if (this.paused) return; const d = s * this.speed; if (this.t + d >= this.to) return this.seek(this.from);
    this.t += d; if (this.t - this.fed > 20) { this.fed = this.t; this.read(); this.preview?.feed(); } this.preview?.advance(d);
  }
}
