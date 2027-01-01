import type { System, SimContext } from '../core/engine.ts';
import type { World } from '../sim/world.ts';
import { SERVICE_LABEL } from '../servicos/services-system.ts';
import { makeRng, type Rng } from '../geo/geom.ts';
import { PeakStats, PEAK_H } from './peak-stats.ts';
import { TrafficLog } from './traffic-log.ts';
import { morning, type Diary } from './diary.ts';
import type { Origin } from '../sim/interventions.ts';
import { LESSONS, scenario, type Lesson, type Scenario, type Step, type Tool } from './scenarios.ts';
import BASE from './base.json';

export interface Call {
  id: number; kind: 'transito' | 'escola' | 'cobertura' | 'onibus'; status: 'aberto' | 'resolvido' | 'vencido';
  title: string; x: number; y: number;
  nodes: number[]; facility: number; service: number;
  /** valor de partida, meta e última medida (s, alunos ou fração) */
  base: number; goal: number; now: number;
  /** medidas de trânsito desde a abertura */
  seen: number[];
  /** manhãs seguidas na meta: 1 nas lições, 2 nos demais */
  need: number;
  lesson?: Lesson;
  /** conserto que resolveu na medição prévia, e o trecho a alargar na lição de faixas */
  fix?: string; link?: number;
  /** linha de ônibus do chamado; intervalo no começo (min); [intervalo, embarques] de cada dia útil medido */
  line?: number; headway?: number; tries?: [number, number][];
  opened: number; due: number;
}
/** placar de uma obra viária: espera do pico antes × depois, no local e nos vizinhos */
export interface Work {
  label: string; cost: number; day: number; nodes: number[]; before: number; seen: number[]; after: number;
  near: { label: string; nodes: number[]; before: number; sum: number }[];
  worst: { label: string; before: number; after: number } | null; done: boolean;
  /** feita com o pico em andamento: só conta a partir do dia útil seguinte */
  late: boolean;
}
export interface Week { n: number; traffic: number; services: number; cash: number; total: number; peak: number }
export type Outcome = 'destaque' | 'reeleito' | 'derrota' | 'cassado' | 'falencia';
export interface MandateState {
  approval: number; calls: Call[]; works: Work[]; weeks: Week[]; used: number[]; usedPlaces: string[]; red: number; outcome: Outcome | null; ended: number;
  cov0: number[]; covWeek: number[]; peak0: number; peakSum: number; peakN: number; lastPeak: number; bus0: number; busShare: number; rng: number; nextId: number;
  /** partida guiada: chamados da semana que ainda não abriram, e lições já apresentadas */
  queue: Step[]; taught: Lesson[]; free: boolean;
  /** a segunda etapa da partida guiada (vale voto) já abriu */
  stage2: boolean;
  /** embarques da linha do chamado: total até a última virada e no último dia útil inteiro */
  ride: { mark: number; day: number };
  /** lugares em que o jogador mexeu, como eram antes */
  origins: Origin[];
  /** o que o jogador fez em cada cruzamento e o efeito de cada mudança */
  diary: Diary[];
  /** o jogador já aprendeu a usar o replay (partida guiada) */
  coached: boolean;
}

export const RULES = { start: 50, gain: 36, loss: 48, workdays: 5, cut: 0.8, win: 60, star: 75, lose: 25, redDays: 7, covGoal: 0.7, covRadius: 700, rideGoal: 1.5,
  /** partida guiada: pontos por lição e por chamado da segunda etapa. 40 + 7×3 = 61; resolver 2 dos 3 últimos reelege, resolver 1 não */
  lesson: 3, vote: 10,
  /** obra que piora um cruzamento vizinho tira pontos, fora da partida guiada */
  harm: 2,
  /** lições: um verde da via A (s) e um intervalo do ônibus (min) que bastam; o jogador não os vê, servem aos testes */
  green: 30, headway: 12 };
