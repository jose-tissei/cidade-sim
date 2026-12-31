import type { System, SimContext } from '../core/engine.ts';
import type { World } from '../sim/world.ts';
import type { Mode, Purpose } from '../core/events.ts';
import { PK, isRes } from '../populacao/places.ts';
import { ROLE, sampleRole } from '../populacao/demografia.ts';
import { PointGrid, type Rng } from '../geo/geom.ts';
import { VK } from '../trafego/traffic-system.ts';
import { chooseMode, WALK_SPEED } from './mode-choice.ts';

export const ST = { IDLE: 0, CAR: 1, WALK: 2, ACCESS: 3, WAIT: 4, BUS: 5, EGRESS: 6 } as const;
const PURPOSES: Purpose[] = ['work', 'school', 'errand', 'leisure', 'home'];
const P = { work: 0, school: 1, errand: 2, leisure: 3, home: 4 } as const;
const OCCUPANCY = 1.3;
/** distância máxima (m) de casa para um aluno ser transferido para a escola nova */
const TRANSFER_M = 3000;

/** uma saída: quem, para onde e, depois de preparada, como */
interface Departure { a: number; dest: number; purpose: number; stay: number; from?: number; mode?: ReturnType<typeof chooseMode>; ride?: ReturnType<World['transit']['findRide']>; path?: number[] }

/**
 * Subsistema AGENTES. Cada agente representa `scale` pessoas (amostragem agregada: 1 agente ≈ 8 habitantes).
 * Atributos: casa, trabalho, escola, papel (idade), acesso a carro. Rotina diária = até 2 "tours" (ida, permanência, volta).
 * Decide modo (logit sobre tempos estimados) e dispara a viagem no subsistema correspondente (tráfego / transporte público / a pé).
 * Eventos: emite 'trip:start' e 'trip:end'; escuta 'minute', 'day', 'vehicle:arrived', 'vehicle:blocked', 'transit:alighted'.
 */
