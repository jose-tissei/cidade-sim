import type { World } from '../sim/world.ts';
import type { PeakSnap } from '../trafego/previa.ts';
import REF from './pico.json';

/** o trânsito é gravado das 5h às 22h, um retrato a cada 15 min */
export const LOG = { from: 5 * 60, to: 22 * 60, step: 15 } as const;
/** dias guardados, contando o de hoje */
const KEEP = 4;
const STEP = LOG.step * 60;

/** movimento da rede num instante: `jam` = lentidão por aresta, de 0 a 1 */
export interface Flow extends PeakSnap { jam: Float32Array }
export const emptyFlow = (nE: number): Flow => ({ inflow: new Float32Array(nE), wait: new Float32Array(nE), jam: new Float32Array(nE), lanes: new Uint8Array(nE) });

// 1 byte por medida, em escala de raiz: erro de ~2% no meio da faixa. Fluxo até 6.500 carros/h, espera até 1.300 s.
const FLOW_K = 0.1, WAIT_K = 0.02, code = (v: number, k: number) => Math.min(255, Math.round(Math.sqrt(Math.max(0, v) / k)));
const table = (k: number) => Float32Array.from({ length: 256 }, (_, i) => i * i * k), FLOW = table(FLOW_K), WAIT = table(WAIT_K);
interface Slice { flow: Uint8Array; wait: Uint8Array; jam: Uint8Array; /** km de vias principais lentas */ km: number }

/** Um dia gravado (ou a manhã típica, medida antes do jogo e só nos cruzamentos que podem virar chamado). */
export class Tape {
  readonly slices: Slice[] = []; lanes: Uint8Array;
  constructor(/** −1 = manhã típica */ readonly day: number, /** s do dia do primeiro retrato */ readonly t0: number, lanes: Uint8Array) { this.lanes = lanes.slice(); }
  get ref() { return this.day < 0; }
  get end() { return this.t0 + (this.slices.length - 1) * STEP; }
  time(i: number) { return this.t0 + i * STEP; }
  /** o retrato na hora `t` (s do dia), interpolado entre os dois gravados */
  frame(t: number, o: Flow): Flow {
    const x = Math.max(0, Math.min(this.slices.length - 1, (t - this.t0) / STEP)), i = Math.floor(x), f = x - i, a = this.slices[i], b = this.slices[Math.min(this.slices.length - 1, i + 1)];
    for (let e = 0; e < o.inflow.length; e++) { o.inflow[e] = FLOW[a.flow[e]] * (1 - f) + FLOW[b.flow[e]] * f; o.wait[e] = WAIT[a.wait[e]] * (1 - f) + WAIT[b.wait[e]] * f; o.jam[e] = (a.jam[e] * (1 - f) + b.jam[e] * f) / 255; }
    o.lanes.set(this.lanes); return o;
  }
  /** por retrato: carros esperando nestas chegadas ou, sem chegadas, km de vias principais lentas na cidade */
  series(edges?: number[]): number[] { return this.slices.map((s) => (edges ? edges.reduce((n, e) => n + (FLOW[s.flow[e]] * WAIT[s.wait[e]]) / 3600, 0) : s.km)); }
}

/** Trechos [de, até] (índices) em que a série fica ruim, do pior para o menos ruim. `floor`: abaixo disto não é problema. */
export function problems(v: number[], floor: number): [number, number][] {
  const max = Math.max(0, ...v), lim = Math.max(floor, max * 0.45), R: [number, number][] = []; if (max < floor) return R;
  v.forEach((x, i) => { if (x < lim) return; const l = R[R.length - 1]; if (l && i - l[1] <= 2) l[1] = i; else R.push([i, i]); });
  const top = (r: [number, number]) => Math.max(...v.slice(r[0], r[1] + 1));
  return R.sort((a, b) => top(b) - top(a)).slice(0, 3).map(([a, b]) => [Math.max(0, a - 1), Math.min(v.length - 1, b + 1)]);
}

/** a cidade toda no pico de uma manhã típica (7h30), medida antes do jogo: a lição das cores precisa de ruas cheias, e o jogo começa às 6h45 */
export async function typicalPeak(nE: number): Promise<{ t: number; flow: Flow } | null> {
  const R = (await import('./manha.json')).default, raw = (s: string) => Uint8Array.from(atob(s), (c) => c.charCodeAt(0)), J = raw(R.jam), Q = raw(R.flow); if (J.length !== nE) return null; // dados de outra versão das ruas
  const flow = emptyFlow(nE); for (let e = 0; e < nE; e++) { flow.jam[e] = J[e] / 252; flow.inflow[e] = Q[e] * 20; } return { t: R.t, flow };
}

/** Grava o trânsito da cidade para o replay. Não entra no jogo salvo. */
export class TrafficLog {
  /** [0] = o mais recente, que pode ser o dia em curso */
  days: Tape[] = []; private lanes0: Uint8Array; private main: number[] = [];
  constructor(private w: World) { const g = w.graph; this.lanes0 = g.eLanes.slice(); for (let e = 0; e < g.nE; e++) if (g.eCls[e] <= 4) this.main.push(e); }
  /** a cada minuto simulado */
  minute(day: number, m: number) {
    if (m < LOG.from || m > LOG.to || m % LOG.step) return; const { inflow, wait, congestion } = this.w.traffic, g = this.w.graph;
    let d = this.days[0]; if (!d || d.day !== day) { this.days.unshift((d = new Tape(day, m * 60, g.eLanes))); this.days.length = Math.min(this.days.length, KEEP); }
    const n = inflow.length, s: Slice = { flow: new Uint8Array(n), wait: new Uint8Array(n), jam: new Uint8Array(n), km: 0 };
    for (let e = 0; e < n; e++) { s.flow[e] = code(inflow[e], FLOW_K); s.wait[e] = code(wait[e], WAIT_K); s.jam[e] = Math.max(0, Math.min(255, Math.round(congestion[e] * 255))); }
    for (const e of this.main) if (congestion[e] >= 0.4) s.km += g.eLen[e] / 1000;
    d.slices.push(s); d.lanes = g.eLanes.slice();
  }
  /** manhã típica deste cruzamento, medida antes do jogo; null = não é um cruzamento de chamado */
  reference(nodes: number[]): Tape | null {
    const R = REF as unknown as { t0: number; nodes: Record<string, { e: number[]; q: number[][]; w: number[][] }> }, r = nodes.map((n) => R.nodes[n]).find((x) => x); if (!r) return null;
    const nE = this.w.graph.nE, T = new Tape(-1, R.t0, this.lanes0); r.q[0].forEach((_, i) => { const s: Slice = { flow: new Uint8Array(nE), wait: new Uint8Array(nE), jam: new Uint8Array(nE), km: 0 }; r.e.forEach((e, k) => { s.flow[e] = code(r.q[k][i], FLOW_K); s.wait[e] = code(r.w[k][i], WAIT_K); }); T.slices.push(s); }); return T;
  }
  /** o que dá para rever: dias gravados e, enquanto nenhuma manhã inteira foi gravada, a manhã típica do cruzamento */
  tapes(nodes: number[]): Tape[] {
    const L = this.days.filter((d) => d.slices.length > 2), r = nodes.length && !L.some((d) => d.t0 <= 7 * 3600 && d.end >= 9 * 3600 && d.day % 7 < 5) ? this.reference(nodes) : null; return r ? [r, ...L] : L;
  }
}