/** linha da lição de ônibus */
const LESSON_LINE = '222';
/** onde uma única unidade no ponto pedido não alcança 70% dos moradores: não vira chamado */
const HARD: Record<number, RegExp> = { 1: /Monte Rei|São Clemente|Atami|Jardim Paris/, 2: /Portal das Torres|Zona 17|Zona 48/ };
/** soma dias úteis: o prazo não corre no fim de semana */
export const addWorkdays = (day: number, n: number) => { while (n > 0) { if (day % 7 < 5) n--; day++; } return day; };
const clamp = (v: number, a: number, b: number) => Math.max(a, Math.min(b, v));
const mean = (a: number[]) => a.reduce((x, y) => x + y, 0) / a.length;
interface Base { scale: number; peak: number; waits: [number, number][]; pool: { node: number; wait: number; fix: string }[] }
const B = BASE as unknown as Base;

/**
 * Subsistema MANDATO: transforma a simulação em jogo. Toda segunda abre chamados (problemas com lugar, meta e prazo), mede obras,
 * soma a aprovação no domingo e decide a eleição. Só LÊ os outros sistemas e lança dinheiro na economia.
 * Eventos: escuta 'minute', 'day', 'trip:end', 'services:updated', 'intervention'; emite 'mandate:call', 'mandate:week', 'mandate:end', 'work:result'.
 */
export class MandateSystem implements System<World> {
  readonly name = 'mandato';
  readonly rules: Scenario;
  s: MandateState;
  peaks!: PeakStats; /** trânsito gravado, para o replay */ log!: TrafficLog; private ctx!: SimContext<World>;
  private w!: World; private rng: Rng; private bases = new Map<number, number>(B.waits);
  private trip = { n: 0, min: 0, all: 0, bus: 0 };

  constructor(id: string | undefined, seed: number) {
    this.rules = scenario(id); this.rng = makeRng(seed + 77);
    this.s = { approval: this.rules.start ?? RULES.start, calls: [], works: [], weeks: [], used: [], usedPlaces: [], red: 0, outcome: null, ended: -1, cov0: [], covWeek: [], peak0: 0, peakSum: 0, peakN: 0, lastPeak: 0, bus0: 0, busShare: 0, rng: 0, nextId: 1, queue: [], taught: [], free: false, stage2: false, ride: { mark: 0, day: 0 }, origins: [], diary: [], coached: false };
  }
  /** pontos por chamado resolvido ou vencido: atender todos soma 36, perder todos tira 48, em qualquer cenário */
  get solve() { return Math.round(RULES.gain / this.total); }
  get expire() { return Math.round(RULES.loss / this.total); }
  private get total() { return Math.max(1, this.rules.weeks?.flat().length ?? (this.rules.calls.length * this.rules.days) / 7); }
  /** partida guiada: só as ferramentas já apresentadas, até o fim ou até o jogador liberar tudo */
  get guided() { return !!this.rules.weeks && this.on && !this.s.free; }
  /** a ferramenta já foi apresentada? */
  can(t: Tool) { return !this.guided || this.s.taught.some((l) => LESSONS[l].frees === t); }
  /** pontos que este chamado dá, e quantos tira se vencer: lição nunca tira */
  gain(c: Call) { return !this.rules.weeks ? this.solve : c.lesson ? RULES.lesson : RULES.vote; }
  loss(c: Call) { return !this.rules.weeks ? this.expire : c.lesson ? 0 : RULES.vote; }
  /** pontos que a obra tirou por piorar um vizinho */
  harm(k: Work) { return k.worst && this.rules.days && !this.rules.weeks ? RULES.harm : 0; }
  /** o jogador já fez o que o chamado pede; falta o tempo passar e medir */
  acted(c: Call): boolean {
    const N = this.w.traffic.nodes, F = this.w.city.facilities;
    if (c.kind === 'transito') { const s = N.at[c.nodes[0]]; return this.s.works.some((k) => k.day >= c.opened && k.nodes.some((n) => c.nodes.includes(n))) && !(c.lesson === 'verde' && s >= 0 && N.manual[s] && N.mainGreen(s) === LESSONS.verde.green); }
    if (c.kind === 'onibus') return this.w.transit.lines[c.line!].headwayPeak < (c.headway ?? 0);
    if (this.work(c)) return true;
    if (c.kind === 'escola') for (let f = 0; f < F.x.length; f++) if (F.source[f] === 'player' && F.type[f] === 0 && Math.hypot(F.x[f] - c.x, F.y[f] - c.y) < 1500) return true;
    return false;
  }
  /** unidade em construção que atende a este chamado */
  work(c: Call) { return c.kind === 'cobertura' || c.kind === 'escola' ? this.w.services.projects.find((p) => p.type === c.service && Math.hypot(p.x - c.x, p.y - c.y) < (c.kind === 'escola' ? 1500 : RULES.covRadius + 100)) : undefined; }
  /** a obra foi medida e não bastou: sem mexer de novo, o pedido vence */
  short(c: Call): boolean { const k = this.s.works.filter((k) => k.day >= c.opened && k.nodes.some((n) => c.nodes.includes(n))).at(-1); return c.status === 'aberto' && c.kind === 'transito' && !!k?.seen.length && c.now > c.goal; }
  /** nada aberto nem por vir: o jogador pode ir direto para a eleição */
  get canVote() { return this.on && !!this.rules.weeks && this.s.stage2 && !this.s.queue.length && !this.open.length; }
  /** antecipa a eleição: fecha a conta da semana em curso e decide */
  vote() { if (!this.canVote) return; const d = this.w.clock.day; this.closeWeek(d, this.ctx); this.finish(this.verdict(), d + 1, this.ctx); }
  /** há eleição e ela ainda não aconteceu */
  get on() { return this.rules.days > 0 && !this.s.outcome; }
  get open() { return this.s.calls.filter((c) => c.status === 'aberto'); }