export class AgentSystem implements System<World> {
  readonly name = 'agentes';
  n = 0;
  readonly scale: number;
  // identidade
  home!: Int32Array; work!: Int32Array; school!: Int32Array; role!: Uint8Array; carAccess!: Uint8Array; alive!: Uint8Array;
  // estado
  at!: Int32Array; state!: Uint8Array; dest!: Int32Array; purpose!: Uint8Array; mode!: Uint8Array; veh!: Int32Array;
  tripStart!: Float64Array; tripDist!: Float32Array;
  wsx!: Float32Array; wsy!: Float32Array; wex!: Float32Array; wey!: Float32Array; wst!: Float64Array; wdur!: Float32Array;
  // plano do dia (2 tours/agente)
  tDep!: Int16Array; tDest!: Int32Array; tStay!: Int16Array; tPurp!: Uint8Array;
  private rideBoard!: Int32Array; private rideLine!: Int32Array; private rideAlight!: Int32Array;
  private departures: number[][] = Array.from({ length: 1440 }, () => []);
  private wheel = new Map<number, number[]>();
  private w!: World;
  private rng!: Rng;
  private commercial: number[] = []; private commGrid!: PointGrid;
  private jobCum: Float64Array = new Float64Array(0); private jobIds: number[] = [];
  private schoolFilled: Float64Array = new Float64Array(0);
  /** alunos matriculados numa escola (índice da unidade) */
  enrolled(f: number) { return this.schoolFilled[f] ?? 0; }
  /** alunos acima das vagas (vagas ESTIMADAS: o OSM não informa) */
  schoolExcess(f: number) { const F = this.w.city.facilities; return F.type[f] === 0 ? Math.max(0, this.enrolled(f) - F.cap[f]) : 0; }
  private recountSchools() {
    this.schoolFilled = new Float64Array(this.w.city.facilities.x.length + 4096); const { places } = this.w.pop;
    for (let a = 0; a < this.n; a++) if (this.alive[a] && this.school[a] >= 0) { const f = places.facility[this.school[a]]; if (f >= 0) this.schoolFilled[f] += this.scale; }
  }
  /** quem mudaria para uma escola nova em (x, y), pela mesma regra de `transferStudents`, sem mudar ninguém: alunos que saem da escola `from`, de todas, e as casas deles */
  wouldMove(x: number, y: number, cap: number, from: number): { mine: number; all: number; walk: number; homes: number[] } {
    const { places } = this.w.pop, left = new Map<number, number>(), cand: [number, number][] = [], homes: number[] = []; let mine = 0, all = 0, walk = 0;
    for (let a = 0; a < this.n; a++) { if (!this.alive[a] || this.school[a] < 0 || (this.role[a] !== ROLE.student && this.role[a] !== ROLE.kinder)) continue; const g = places.facility[this.school[a]]; if (g < 0 || !this.schoolExcess(g)) continue; const d = Math.hypot(places.x[this.home[a]] - x, places.y[this.home[a]] - y); if (d < TRANSFER_M) cand.push([d, a]); }
    cand.sort((p, q) => p[0] - q[0]);
    for (const [d, a] of cand) { if (all + this.scale > cap) break; const g = places.facility[this.school[a]], e = left.get(g) ?? this.schoolExcess(g); if (e <= 0) continue; left.set(g, e - this.scale); all += this.scale; if (g === from) { mine += this.scale; walk += d * this.scale; homes.push(places.x[this.home[a]], places.y[this.home[a]]); } }
    return { mine, all, walk: mine ? walk / mine : 0, homes };
  }
  /** casas dos alunos de uma escola: x, y alternados */
  homesOf(f: number): number[] { const { places } = this.w.pop, P: number[] = []; for (let a = 0; a < this.n; a++) if (this.alive[a] && this.school[a] >= 0 && places.facility[this.school[a]] === f) P.push(places.x[this.home[a]], places.y[this.home[a]]); return P; }
  /** virada do dia: escola construída pelo jogador recebe, até a lotação, os alunos mais próximos de escolas acima das vagas */
  private transferStudents() {
    const F = this.w.city.facilities, { places } = this.w.pop, fp = this.w.pop.facilityPlace;
    for (let f = 0; f < F.x.length; f++) {
      if (F.source[f] !== 'player' || F.type[f] !== 0 || this.schoolFilled[f] + this.scale > F.cap[f]) continue;
      const cand: [number, number][] = [];
      for (let a = 0; a < this.n; a++) {
        if (!this.alive[a] || this.school[a] < 0 || (this.role[a] !== ROLE.student && this.role[a] !== ROLE.kinder)) continue;
        const g = places.facility[this.school[a]]; if (g < 0 || g === f || !this.schoolExcess(g)) continue;
        const d = Math.hypot(places.x[this.home[a]] - F.x[f], places.y[this.home[a]] - F.y[f]); if (d < TRANSFER_M) cand.push([d, a]);
      }
      cand.sort((p, q) => p[0] - q[0]);
      for (const [, a] of cand) {
        if (this.schoolFilled[f] + this.scale > F.cap[f]) break;
        const g = places.facility[this.school[a]]; if (!this.schoolExcess(g)) continue;
        this.schoolFilled[g] -= this.scale; this.schoolFilled[f] += this.scale; this.school[a] = fp[f];
      }
    }
  }
  // estatísticas do dia/total
  stats = { tripsStarted: 0, tripsDone: 0, minutesCar: 0, minutesBus: 0, minutesWalk: 0, doneCar: 0, doneBus: 0, doneWalk: 0, stranded: 0, rerouted: 0, byPurposeDone: [0, 0, 0, 0, 0], distCar: 0 };
  /** viagens e minutos acumulados da janela recente (zerados pela métrica) */
  recent = { n: 0, minutes: 0, nCar: 0, minCar: 0 };
  workersUnplaced = 0;

  constructor(opts: { scale: number }) { this.scale = opts.scale; }