  init(ctx: SimContext<World>) {
    this.w = ctx.world; this.ctx = ctx; const { bus, clock } = ctx, s = this.s; this.peaks = new PeakStats(this.w); this.log = new TrafficLog(this.w);
    if (this.rules.balance) this.w.econ.budget.balance = this.rules.balance;
    if (this.rules.transfer) this.w.econ.transferPerCapita = this.rules.transfer;
    if (this.rules.weeks) for (const L of Object.values(LESSONS)) if (L.green) { this.w.traffic.setGreen(L.node!, L.green); for (const n of this.w.traffic.nodes.nodesAt(L.node!)) this.bases.set(n, L.wait!); }
    s.cov0 = this.w.services.cityCoverage.slice(0, 3); s.covWeek = [...s.cov0]; if (this.w.config.scale === B.scale) s.peak0 = B.peak;
    const inPeak = () => !clock.isWeekend && clock.hour >= PEAK_H[0] && clock.hour < PEAK_H[1];
    bus.on('minute', ({ minuteOfDay }) => { this.log.minute(clock.day, minuteOfDay); if (inPeak()) this.peaks.sample(); if (minuteOfDay === PEAK_H[1] * 60 && !clock.isWeekend) this.closePeak(ctx); });
    bus.on('trip:end', (e) => { if (e.mode === 'car' && inPeak()) { this.trip.n++; this.trip.min += e.minutes; } if (!clock.isWeekend) { this.trip.all++; if (e.mode === 'bus') this.trip.bus++; } });
    bus.on('intervention', (e) => { if (e.nodes.length) this.addWork(e.label, e.cost, e.nodes); this.flow(ctx); });
    bus.on('intervention:undone', (e) => { const i = this.s.works.map((x) => x.label).lastIndexOf(e.label); if (i >= 0) this.s.works.splice(i, 1); });
    bus.on('intervention:reverted', (e) => { this.s.works = this.s.works.filter((k) => k.done || !k.nodes.some((n) => e.nodes.includes(n))); });
    bus.on('services:updated', () => this.checkServices(ctx));
    bus.on('day', ({ day }) => this.onDay(day, ctx));
    if (this.on) this.openWeek(clock.day, ctx);
  }

  // ---------------- medidas ----------------
  /** espera do pico (s) no cruzamento: última medida, ou a referência medida antes do jogo */
  peakWait(nodes: number[]): number { const v = this.peaks.wait(nodes); if (!Number.isNaN(v)) return v; for (const n of nodes) { const b = this.bases.get(n); if (b !== undefined) return b; } return NaN; }