  // ---------------- criação ----------------
  populate(world: World, rng: Rng) {
    this.w = world; this.rng = rng;
    const { places } = world.pop;
    // prepara destinos
    this.rebuildDestinations();
    const homes: number[] = [];
    let total = 0;
    for (let p = 0; p < places.n; p++) if (isRes(places.kind[p]) && places.residents[p] > 0) { const c = Math.floor(places.residents[p] / this.scale) + (rng.next() < (places.residents[p] / this.scale) % 1 ? 1 : 0); for (let k = 0; k < c; k++) homes.push(p); total += c; }
    this.allocate(total);
    this.schoolFilled = new Float64Array(world.city.facilities.x.length + 4096);
    let i = 0;
    for (const p of homes) this.initAgent(i++, p);
    this.n = total;
  }

  private allocate(n: number) {
    this.home = new Int32Array(n); this.work = new Int32Array(n).fill(-1); this.school = new Int32Array(n).fill(-1);
    this.role = new Uint8Array(n); this.carAccess = new Uint8Array(n); this.alive = new Uint8Array(n).fill(1);
    this.at = new Int32Array(n); this.state = new Uint8Array(n); this.dest = new Int32Array(n).fill(-1); this.purpose = new Uint8Array(n); this.mode = new Uint8Array(n);
    this.veh = new Int32Array(n).fill(-1); this.tripStart = new Float64Array(n); this.tripDist = new Float32Array(n);
    this.wsx = new Float32Array(n); this.wsy = new Float32Array(n); this.wex = new Float32Array(n); this.wey = new Float32Array(n); this.wst = new Float64Array(n); this.wdur = new Float32Array(n);
    this.tDep = new Int16Array(n * 2).fill(-1); this.tDest = new Int32Array(n * 2).fill(-1); this.tStay = new Int16Array(n * 2); this.tPurp = new Uint8Array(n * 2);
    this.rideBoard = new Int32Array(n); this.rideLine = new Int32Array(n); this.rideAlight = new Int32Array(n);
  }

  /** distribui empregos/comércio como estruturas de amostragem */
  rebuildDestinations() {
    const { places } = this.w.pop;
    this.commercial = []; this.jobIds = [];
    const cum: number[] = []; let acc = 0;
    const cx: number[] = [], cy: number[] = [];
    for (let p = 0; p < places.n; p++) {
      if (places.jobs[p] > 0) { acc += places.jobs[p]; this.jobIds.push(p); cum.push(acc); }
      const k = places.kind[p];
      if (k === PK.COMERCIO || k === PK.SAUDE_LOTE || k === PK.RELIGIOSO || k === PK.ESCOLA) { this.commercial.push(p); cx.push(places.x[p]); cy.push(places.y[p]); }
    }
    this.jobCum = Float64Array.from(cum);
    this.commGrid = new PointGrid(cx, cy, 500);
  }

  private initAgent(a: number, homePlace: number) {
    const { places } = this.w.pop, rng = this.rng;
    this.home[a] = homePlace; this.at[a] = homePlace;
    const r = sampleRole(rng);
    this.role[a] = r;
    this.carAccess[a] = rng.next() < (r === ROLE.worker ? 0.78 : r === ROLE.college ? 0.55 : r === ROLE.retired ? 0.5 : r === ROLE.other ? 0.5 : 0.3) ? 1 : 0;
    if (r === ROLE.worker) this.work[a] = this.pickJob(places.x[homePlace], places.y[homePlace]);
    if (r === ROLE.student || r === ROLE.kinder || r === ROLE.college) this.school[a] = this.pickSchool(places.x[homePlace], places.y[homePlace], r);
  }

  /** modelo gravitacional por amostragem: candidato ∝ vagas, aceito com exp(-d/D) */
  private pickJob(x: number, y: number): number {
    const { places } = this.w.pop, rng = this.rng;
    const tot = this.jobCum[this.jobCum.length - 1];
    let fallback = -1;
    for (let t = 0; t < 40; t++) {
      const u = rng.next() * tot;
      let lo = 0, hi = this.jobCum.length - 1;
      while (lo < hi) { const m = (lo + hi) >> 1; if (this.jobCum[m] < u) lo = m + 1; else hi = m; }
      const p = this.jobIds[lo];
      fallback = p;
      const d = Math.hypot(places.x[p] - x, places.y[p] - y);
      if (rng.next() < Math.exp(-d / 3200)) { places.jobsFilled[p] += this.scale; return p; }
    }
    if (fallback >= 0) places.jobsFilled[fallback] += this.scale;
    else this.workersUnplaced++;
    return fallback;
  }

  private pickSchool(x: number, y: number, role: number): number {
    const { city, pop } = this.w;
    const fac = city.facilities;
    const want = role === ROLE.kinder ? 'osm:kindergarten' : role === ROLE.college ? /osm:(college|university)/ : /osm:school|player/;
    const match = (s: string) => (typeof want === 'string' ? s === want : want.test(s));
    let best = -1, bd = 1e18;
    for (let f = 0; f < fac.x.length; f++) {
      if (fac.type[f] !== 0 || !match(fac.source[f])) continue;
      const d = Math.hypot(fac.x[f] - x, fac.y[f] - y);
      const over = this.schoolFilled[f] / Math.max(1, fac.cap[f]);
      const score = d * (1 + Math.max(0, over - 1) * 4);
      if (score < bd) { bd = score; best = f; }
    }
    if (best < 0) for (let f = 0; f < fac.x.length; f++) { if (fac.type[f] !== 0) continue; const d = Math.hypot(fac.x[f] - x, fac.y[f] - y); if (d < bd) { bd = d; best = f; } }
    if (best < 0) return -1;
    this.schoolFilled[best] += this.scale;
    return pop.facilityPlace[best];
  }

  /** campos persistidos (identidade) */
  static readonly SAVED = ['home', 'work', 'school', 'role', 'carAccess', 'alive', 'at', 'dest', 'purpose', 'mode'] as const;
  /** restaura arrays salvos; todo mundo que estava em viagem é reposicionado no destino (POC: veículos não são salvos) */
  restoreArrays(n: number, data: Record<string, number[]>) {
    this.allocate(n);
    for (const k of AgentSystem.SAVED) (this as any)[k].set(data[k]);
    this.n = n; this.recountSchools();
    this.wheel.clear(); this.leaving.length = 0; this.batch = []; this.ready = 0;
    const t = this.w.clock.t;
    for (let a2 = 0; a2 < n; a2++) {
      if (this.at[a2] !== this.home[a2] && this.alive[a2]) { const m = Math.floor(t / 60) + 5 + this.rng.int(80); let b = this.wheel.get(m); if (!b) this.wheel.set(m, (b = [])); b.push(a2 * 8); }
    }
  }

  /** adiciona agentes (crescimento populacional) numa casa */
  addAgents(homePlace: number, count: number) {
    const need = this.n + count;
    if (need > this.home.length) this.growTo(Math.max(need, Math.floor(this.home.length * 1.25)));
    for (let k = 0; k < count; k++) { this.initAgent(this.n, homePlace); this.planAgent(this.n, this.w.clock.weekday); this.n++; }
  }
  /** remove agentes de uma casa (declínio): marca como inativos */
  removeAgentsAt(homePlace: number, count: number): number {
    let removed = 0;
    for (let a = 0; a < this.n && removed < count; a++) if (this.alive[a] && this.home[a] === homePlace && this.state[a] === ST.IDLE) { this.alive[a] = 0; removed++; if (this.school[a] >= 0) { const f = this.w.pop.places.facility[this.school[a]]; if (f >= 0) this.schoolFilled[f] -= this.scale; } }
    return removed;
  }
  private growTo(m: number) {
    const names = ['home', 'work', 'school', 'role', 'carAccess', 'alive', 'at', 'state', 'dest', 'purpose', 'mode', 'veh', 'tripStart', 'tripDist', 'wsx', 'wsy', 'wex', 'wey', 'wst', 'wdur', 'rideBoard', 'rideLine', 'rideAlight', 'tDep', 'tDest', 'tStay', 'tPurp'] as const;
    const old = names.map((k) => (this as any)[k] as { length: number; set(a: ArrayLike<number>): void; constructor: new (n: number) => any });
    const keepN = this.n;
    this.allocate(m);
    names.forEach((k, i) => { const src = old[i], dst = (this as any)[k]; dst.set(src.length > dst.length ? (src as any).subarray(0, dst.length) : src); });
    void keepN;
  }