  private closePeak(ctx: SimContext<World>) {
    const s = this.s, day = ctx.clock.day; if (!this.peaks.close(day)) { this.trip.n = this.trip.min = 0; return; }
    if (this.trip.n) { s.lastPeak = this.trip.min / this.trip.n; s.peak0 ||= s.lastPeak; s.peakSum += s.lastPeak; s.peakN++; } this.trip.n = this.trip.min = 0;
    morning(s.diary, ctx.clock.t, day * 86400 + PEAK_H[0] * 3600, this.open.filter((c) => c.kind === 'transito'), (ns) => this.peaks.wait(ns));
    for (const c of this.open) if (c.kind === 'transito') { c.now = this.peaks.wait(c.nodes); c.seen.push(c.now); const acted = !c.lesson || this.acted(c); /* lição não se resolve sozinha num dia de sorte */ if (acted && c.seen.length >= c.need && c.seen.slice(-c.need).every((x) => x <= c.goal)) this.resolve(c, ctx); else ctx.bus.emit('mandate:call', { id: c.id, status: 'medido' }); }
    for (const k of s.works) {
      if (k.done) continue; if (k.late) { k.late = false; continue; }
      k.seen.push(this.peaks.wait(k.nodes)); for (const n of k.near) n.sum += this.peaks.wait(n.nodes);
      if (k.seen.length < 2) continue;
      k.after = mean(k.seen); k.done = true; const L = k.near.map((n) => ({ label: n.label, before: n.before, after: n.sum / k.seen.length })).sort((a, b) => b.after - b.before - (a.after - a.before))[0];
      k.worst = L && L.after - L.before > 4 ? L : null; if (this.on) s.approval = clamp(s.approval - this.harm(k), 0, 100); ctx.bus.emit('work:result', { index: s.works.indexOf(k) });
    }
  }
  private addWork(label: string, cost: number, nodes: number[]) {
    const s = this.s, w = this.w, N = w.traffic.nodes, g = w.graph, all = [...new Set(nodes.flatMap((n) => N.nodesAt(n)))], day = w.clock.day, h = w.clock.hour, late = !w.clock.isWeekend && h >= PEAK_H[0] - 0.25 && h < PEAK_H[1];
    // mexer de novo no mesmo lugar antes de sair o placar é a mesma obra: recomeça a medida
    const same = s.works.find((k) => !k.done && k.nodes.some((n) => all.includes(n)));
    if (same) { same.cost += cost; same.label = label; same.day = day; same.late = late; same.seen = []; for (const n of same.near) n.sum = 0; return; }
    const before = this.open.find((c) => c.kind === 'transito' && c.nodes.some((n) => all.includes(n)))?.base ?? this.peakWait(all), near: Work['near'] = [], seen = new Set(all);
    for (const n of g.nodesWithin(g.nodeX[all[0]], g.nodeY[all[0]], 800)) {
      if (seen.has(n) || (N.at[n] < 0 && g.linksAt(n).length < 3)) continue; const ns = N.nodesAt(n); ns.forEach((m) => seen.add(m));
      const b = this.peakWait(ns); if (!Number.isNaN(b) && (this.peaks.days.length ? this.peaks.lost(ns) > 1 : true)) near.push({ label: N.label(ns), nodes: [...ns], before: b, sum: 0 });
    }
    const k: Work = { label, cost, day, nodes: all, before, seen: [], after: NaN, near: near.slice(0, 40), worst: null, done: false, late };
    if (Number.isNaN(before)) return; // sem referência: não dá para comparar
    s.works.push(k); if (s.works.length > 40) s.works.shift();
  }