  // ---------------- ciclo ----------------
  init(ctx: SimContext<World>) {
    const { bus } = ctx;
    this.w = ctx.world; this.rng = ctx.rng;
    bus.on('day', ({ weekday }) => { this.transferStudents(); this.planDay(weekday); });
    bus.on('step', () => this.leave(ctx));
    bus.on('minute', ({ minuteOfDay, day }) => this.onMinute(minuteOfDay, day, ctx));
    bus.on('vehicle:arrived', (e) => { if (e.kind === VK.CAR && e.owner >= 0) this.finishTrip(e.owner, ctx); });
    bus.on('vehicle:blocked', (e) => { if (e.kind === VK.CAR) this.reroute(e.owner, e.vehicle, ctx, false); });
    bus.on('vehicle:stuck', (e) => { if (e.kind === VK.CAR) this.reroute(e.owner, e.vehicle, ctx, true); });
    bus.on('transit:alighted', (e) => this.onAlighted(e.agent, ctx));
    bus.on('transit:boarded', (e) => { this.state[e.agent] = ST.BUS; });
    this.planDay(ctx.clock.weekday, ctx.clock.minuteOfDay);
  }

  /** gera os tours do dia para todos */
  planDay(weekday: number, fromMinute = 0) {
    for (const b of this.departures) b.length = 0;
    for (let a = 0; a < this.n; a++) if (this.alive[a]) this.planAgent(a, weekday, fromMinute);
  }

  private planAgent(a: number, weekday: number, fromMinute = 0) {
    const rng = this.rng, role = this.role[a], weekend = weekday >= 5;
    const tours: [number, number, number, number][] = []; // dep(min), dest, stay(min), purpose
    const clip = (h: number) => Math.max(300, Math.min(1380, Math.round(h * 60)));
    const home = this.home[a];
    switch (role) {
      case ROLE.worker: {
        if (this.work[a] >= 0 && (!weekend ? rng.next() < 0.93 : weekday === 5 && rng.next() < 0.22)) {
          const dep = weekend ? clip(rng.normal(8, 0.7)) : clip(rng.normal(7.3, 0.85));
          tours.push([dep, this.work[a], Math.round(weekend ? 300 : Math.max(240, rng.normal(515, 40))), P.work]);
        }
        if (!weekend && rng.next() < 0.2) tours.push([clip(rng.normal(19.4, 0.5)), this.pickErrand(home), 50, P.errand]);
        if (weekend && rng.next() < 0.45) tours.push([clip(rng.normal(14, 2.5)), this.pickErrand(home), 120, P.leisure]);
        break;
      }
      case ROLE.student: case ROLE.kinder: {
        if (!weekend && this.school[a] >= 0 && rng.next() < 0.96) {
          const shift = rng.next();
          if (shift < 0.62) tours.push([clip(rng.normal(6.75, 0.2)), this.school[a], 290, P.school]);
          else tours.push([clip(rng.normal(12.35, 0.2)), this.school[a], 290, P.school]);
        }
        if (rng.next() < (weekend ? 0.4 : 0.12)) tours.push([clip(rng.normal(weekend ? 15 : 17.5, 1.5)), this.pickErrand(home), 90, P.leisure]);
        break;
      }
      case ROLE.college: {
        if (!weekend && this.school[a] >= 0 && rng.next() < 0.85) tours.push([clip(rng.next() < 0.7 ? rng.normal(18.6, 0.3) : rng.normal(7.4, 0.4)), this.school[a], 260, P.school]);
        if (rng.next() < (weekend ? 0.5 : 0.1)) tours.push([clip(rng.normal(15, 2)), this.pickErrand(home), 100, P.leisure]);
        break;
      }
      case ROLE.retired: case ROLE.other: {
        if (rng.next() < (weekend ? 0.35 : 0.55)) tours.push([clip(rng.normal(9.3, 1.3)), this.pickErrand(home), 70, P.errand]);
        if (rng.next() < 0.18) tours.push([clip(rng.normal(16, 1)), this.pickErrand(home), 60, P.leisure]);
        break;
      }
      default: break;
    }
    tours.sort((x, y) => x[0] - y[0]);
    for (let k = 0; k < Math.min(2, tours.length); k++) {
      const [dep, dest, stay, purp] = tours[k];
      if (dest < 0) continue;
      const i = a * 2 + k;
      this.tDep[i] = dep; this.tDest[i] = dest; this.tStay[i] = stay; this.tPurp[i] = purp;
      if (dep >= fromMinute) this.departures[dep].push(i);
    }
    for (let k = tours.length; k < 2; k++) this.tDep[a * 2 + k] = -1;
  }