  // ---------------- chamados ----------------
  private openWeek(day: number, ctx: SimContext<World>) {
    const W = this.rules.weeks; if (W) { if (day === 0) { this.s.queue.push(...W[0]); this.flow(ctx); } return; }
    for (const t of this.rules.calls) this.openCall(t, day, ctx);
    this.s.rng = this.rng.state;
  }
  /**
   * Partida guiada: uma tarefa por vez. O próximo chamado chega assim que o atual está feito (falta só medir) ou parado há dois dias.
   * Exceção: depois do primeiro semáforo, o jogador vê o resultado antes de seguir. Acabou a fila de lições, abre a segunda etapa inteira.
   */
  private flow(ctx: SimContext<World>) {
    const s = this.s, W = this.rules.weeks, day = ctx.clock.day; if (!W || !this.on || s.stage2) return;
    while (this.open.every((c) => (this.acted(c) && c.lesson !== 'instalar') || day - c.opened >= 2)) {
      if (!s.queue.length) { s.stage2 = true; for (const t of W[1] ?? []) this.openCall(t, day, ctx); break; }
      // a lição do ônibus precisa de um dia útil medido: enquanto não há, passa a seguinte; na segunda semana, desiste dela
      const i = s.queue.findIndex((t) => t !== 'onibus' || s.ride.day >= 100 || day >= 8); if (i < 0) break;
      if (this.openCall(s.queue.splice(i, 1)[0], day, ctx)) break; // o que não couber na cidade de agora é pulado
    }
    s.rng = this.rng.state;
  }
  private openCall(t: Step, day: number, ctx: SimContext<World>): boolean {
    let c: Call | null;
    if (t in LESSONS) {
      const l = t as Lesson, L = LESSONS[l]; if (!this.s.taught.includes(l)) this.s.taught.push(l);
      c = L.node !== undefined ? this.trafficCall(day, [L.node]) : l === 'escola' ? this.schoolCall(day) : l === 'onibus' ? this.busCall(day) : this.coverCall(day, l === 'saude' ? 1 : 2);
      if (c) { c.lesson = l; c.need = 1; c.link = L.link; if (L.cut) c.goal = c.base * L.cut; }
    } else {
      const traffic = t === 't' || (t === '?' && this.rng.next() < 0.5);
      c = traffic ? this.trafficCall(day) ?? this.serviceCall(day) : this.serviceCall(day) ?? this.trafficCall(day);
    }
    if (c) { this.s.calls.push(c); ctx.bus.emit('mandate:call', { id: c.id, status: 'aberto' }); } return !!c;
  }
  private blank(day: number): Call { return { id: this.s.nextId++, kind: 'transito', status: 'aberto', title: '', x: 0, y: 0, nodes: [], facility: -1, service: -1, base: 0, goal: 0, now: 0, seen: [], need: 2, opened: day, due: addWorkdays(day, RULES.workdays) }; }