  private pickErrand(homePlace: number): number {
    const { places } = this.w.pop, rng = this.rng;
    const x = places.x[homePlace], y = places.y[homePlace];
    let near = this.commGrid.within(x, y, 2200);
    if (!near.length) near = this.commGrid.within(x, y, 6000);
    if (!near.length) return -1;
    return this.commercial[near[rng.int(near.length)]];
  }

  private onMinute(m: number, day: number, ctx: SimContext<World>) {
    // saídas programadas: entram na fila e partem ao longo do minuto
    const dep = this.departures[m];
    for (let k = 0; k < dep.length; k++) {
      const i = dep[k], a = i >> 1;
      if (!this.alive[a]) continue;
      if (this.state[a] !== ST.IDLE || this.at[a] !== this.home[a]) { if (m + 8 < 1440) this.departures[m + 8].push(i); continue; }
      this.leaving.push(i);
    }
    dep.length = 0;
    // eventos de relógio (retorno, fim de caminhada)
    const key = day * 1440 + m;
    const ev = this.wheel.get(key);
    if (ev) {
      this.wheel.delete(key);
      for (const code of ev) {
        const a = code >> 3, kind = code & 7;
        if (!this.alive[a] && kind === 0) continue;
        if (kind === 0) this.leaving.push(-1 - a);
        else this.onWalkEnd(a, ctx);
      }
    }
    if (!this.batch.length) this.nextBatch(ctx);
  }
  /** quem sai neste minuto: i ≥ 0 = saída programada; negativo = volta para casa */
  private leaving: number[] = [];
  /** as próximas a sair, no próximo passo de 10 s; as `ready` primeiras já têm modo e rota */
  private batch: Departure[] = []; private ready = 0; private roads = -1;
  /**
   * Adianta modo e rota de quem sai no próximo passo, por `budgetMs`. Calcular tudo no passo travava a tela.
   * O resultado não depende de quando isto roda entre dois passos: custos das vias e sorteio só mudam dentro deles.
   */
  prepare(budgetMs: number) {
    const t0 = performance.now(), v = this.w.graph.closedVersion; if (v !== this.roads) { this.roads = v; this.ready = 0; } // via fechada ou aberta no meio: refaz as rotas
    while (this.ready < this.batch.length) { const p = this.batch[this.ready++]; if (this.alive[p.a]) this.decide(p); if (performance.now() - t0 > budgetMs) return; }
  }
  /** a cada passo: partem os preparados e forma-se o grupo seguinte */
  private leave(ctx: SimContext<World>) {
    const go = this.batch; this.nextBatch(ctx);
    for (const p of go) if (this.alive[p.a] && this.state[p.a] === ST.IDLE && (p.purpose === P.home || this.at[p.a] === this.home[p.a])) this.depart(p, ctx);
  }
  private nextBatch(ctx: SimContext<World>) {
    const q = this.leaving, n = Math.ceil(q.length / Math.max(1, 6 - Math.floor((ctx.clock.t % 60) / 10))); this.ready = 0;
    this.batch = q.splice(0, n).map((i) => (i < 0 ? { a: -1 - i, dest: this.home[-1 - i], purpose: P.home, stay: 0 } : { a: i >> 1, dest: this.tDest[i], purpose: this.tPurp[i], stay: this.tStay[i] }));
  }

  private schedule(simTime: number, a: number, kind: number, ctx: SimContext<World>) {
    const min = Math.max(Math.floor(simTime / 60), Math.floor(ctx.clock.t / 60) + 1);
    let b = this.wheel.get(min);
    if (!b) this.wheel.set(min, (b = []));
    b.push(a * 8 + kind);
  }
  private stayOf = new Map<number, number>();