  private trafficCall(day: number, only?: number[]): Call | null {
    const N = this.w.traffic.nodes, g = this.w.graph;
    const kept = this.rules.weeks?.flat().map((l) => LESSONS[l as Lesson]?.node) ?? []; // cruzamentos guardados para as lições
    const own = Object.values(LESSONS).filter((l) => l.node !== undefined && l.wait && !B.pool.some((p) => p.node === l.node)).map((l) => ({ node: l.node!, wait: l.wait!, fix: l.link !== undefined ? 'faixas' : 'verde+' })); // lições fora da lista medida
    const off = (p: { node: number; fix: string }) => p.fix.startsWith('sinal') && N.at[p.node] >= 0; // só se resolve retirando o semáforo, o que a partida guiada não ensina
    const ok = [...B.pool, ...(only ? own : [])].filter((p) => (only ? only.includes(p.node) : !kept.includes(p.node) && (this.can('unsignal') || !off(p))) && !this.s.used.includes(p.node) && (only || !this.peaks.days.length || this.peaks.wait(N.nodesAt(p.node)) >= 0.9 * p.wait));
    const pref = this.rules.nodes && !only ? ok.filter((p) => this.rules.nodes!.includes(p.node)) : this.rules.street ? ok.filter((p) => N.streets(N.nodesAt(p.node)).some((x) => x.includes(this.rules.street!))) : [];
    const L = pref.length ? pref : ok; if (!L.length) return null;
    const p = L[Math.min(L.length - 1, Math.floor(this.rng.next() ** 1.5 * L.length))]; // a lista vem do pior para o melhor
    this.s.used.push(p.node); const c = this.blank(day);
    c.nodes = [...N.nodesAt(p.node)]; c.x = g.nodeX[p.node]; c.y = g.nodeY[p.node]; c.title = N.label(c.nodes); c.fix = p.fix;
    const D = this.peaks.days.map((_, k) => this.peaks.wait(c.nodes, k)); c.base = c.now = mean([this.bases.get(p.node) ?? p.wait, ...D]); // média: um dia ruim ao acaso não vira chamado que se resolve sozinho
    c.goal = c.base * RULES.cut; return c;
  }
  private serviceCall(day: number): Call | null { return this.rng.next() < 0.4 ? this.schoolCall(day) ?? this.coverCall(day) : this.coverCall(day) ?? this.schoolCall(day); }
  private schoolCall(day: number): Call | null {
    const F = this.w.city.facilities, A = this.w.agents, L: number[] = [];
    for (let f = 0; f < F.x.length; f++) { const x = A.schoolExcess(f); if (x >= 60 && x <= 400 && !this.s.usedPlaces.includes(`e${f}`) && F.source[f] === 'osm:school' && F.name[f]) L.push(f); }
    if (!L.length) return null; const f = L[this.rng.int(L.length)]; this.s.usedPlaces.push(`e${f}`);
    const c = this.blank(day); c.kind = 'escola'; c.facility = f; c.service = 0; c.x = F.x[f]; c.y = F.y[f]; c.title = F.name[f]; c.base = c.now = A.schoolExcess(f); return c;
  }
  private boarded(id: number) { return this.w.transit.pair(id).reduce((a, l) => a + l.boardings, 0); }
  private get lessonLine() { return this.w.transit.lines.find((l) => l.ref === LESSON_LINE && l.active && !l.back); }
  /** aumentar em 50% os embarques da linha num dia útil inteiro */
  private busCall(day: number): Call | null {
    const l = this.lessonLine; if (!l || this.s.ride.day < 100) return null; const c = this.blank(day), m = l.stopX.length >> 1;
    c.kind = 'onibus'; c.line = l.id; c.headway = l.headwayPeak; c.tries = [[l.headwayPeak, Math.round(this.s.ride.day)]]; c.title = `Linha ${l.ref}`; c.x = l.stopX[m]; c.y = l.stopY[m]; c.base = c.now = this.s.ride.day; c.goal = Math.round(c.base * RULES.rideGoal); return c;
  }
  private coverCall(day: number, only?: number): Call | null {
    const S = this.w.city.sectors, V = this.w.services, type = only ?? 1 + this.rng.int(2), L: number[] = []; let i = -1, v = 1, name = '';
    for (let k = 0; k < S.id.length; k++) if (S.urban[k] && S.pop[k] >= 500 && V.sectorCoverage[type][k] < 0.1) L.push(k);
    while (L.length && i < 0) { // sorteia até achar uma região mal atendida e ainda não usada
      const k = L.splice(this.rng.int(L.length), 1)[0], nm = this.placeName(S.cx[k], S.cy[k], k); if (this.s.usedPlaces.includes(`c${type}${nm}`) || HARD[type].test(nm)) continue;
      const x = V.coverageAround(type, S.cx[k], S.cy[k], RULES.covRadius); if (x < 0.3) { i = k; v = x; name = nm; }
    }
    if (i < 0) return null; this.s.usedPlaces.push(`c${type}${name}`);
    const c = this.blank(day); c.kind = 'cobertura'; c.service = type; c.x = S.cx[i]; c.y = S.cy[i]; c.title = `${SERVICE_LABEL[type]}: ${name}`; c.base = c.now = v; c.goal = RULES.covGoal; return c;
  }
  /** nome do bairro (IBGE) ou, sem ele, a via importante mais próxima */
  private placeName(x: number, y: number, sector: number): string {
    const S = this.w.city.sectors, g = this.w.graph; if (S.name[sector] && S.name[sector] !== this.w.city.meta.name && S.name[sector] !== 'Maringá') return S.name[sector];
    let best = '', bs = Infinity; for (const n of g.nodesWithin(x, y, 900)) for (const l of g.linksAt(n)) if (g.data.nameIdx[l] >= 0) { const d = Math.hypot(g.nodeX[n] - x, g.nodeY[n] - y) + g.data.cls[l] * 120; if (d < bs) { bs = d; best = g.name(l); } }
    return best ? `região da ${best}` : 'região sem nome';
  }

  private checkServices(ctx: SimContext<World>) {
    for (const c of this.open) if (c.kind === 'cobertura') { c.now = this.w.services.coverageAround(c.service, c.x, c.y, RULES.covRadius); if (c.now >= c.goal) this.resolve(c, ctx); }
  }
  private resolve(c: Call, ctx: SimContext<World>) {
    c.status = 'resolvido'; if (!this.on) return;
    this.s.approval = clamp(this.s.approval + this.gain(c), 0, 100); ctx.bus.emit('mandate:call', { id: c.id, status: c.status }); this.flow(ctx);
  }

  // ---------------- calendário ----------------
  private onDay(day: number, ctx: SimContext<World>) {
    const s = this.s; if (this.trip.all) { s.busShare = this.trip.bus / this.trip.all; s.bus0 ||= s.busShare; this.trip.all = this.trip.bus = 0; }
    if (!this.on) return;
    const l = this.lessonLine; if (l) { const n = this.boarded(l.id); if ((day + 6) % 7 < 5) s.ride.day = Math.max(0, n - s.ride.mark); s.ride.mark = n; }
    for (const c of this.open) {
      if (c.kind === 'onibus' && (day + 6) % 7 < 5) { c.now = s.ride.day; c.seen.push(c.now); (c.tries ??= []).push([this.w.transit.lines[c.line!].headwayPeak, Math.round(c.now)]); if (c.tries.length > 5) c.tries.splice(1, 1); if (c.now >= c.goal) { this.resolve(c, ctx); continue; } ctx.bus.emit('mandate:call', { id: c.id, status: 'medido' }); }
      if (c.kind === 'escola') { c.now = this.w.agents.schoolExcess(c.facility); if (c.now === 0) { this.resolve(c, ctx); continue; } }
      if (day >= c.due) { c.status = 'vencido'; s.approval = clamp(s.approval - this.loss(c), 0, 100); ctx.bus.emit('mandate:call', { id: c.id, status: c.status }); }
    }
    s.red = this.w.econ.budget.balance < 0 ? s.red + 1 : 0;
    if (s.red >= RULES.redDays) return this.finish('falencia', day, ctx);
    if (day % 7 === 0) this.closeWeek(day, ctx);
    if (s.approval < RULES.lose) return this.finish('cassado', day, ctx);
    if (day >= this.rules.days) return this.finish(this.verdict(), day, ctx);
    if (day % 7 === 0) this.openWeek(day, ctx); this.flow(ctx);
  }
  private verdict(): Outcome { const s = this.s; return this.rules.busShare && s.busShare < this.rules.busShare ? 'derrota' : s.approval >= RULES.star ? 'destaque' : s.approval >= RULES.win ? 'reeleito' : 'derrota'; }
  private closeWeek(day: number, ctx: SimContext<World>) {
    const s = this.s, V = this.w.services.cityCoverage, peak = s.peakN ? s.peakSum / s.peakN : s.peak0;
    const traffic = Math.round(clamp((s.peak0 / Math.max(0.1, peak) - 1) * 50, this.rules.weeks ? 0 : -5 /* na partida guiada, o balanço não tira pontos por um trânsito que o jogador ainda aprende a mexer */, 5)), services = Math.round(clamp((mean([0, 1, 2].map((t) => V[t] - s.covWeek[t]))) * 100, 0, 5)), cash = this.w.econ.budget.balance < 0 ? -5 : 0;
    const wk: Week = { n: Math.ceil(day / 7) || 1, traffic: traffic || 0, services, cash, total: traffic + services + cash, peak }; s.weeks.push(wk); s.approval = clamp(s.approval + wk.total, 0, 100);
    s.covWeek = V.slice(0, 3); s.peakSum = s.peakN = 0; ctx.bus.emit('mandate:week', { n: wk.n });
  }
  private finish(o: Outcome, day: number, ctx: SimContext<World>) { this.s.outcome = o; this.s.ended = day; ctx.bus.emit('mandate:end', { outcome: o }); }

  // ---------------- salvar ----------------
  serialize(): MandateState { this.s.rng = this.rng.state; return JSON.parse(JSON.stringify(this.s)); }
  restore(s: MandateState) { this.s = { ...this.s, ...JSON.parse(JSON.stringify(s)) }; for (const c of this.s.calls) c.need ??= 2; const l = this.lessonLine; this.s.ride.mark = l ? this.boarded(l.id) : 0; /* o contador da linha recomeça ao abrir */ for (const k of this.s.works) k.after ??= NaN; this.rng.state = s.rng; }
}