  private carSpeedEstimate(): number {
    const d = this.w.traffic.delayRatio;
    return 9.5 * (1 - Math.min(0.6, d * 1.2));
  }

  /** escolhe o modo e, de carro, a rota */
  private decide(p: Departure) {
    const { places } = this.w.pop, { traffic, transit } = this.w, { a, dest } = p, from = this.at[a]; p.from = from; p.path = undefined; p.ride = null;
    if (dest < 0 || from === dest) return;
    const x0 = places.x[from], y0 = places.y[from], x1 = places.x[dest], y1 = places.y[dest], d = Math.hypot(x1 - x0, y1 - y0), r = this.role[a], kid = r === ROLE.student || r === ROLE.kinder;
    p.ride = d > 600 ? transit.findRide(x0, y0, x1, y1) : null;
    p.mode = chooseMode({ distM: d, hasCar: this.carAccess[a] === 1, busMinutes: p.ride ? p.ride.minutes : null, carSpeed: this.carSpeedEstimate(), maxWalkM: kid ? 1600 : 1500 }, this.rng);
    if (p.mode === 'car') { const path: number[] = []; if (traffic.router.route(places.node[from], places.node[dest], path, this.rng.int(1 << 30), 0.25) >= 0 && path.length) p.path = path; }
  }
  private depart(p: Departure, ctx: SimContext<World>) {
    const { places } = this.w.pop, { traffic, transit } = this.w, { a, dest, purpose, ride } = p, from = this.at[a];
    if (dest < 0 || from === dest) { this.at[a] = dest >= 0 ? dest : from; return; }
    if (p.from !== from || !p.mode) this.decide(p); const mode = p.mode!;
    const x0 = places.x[from], y0 = places.y[from], x1 = places.x[dest], y1 = places.y[dest], d = Math.hypot(x1 - x0, y1 - y0);
    this.dest[a] = dest; this.purpose[a] = purpose; this.tripStart[a] = ctx.clock.t; this.tripDist[a] = d;
    if (purpose !== P.home && p.stay > 0) this.stayOf.set(a, p.stay);
    this.stats.tripsStarted++;
    ctx.bus.emit('trip:start', { agent: a, mode, purpose: PURPOSES[purpose], distM: d });
    if (mode === 'car' && p.path) { this.mode[a] = 0; this.state[a] = ST.CAR; this.veh[a] = traffic.addVehicle(a, VK.CAR, this.scale / OCCUPANCY, p.path); return; }
    if (mode === 'bus' && ride && transit.lines[ride.line]) {
      this.mode[a] = 1;
      this.rideLine[a] = ride.line; this.rideBoard[a] = ride.board; this.rideAlight[a] = ride.alight;
      const L = transit.lines[ride.line];
      this.walkSeg(a, x0, y0, L.stopX[ride.board], L.stopY[ride.board], ST.ACCESS, ctx);
      return;
    }
    this.mode[a] = 2;
    this.walkSeg(a, x0, y0, x1, y1, ST.WALK, ctx);
  }

  private walkSeg(a: number, x0: number, y0: number, x1: number, y1: number, state: number, ctx: SimContext<World>) {
    const dist = Math.hypot(x1 - x0, y1 - y0) * 1.25;
    this.wsx[a] = x0; this.wsy[a] = y0; this.wex[a] = x1; this.wey[a] = y1; this.wst[a] = ctx.clock.t; this.wdur[a] = Math.max(30, dist / WALK_SPEED);
    this.state[a] = state;
    this.schedule(ctx.clock.t + this.wdur[a], a, 1, ctx);
  }

  private onWalkEnd(a: number, ctx: SimContext<World>) {
    const st = this.state[a];
    if (st === ST.WALK || st === ST.EGRESS) { this.finishTrip(a, ctx); return; }
    if (st === ST.ACCESS) {
      this.state[a] = ST.WAIT;
      this.w.transit.queue(a, this.rideLine[a], this.rideBoard[a], this.rideAlight[a], ctx.clock.t);
    }
  }

  private onAlighted(a: number, ctx: SimContext<World>) {
    if (a < 0 || (this.state[a] !== ST.WAIT && this.state[a] !== ST.BUS)) return;
    const { places } = this.w.pop;
    const L = this.w.transit.lines[this.rideLine[a]], dp = this.dest[a];
    this.walkSeg(a, L.stopX[this.rideAlight[a]], L.stopY[this.rideAlight[a]], places.x[dp], places.y[dp], ST.EGRESS, ctx);
  }

  private finishTrip(a: number, ctx: SimContext<World>) {
    if (this.veh[a] >= 0) this.veh[a] = -1;
    this.state[a] = ST.IDLE;
    this.at[a] = this.dest[a];
    const minutes = (ctx.clock.t - this.tripStart[a]) / 60;
    const m: Mode = (['car', 'bus', 'walk'] as const)[this.mode[a]];
    const s = this.stats;
    s.tripsDone++; s.byPurposeDone[this.purpose[a]]++;
    if (m === 'car') { s.minutesCar += minutes; s.doneCar++; s.distCar += this.tripDist[a]; } else if (m === 'bus') { s.minutesBus += minutes; s.doneBus++; } else { s.minutesWalk += minutes; s.doneWalk++; }
    this.recent.n++; this.recent.minutes += minutes;
    if (m === 'car') { this.recent.nCar++; this.recent.minCar += minutes; }
    ctx.bus.emit('trip:end', { agent: a, mode: m, purpose: PURPOSES[this.purpose[a]], minutes, distM: this.tripDist[a] });
    const stay = this.stayOf.get(a);
    if (stay && this.purpose[a] !== P.home) { this.stayOf.delete(a); this.schedule(ctx.clock.t + stay * 60, a, 0, ctx); }
  }

  /** via fechada à frente: recalcula do próximo nó */
  private reroute(a: number, vehicle: number, ctx: SimContext<World>, noisy: boolean) {
    if (a < 0 || this.veh[a] !== vehicle) return;
    this.stats.rerouted++;
    const { traffic, graph, pop } = this.w;
    const cur = traffic.edgeOf(vehicle);
    const node = graph.eTo[cur];
    const path: number[] = [];
    const t = traffic.router.route(node, pop.places.node[this.dest[a]], path, this.rng.int(1 << 30), noisy ? 0.5 : 0.15);
    if (t >= 0) traffic.replacePath(vehicle, [cur, ...path]);
    else { traffic.removeVehicle(vehicle); this.stats.stranded++; this.finishTrip(a, ctx); }
  }

  // ---------------- consultas p/ render e métricas ----------------
  /** itera agentes em movimento visível (carro / a pé) */
  forEachMoving(fn: (x: number, y: number, mode: number, a: number, dx: number, dy: number) => void, lead?: number, cars = true) {
    const p: [number, number] = [0, 0], t = this.w.clock.t + (lead ?? 0);
    const { traffic } = this.w;
    for (let a = 0; a < this.n; a++) {
      const s = this.state[a];
      if (s === ST.IDLE || s === ST.BUS || !this.alive[a]) continue;
      if (s === ST.CAR) { if (!cars) continue; const v = this.veh[a]; if (v < 0) continue; traffic.position(v, p, lead); fn(p[0], p[1], 0, a, 0, 0); }
      else {
        const f = Math.min(1, (t - this.wst[a]) / this.wdur[a]);
        fn(this.wsx[a] + (this.wex[a] - this.wsx[a]) * f, this.wsy[a] + (this.wey[a] - this.wsy[a]) * f, s === ST.WAIT ? 3 : 2, a, this.wex[a] - this.wsx[a], this.wey[a] - this.wsy[a]);
      }
    }
  }

  countByState(): number[] {
    const c = [0, 0, 0, 0, 0, 0, 0];
    for (let a = 0; a < this.n; a++) if (this.alive[a]) c[this.state[a]]++;
    return c;
  }
  get population(): number { let c = 0; for (let a = 0; a < this.n; a++) c += this.alive[a]; return c * this.scale; }
}
