import type { System, SimContext } from '../core/engine.ts';
import type { RoadGraph } from '../geo/road-graph.ts';
import { Router } from './router.ts';
import { CYCLE_S, gapCapacity, Intersections } from './intersections.ts';
import type { World } from '../sim/world.ts';

export const VK = { CAR: 0, BUS: 1 } as const;
/** equivalentes de veículo (PCE) de um ônibus */
export const BUS_PCE = 2.5;
const EDGE_UPDATE_S = 30; // atualização de velocidades e capacidades
export const RETIME_S = 300;     // reajuste dos tempos de semáforo
const TAU_S = 300;        // constante de tempo da média móvel do fluxo
/** espaço (m) que um carro parado ocupa na faixa */
export const JAM_M = 7.5;
/** cabeça da fila barrada por falta de espaço além de FORCE_S se espreme e passa, e a partir daí uma a cada FORCE_EVERY_S.
 *  Sem isto, filas que se esperam em círculo travam para sempre (na rua, a roda gira porque todos avançam juntos). */
const FORCE_S = 90, FORCE_EVERY_S = 20;
/** fluxo de saturação (veículos/s por faixa) com caminho livre: 1800/h em via estruturante, 1500/h em via local */
export const satOf = (cls: number) => (cls <= 4 ? 0.5 : 0.42);

/**
 * Subsistema de TRÁFEGO — mesoscópico, com filas que ocupam espaço (modelo de fila espacial).
 *  - cada trecho tem LOTAÇÃO (faixas × comprimento / 7,5 m): cheio, não recebe ninguém, e a fila recua para o cruzamento anterior (spillback)
 *  - a saída do trecho é uma FILA por ordem de chegada, liberada pelo semáforo (só no verde), pela preferencial (brechas) ou pela saturação
 *  - faixa de ônibus: o ônibus passa ao lado da fila (só para no vermelho ou para ceder) e os carros ficam com uma faixa a menos
 *  - em via com várias faixas, quem tem o destino livre pode passar por até (faixas−1) veículos barrados à frente
 * Eventos: emite 'vehicle:arrived' / 'vehicle:blocked' / 'vehicle:stuck' / 'vehicle:busEdge'; escuta 'road:changed' e emite 'signals:changed'.
 */
export class TrafficSystem implements System<World> {
  readonly name = 'trafego';
  readonly g: RoadGraph;
  readonly router: Router;
  readonly nodes: Intersections;
  /** custo (s) por aresta p/ roteamento */
  readonly cost: Float32Array;
  /** velocidade percebida no trecho (m/s), já com o atraso além do normal na fila; vRun = velocidade de quem está andando */
  readonly vNow: Float32Array; readonly vRun: Float32Array;
  readonly count: Float32Array; readonly queued: Float32Array; readonly storage: Float32Array;
  /** capacidade média de saída (veículos/s) */
  readonly inflow: Float32Array; readonly capRate: Float32Array; private entered: Float32Array;
  /** 0 livre … 1 parado, por aresta: atraso ALÉM da espera normal do cruzamento */
  readonly congestion: Float32Array;
  /** espera média recente na fila (s) e espera normal, sem congestionamento */
  readonly wait: Float32Array; private base: Float32Array;
  /** s que a cabeça da fila está barrada por falta de espaço à frente */
  readonly spill: Float32Array;
  private budget: Float32Array; private budgetT: Float64Array; private budget0: Float32Array; private slot: Float32Array;
  // fila por aresta: lista duplamente ligada de veículos
  private qHead: Int32Array; private qTail: Int32Array; private qPos: Int32Array; private qEdges: number[] = [];
  private t = 0; private sinceRetime = 0; private stepNo = 0;

  // veículos (SoA com lista livre)
  private cap = 8192;
  vOwner = new Int32Array(this.cap); vKind = new Uint8Array(this.cap); vW = new Float32Array(this.cap); vIdx = new Int32Array(this.cap);
  vOff = new Float32Array(this.cap); vHold = new Float32Array(this.cap); vWait = new Float32Array(this.cap); vAlive = new Uint8Array(this.cap);
  /** fila: anterior/próximo (-1), instante de chegada, distância (m) até a faixa de retenção; vInQ = está na fila */
  private vPrev = new Int32Array(this.cap); private vNext = new Int32Array(this.cap); private vSince = new Float64Array(this.cap); private vBack = new Float32Array(this.cap); vInQ = new Uint8Array(this.cap);
  /** ônibus parado no ponto (baia/faixa de estacionamento): não ocupa a pista */
  private vBay = new Uint8Array(this.cap); private vStamp = new Int32Array(this.cap);
  vPath: (number[] | null)[] = new Array(this.cap).fill(null);
  /** movimento do último passo, para o desenho: saiu de (rIdx, rOff), andou rRun m entre os instantes rTa e rTb do passo; rEnd* = onde está agora */
  private rIdx = new Int32Array(this.cap); private rOff = new Float32Array(this.cap); private rRun = new Float32Array(this.cap); private rTa = new Float32Array(this.cap); private rTb = new Float32Array(this.cap);
  private rEndIdx = new Int32Array(this.cap); private rEndOff = new Float32Array(this.cap);
  /** estava na fila / no ponto no início do passo */
  vWasQ = new Uint8Array(this.cap); private vWasBay = new Uint8Array(this.cap);
  /** chegaram neste passo: já saíram da simulação, mas ainda são desenhados completando o percurso */
  leaving: number[] = [];
  private stepS = 10;
  private freeList: number[] = [];
  private nextId = 0;
  active: number[] = [];
  private activePos = new Int32Array(this.cap).fill(-1);
  private sinceUpdate = 0;
  private rot = 0;
  // estatísticas
  carsMoving = 0; vehiclesMoved = 0;
  /** média de `congestion` ponderada pelos veículos na rua */
  delayRatio = 0;
  /** trechos cuja fila está barrada por falta de espaço à frente; passagens forçadas (acumulado) */
  spillbacks = 0; forced = 0;

  constructor(g: RoadGraph) {
    this.g = g;
    const nE = g.nE, F = () => new Float32Array(nE); this.idle = new Uint8Array(nE);
    this.cost = F(); this.vNow = g.eVf.slice(); this.vRun = g.eVf.slice(); this.count = F(); this.queued = F(); this.storage = F();
    this.inflow = F(); this.capRate = F(); this.entered = F(); this.congestion = F(); this.base = F(); this.spill = F();
    this.budget = F(); this.budget0 = F(); this.slot = F(); this.budgetT = new Float64Array(nE).fill(-1e9);
    this.qHead = new Int32Array(nE).fill(-1); this.qTail = new Int32Array(nE).fill(-1); this.qPos = new Int32Array(nE).fill(-1);
    this.nodes = new Intersections(g);
    this.recomputeCapacity();
    this.wait = this.base.slice();
    this.recomputeCost();
    this.router = new Router(g, this.cost);
  }

  /** lotação, capacidade média de saída e espera normal de cada aresta */
  recomputeCapacity() {
    const g = this.g, N = this.nodes; this.idle.fill(0); this.laid = this.layout(); this.giving = []; this.lit = [];
    for (let e = 0; e < g.nE; e++) {
      const sat = satOf(g.eCls[e]) * g.carLanes(e);
      this.storage[e] = Math.max(1, (g.eLen[e] * g.carLanes(e)) / JAM_M);
      if (N.sig[e] >= 0) { this.lit.push(e); const G = N.green(e), r = CYCLE_S - G; this.capRate[e] = (sat * G) / CYCLE_S; this.base[e] = (r * r) / (2 * CYCLE_S); }
      else if (N.inner[e] || !N.yields(e)) { this.capRate[e] = sat; this.base[e] = 0.5; }
      else { this.giving.push(e); const c = Math.min(sat, gapCapacity(N.conflicting(e, this.inflow)) * Math.min(2, g.carLanes(e))); this.capRate[e] = c; this.base[e] = Math.min(20, 1 / c); }
    }
  }

  /** o que só muda quando alguém mexe na rua; e as chegadas que cedem a outras ou têm semáforo */
  private layout() { const g = this.g; return `${g.lanesVersion}|${g.busLaneVersion}|${this.nodes.version}`; }
  private laid = ''; private giving: number[] = []; private lit: number[] = [];
  /** o mesmo que `recomputeCapacity` quando só o movimento e os tempos dos sinais mudaram */
  private refreshCapacity() {
    if (this.laid !== this.layout()) return this.recomputeCapacity(); const g = this.g, N = this.nodes, Q = this.inflow, none = gapCapacity(0);
    for (const e of this.lit) { const was = this.base[e], sat = satOf(g.eCls[e]) * g.carLanes(e), G = N.green(e), r = CYCLE_S - G; this.capRate[e] = (sat * G) / CYCLE_S; this.base[e] = (r * r) / (2 * CYCLE_S); if (this.base[e] !== was) this.idle[e] = 0; }
    for (const e of this.giving) { const was = this.base[e], n = g.carLanes(e), q = N.conflicting(e, Q), c = Math.min(satOf(g.eCls[e]) * n, (q <= 1 ? none : gapCapacity(q)) * Math.min(2, n)); this.capRate[e] = c; this.base[e] = Math.min(20, 1 / c); if (this.base[e] !== was) this.idle[e] = 0; }
  }
  /** 1 = rua sem movimento nenhum e já de volta ao normal: nada nela muda até alguém entrar */
  private idle: Uint8Array;

  // ---------------- semáforos (ações do jogador) ----------------
  private demand = (e: number) => this.inflow[e] / 3600 + this.queued[e] / 600;
  private sat = (e: number) => satOf(this.g.eCls[e]) * this.g.carLanes(e);
  /** instala ou remove o semáforo destes nós */
  setSignal(nodes: number[], on: boolean) {
    const was = this.nodes.sig; for (const n of nodes) this.g.nodeSignal[n] = on ? 1 : 0;
    this.nodes.rebuild();
    if (on) for (const s of new Set(nodes.map((n) => this.nodes.at[n]))) this.nodes.retime(this.demand, this.sat, s);
    this.recomputeCapacity();
    for (let e = 0; e < this.g.nE; e++) if (was[e] >= 0 !== this.nodes.sig[e] >= 0) { this.wait[e] = Math.max(this.base[e], Math.min(this.wait[e], this.headWait(e))); this.budget[e] = 0; } // a espera antiga era de outro controle
    this.recomputeCost();
  }
  /** ônibus em trecho com faixa própria: não ocupa espaço nem vaga dos carros */
  private own(id: number, e: number) { return this.vKind[id] === VK.BUS && this.g.busLane[e] === 1; }
  /** pinta ou apaga a faixa de ônibus nestes trechos */
  setBusLane(links: number[], on: boolean) {
    const g = this.g, E = new Set(links.flatMap((l) => [g.linkFwd[l], g.linkBwd[l]]).filter((e) => e >= 0 && g.busLane[e] !== (on ? 1 : 0)));
    const B = this.active.filter((id) => this.vKind[id] === VK.BUS && E.has(this.edgeOf(id)));
    for (const id of B) { if (this.vInQ[id]) this.dequeue(id); if (this.vBay[id]) continue; const e = this.edgeOf(id); this.count[e] = Math.max(0, this.count[e] + (on ? -1 : 1) * this.vW[id]); }
    for (const e of E) g.busLane[e] = on ? 1 : 0; g.busLaneVersion++;
    this.recomputeCapacity(); this.recomputeCost();
  }
  /** atraso (s) que a fila de carros impõe ao ônibus no trecho, além da espera normal */
  busDelay(e: number) { return this.g.busLane[e] ? 0 : Math.max(0, this.wait[e] - this.base[e]); }
  /** fixa o verde do eixo principal do cruzamento do nó, ou null = automático */
  setGreen(node: number, green: number | null) {
    const s = this.nodes.at[node]; if (s < 0) return; this.nodes.setGreen(s, green);
    if (green === null) this.nodes.retime(this.demand, this.sat, s);
    this.recomputeCapacity(); this.recomputeCost();
  }
  /** espera média (s) por veículo num conjunto de aproximações, ponderada pelo fluxo atual; `day` = hoje (0) ou ontem no mesmo horário (1). NaN = sem registro */
  meanWait(edges: number[], day: 0 | 1 = 0): number {
    let a = 0, b = 0; for (const e of edges) { const q = this.inflow[e] + 1, w = day ? this.waitBefore(e) : this.wait[e]; a += w * q; b += q; } return a / b;
  }
  /** espera por aresta a cada 15 min, de hoje e de ontem (255 = sem registro) */
  private hist: Uint8Array | null = null; private histBin = -1;
  private saveHist() {
    const b = Math.floor(this.t / 900); if (b === this.histBin) return; this.histBin = b;
    const n = this.g.nE; this.hist ??= new Uint8Array(n * 192).fill(255); const o = (((b % 192) + 192) % 192) * n; for (let e = 0; e < n; e++) this.hist[o + e] = Math.min(254, Math.round(this.wait[e]));
  }
  private waitBefore(e: number): number {
    if (!this.hist) return NaN;
    const x = this.t / 900 - 96, b = Math.floor(x), f = x - b, v = (k: number) => { const h = k < 0 ? 255 : this.hist![(k % 192) * this.g.nE + e]; return h === 255 ? NaN : h; };
    return v(b) * (1 - f) + v(b + 1) * f;
  }

  private speeds = -1;
  private recomputeCost() {
    const g = this.g;
    if (this.router && this.speeds !== g.speedVersion) { this.speeds = g.speedVersion; this.router.setFloor(Float32Array.from(this.cost, (_, e) => (g.eLen[e] / g.eVf[e] + 1) * 0.99999)); } // o melhor tempo possível: via livre e nenhuma espera
    for (let e = 0; e < g.nE; e++) this.cost[e] = g.eLen[e] / this.vRun[e] + (this.qHead[e] < 0 ? this.wait[e] : Math.max(this.wait[e], this.headWait(e) - this.red(e))) + 1;
  }
  private red(e: number) { return CYCLE_S - this.nodes.green(e); }
  /** há quanto tempo (s) o primeiro da fila espera */
  headWait(e: number) { return this.qHead[e] < 0 ? 0 : this.t - this.vSince[this.qHead[e]]; }

  init(ctx: SimContext<World>) {
    ctx.bus.on('road:changed', ({ links, kind }) => {
      if (kind === 'lanes' || kind === 'speed') this.recomputeCapacity();
      for (const l of links) for (const e of [this.g.linkFwd[l], this.g.linkBwd[l]]) if (e >= 0) { this.vRun[e] = this.g.eVf[e]; this.vNow[e] = this.g.eVf[e] * (1 - this.congestion[e]); }
      this.recomputeCost();
      if (kind === 'close') this.flagBlocked(ctx);
    });
  }

  addVehicle(owner: number, kind: number, w: number, path: number[]): number {
    let id: number;
    if (this.freeList.length) id = this.freeList.pop()!;
    else { if (this.nextId >= this.cap) this.grow(); id = this.nextId++; }
    this.vOwner[id] = owner; this.vKind[id] = kind; this.vW[id] = w; this.vIdx[id] = 0; this.vOff[id] = 0; this.vHold[id] = 0; this.vWait[id] = 0; this.vAlive[id] = 1; this.vInQ[id] = 0; this.vBay[id] = 0; this.vStamp[id] = -1; this.vPath[id] = path;
    this.rIdx[id] = this.rEndIdx[id] = 0; this.rOff[id] = this.rEndOff[id] = this.rRun[id] = 0; this.vWasQ[id] = this.vWasBay[id] = 0;
    this.activePos[id] = this.active.length; this.active.push(id);
    const e = path[0];
    if (!this.own(id, e)) { this.count[e] += w; this.entered[e] += w; }
    if (kind === VK.CAR) this.carsMoving++;
    return id;
  }

  removeVehicle(id: number, skipCount = false, arrived = false) {
    if (!this.vAlive[id]) return;
    if (this.vInQ[id]) this.dequeue(id);
    if (!skipCount && !this.vBay[id] && !this.own(id, this.edgeOf(id))) { const e = this.edgeOf(id); this.count[e] = Math.max(0, this.count[e] - this.vW[id]); }
    if (this.vKind[id] === VK.CAR) this.carsMoving--;
    this.vAlive[id] = 0;
    const pos = this.activePos[id], last = this.active.pop()!;
    if (last !== id) { this.active[pos] = last; this.activePos[last] = pos; }
    this.activePos[id] = -1;
    if (arrived) this.leaving.push(id); else { this.vPath[id] = null; this.freeList.push(id); }
  }

  /** substitui o resto do trajeto a partir da aresta atual (já percorrida em parte). `rest` deve começar na aresta ATUAL. */
  replacePath(id: number, rest: number[]) {
    const old = this.vPath[id]!;
    const i = this.vIdx[id], e0 = old[i], k = Math.max(0, Math.min(i, this.rIdx[id]) - 4); // guarda um rabo do trajeto antigo: o desenho ainda passa por ele
    this.vPath[id] = [...old.slice(k, i + 1), ...(rest[0] === e0 ? rest.slice(1) : rest)];
    this.vIdx[id] = i - k; this.rIdx[id] = Math.max(0, this.rIdx[id] - k); this.rEndIdx[id] = Math.max(0, this.rEndIdx[id] - k);
  }
  edgeOf(id: number) { return this.vPath[id]![this.vIdx[id]]; }

  private grow() {
    const n = this.cap * 2;
    const g1 = <T extends { length: number; set(a: ArrayLike<number>): void }>(a: T, C: new (n: number) => T) => { const b = new C(n); b.set(a as any); return b; };
    this.vOwner = g1(this.vOwner, Int32Array); this.vKind = g1(this.vKind, Uint8Array); this.vW = g1(this.vW, Float32Array); this.vIdx = g1(this.vIdx, Int32Array);
    this.vOff = g1(this.vOff, Float32Array); this.vHold = g1(this.vHold, Float32Array); this.vWait = g1(this.vWait, Float32Array); this.vAlive = g1(this.vAlive, Uint8Array);
    this.vPrev = g1(this.vPrev, Int32Array); this.vNext = g1(this.vNext, Int32Array); this.vSince = g1(this.vSince, Float64Array); this.vBack = g1(this.vBack, Float32Array); this.vInQ = g1(this.vInQ, Uint8Array); this.vBay = g1(this.vBay, Uint8Array); this.vStamp = g1(this.vStamp, Int32Array);
    this.rIdx = g1(this.rIdx, Int32Array); this.rOff = g1(this.rOff, Float32Array); this.rRun = g1(this.rRun, Float32Array); this.rTa = g1(this.rTa, Float32Array); this.rTb = g1(this.rTb, Float32Array);
    this.rEndIdx = g1(this.rEndIdx, Int32Array); this.rEndOff = g1(this.rEndOff, Float32Array); this.vWasQ = g1(this.vWasQ, Uint8Array); this.vWasBay = g1(this.vWasBay, Uint8Array);
    const ap = new Int32Array(n).fill(-1); ap.set(this.activePos); this.activePos = ap;
    this.vPath.length = n; for (let i = this.cap; i < n; i++) this.vPath[i] = null;
    this.cap = n;
  }

  private flagBlocked(ctx: SimContext<World>) {
    const g = this.g;
    for (const id of this.active) {
      const p = this.vPath[id]!;
      for (let k = this.vIdx[id] + 1; k < p.length; k++) if (g.closed[p[k]]) { ctx.bus.emit('vehicle:blocked', { vehicle: id, owner: this.vOwner[id], kind: this.vKind[id] }); break; }
    }
  }

  // ---------------- fila ----------------
  private enqueue(id: number, e: number) {
    const tail = this.qTail[e];
    this.vPrev[id] = tail; this.vNext[id] = -1; this.vInQ[id] = 1; this.vSince[id] = this.t; this.vBack[id] = Math.min(this.g.eLen[e], (this.queued[e] * JAM_M) / this.g.carLanes(e));
    if (tail >= 0) this.vNext[tail] = id; else { this.qHead[e] = id; this.qPos[e] = this.qEdges.length; this.qEdges.push(e); }
    this.qTail[e] = id; this.queued[e] += this.vW[id];
  }
  private dequeue(id: number) {
    const e = this.edgeOf(id), a = this.vPrev[id], b = this.vNext[id];
    if (a >= 0) this.vNext[a] = b; else this.qHead[e] = b;
    if (b >= 0) this.vPrev[b] = a; else this.qTail[e] = a;
    this.vInQ[id] = 0; this.queued[e] = Math.max(0, this.queued[e] - this.vW[id]);
    if (this.qHead[e] < 0) { this.queued[e] = 0; this.spill[e] = 0; const p = this.qPos[e], last = this.qEdges.pop()!; if (last !== e) { this.qEdges[p] = last; this.qPos[last] = p; } this.qPos[e] = -1; }
  }

  /** vagas de saída da aresta neste passo. Cada pacote passa se houver saldo > 0 e pode deixá-lo negativo; a dívida é paga nos passos (verdes) seguintes. */
  private refill(e: number, dt: number) {
    const last = this.budgetT[e]; if (last === this.t) return;
    this.budgetT[e] = this.t;
    const N = this.nodes, sig = N.sig[e] >= 0, rate = sig ? satOf(this.g.eCls[e]) * this.g.carLanes(e) : this.capRate[e];
    let b = this.budget[e];
    if (b < 0) { const gap = this.t - last - dt; if (gap > 0) b += rate * (sig ? (gap >= CYCLE_S ? Infinity : N.greenIn(e, last + dt, gap)) : gap); }
    const slot = sig ? N.greenIn(e, this.t, dt) : dt;
    this.slot[e] = slot; this.budget[e] = this.budget0[e] = Math.min(b, 0) + rate * slot;
  }
  private pay(e: number, w: number) { this.budget[e] -= w; this.vehiclesMoved++; }
  private hop(id: number, e: number, nx: number) { const w = this.vW[id]; if (!this.own(id, e)) this.count[e] = Math.max(0, this.count[e] - w); if (!this.own(id, nx)) { this.count[nx] += w; this.entered[nx] += w; } }

  update(dt: number, ctx: SimContext<World>) {
    this.t = ctx.clock?.t ?? this.t + dt; this.stepNo++; this.stepS = dt;
    for (const id of this.leaving) { this.vPath[id] = null; this.freeList.push(id); }
    this.leaving.length = 0;
    for (const id of this.active) { this.vWasQ[id] = this.vInQ[id]; this.vWasBay[id] = this.vBay[id]; }
    if ((this.sinceUpdate += dt) >= EDGE_UPDATE_S) { this.updateEdges(this.sinceUpdate); this.sinceUpdate = 0; }
    this.discharge(dt, ctx);
    this.moveVehicles(dt, ctx);
  }

  private updateEdges(dt: number) {
    const g = this.g, nE = g.nE, k = 1 - Math.exp(-dt / TAU_S), kw = 1 - Math.exp(-dt / 600);
    const { inflow, entered, idle } = this;
    for (let e = 0; e < nE; e++) {
      const n = entered[e]; if (n === 0) { if (inflow[e] === 0) continue; const q = inflow[e] - inflow[e] * k; inflow[e] = q < 0.01 ? 0 : q; continue; } // menos de 1 carro a cada 100 h é zero
      inflow[e] += ((n * 3600) / dt - inflow[e]) * k; entered[e] = 0; idle[e] = 0;
    }
    if ((this.sinceRetime += dt) >= RETIME_S) { // a demanda inclui dissolver a fila atual em 10 min
      this.sinceRetime = 0; this.nodes.retime(this.demand, this.sat);
    }
    this.saveHist();
    this.refreshCapacity();
    for (let e = 0; e < nE; e++) {
      if (idle[e]) continue; const vf = g.eVf[e];
      if (this.qHead[e] < 0) this.wait[e] += (this.base[e] - this.wait[e]) * kw; // sem fila, esquece aos poucos
      // andando: velocidade cai com a densidade dos que rodam (fluxo / velocidade livre, sobre a densidade de fila)
      this.vRun[e] = vf * Math.max(0.35, 1 - (this.inflow[e] / 3600 / vf) * (JAM_M / g.carLanes(e)));
      let extra = Math.max(0, this.wait[e] - 1.25 * this.base[e] - 5); if (this.qHead[e] >= 0) extra = Math.max(extra, this.headWait(e) - this.red(e) - 15);
      const free = Math.max(g.eLen[e], 200) / vf, f = (free / (free + extra)) * (this.vRun[e] / vf);
      this.congestion[e] = 1 - f; this.vNow[e] = vf * f;
      if (inflow[e] === 0 && this.qHead[e] < 0 && Math.abs(this.wait[e] - this.base[e]) < 0.01) { this.wait[e] = this.base[e]; idle[e] = 1; }
    }
    this.recomputeCost();
  }

  /** libera as filas: ordem de chegada, com saldo de saída e espaço no trecho seguinte */
  private discharge(dt: number, ctx: SimContext<World>) {
    const g = this.g, Q = this.qEdges.slice(), n = Q.length, r = n ? (this.stepNo * 7919) % n : 0;
    let spilled = 0;
    for (let i = 0; i < n; i++) {
      const e = Q[(i + r) % n]; this.refill(e, dt);
      let id = this.qHead[e], skipped = 0, passed = false;
      while (id >= 0 && this.budget[e] > 0 && skipped < g.carLanes(e)) {
        const next = this.vNext[id], path = this.vPath[id]!, idx = this.vIdx[id];
        if (idx === path.length - 1) { this.dequeue(id); id = next; continue; } // rota refeita termina aqui
        const nx = path[idx + 1];
        if (g.closed[nx]) { this.dequeue(id); this.blocked.push(id); this.vStamp[id] = this.stepNo; id = next; continue; }
        const room = this.count[nx] < this.storage[nx] || this.own(id, nx);
        if (!room && !(skipped === 0 && this.spill[e] >= FORCE_S)) { skipped++; id = next; continue; }
        const squeeze = !room; if (squeeze) this.forced++;
        const left = this.slot[e] * Math.max(0, Math.min(1, this.budget[e] / this.budget0[e]));
        this.wait[e] += (this.t - this.vSince[id] - this.wait[e]) * 0.12;
        this.dequeue(id); this.pay(e, this.vW[id]); this.hop(id, e, nx);
        this.vIdx[id] = idx + 1; this.vOff[id] = 0; this.vWait[id] = 0; this.vStamp[id] = this.stepNo; const jam = this.spill[e]; this.spill[e] = 0;
        const s0 = this.nodes.sig[e] >= 0 && this.nodes.light(e, this.t) !== 2 ? dt - this.slot[e] : 0; // o verde pode abrir no meio do passo
        this.advance(id, left, s0 + this.slot[e] - left, dt, ctx); // anda já, para desocupar trechos curtos antes do próximo da fila
        passed = true;
        if (squeeze) { if (this.qHead[e] >= 0) this.spill[e] = jam - FORCE_EVERY_S; break; }
        id = next;
      }
      if (this.qHead[e] >= 0 && !passed && skipped) { this.spill[e] += dt; }
      if (this.spill[e] > 0) spilled++;
    }
    this.spillbacks = spilled;
  }

  /** anda até `rem` s, atravessando quantos trechos couberem, até o destino, um ponto de ônibus ou o fim de uma fila */
  private advance(id: number, rem: number, start: number, dt: number, ctx: SimContext<World>) {
    const g = this.g, path = this.vPath[id]!, w = this.vW[id], isBus = this.vKind[id] === VK.BUS;
    this.rTa[id] = start; this.rTb[id] = dt;
    if (this.vHold[id] > 0) { const h = Math.min(rem, this.vHold[id]); this.vHold[id] -= h; rem -= h; this.rTa[id] += h; }
    if (rem <= 0) return;
    const rem0 = rem; let halted = true;
    let idx = this.vIdx[id], off = this.vOff[id];
    if (this.vBay[id]) { this.vBay[id] = 0; if (!this.own(id, path[idx])) this.count[path[idx]] += w; } // volta para a pista
    for (let guard = 0; guard < 64; guard++) {
      const e = path[idx], len = g.eLen[e];
      if (off < len) {
        const v = (this.own(id, e) ? g.eVf[e] : this.vRun[e]) * (isBus ? 0.85 : 1), adv = v * rem;
        if (off + adv < len) { off += adv; halted = false; break; }
        rem -= (len - off) / v; off = len;
      }
      // fim da aresta
      if (isBus) { // paradas: o sistema de transporte decide pausar
        ctx.bus.emit('vehicle:busEdge', { vehicle: id, pathIdx: idx });
        if (this.vHold[id] > 0) { this.vBay[id] = 1; if (!this.own(id, e)) this.count[e] = Math.max(0, this.count[e] - w); break; }
      }
      if (idx === path.length - 1) { if (!this.own(id, e)) this.count[e] = Math.max(0, this.count[e] - w); this.done.push(id); break; }
      const nx = path[idx + 1];
      if (g.closed[nx]) { this.blocked.push(id); break; }
      this.refill(e, dt);
      const full = this.count[nx] >= this.storage[nx] && !this.own(id, nx);
      if (this.own(id, e)) { // passa ao lado da fila: só espera o verde, a brecha ou espaço adiante
        const go = this.nodes.sig[e] >= 0 ? this.slot[e] > 0 : !this.nodes.yields(e) || this.budget[e] > 0;
        if (!go || (full && this.vWait[id] < FORCE_S)) { this.vWait[id] += rem; break; }
        this.hop(id, e, nx); idx++; off = 0; this.vWait[id] = 0; continue;
      }
      if (this.qHead[e] >= 0 || this.budget[e] <= 0 || full) { this.vIdx[id] = idx; this.enqueue(id, e); break; }
      this.wait[e] -= this.wait[e] * 0.12;
      this.pay(e, w); this.hop(id, e, nx); idx++; off = 0; this.vWait[id] = 0;
    }
    this.vIdx[id] = idx; this.vOff[id] = off;
    if (halted) this.rTb[id] = Math.min(dt, this.rTa[id] + rem0 - rem);
  }

  private moveVehicles(dt: number, ctx: SimContext<World>) {
    const g = this.g, A = this.active, nA = A.length; // `done` guarda quem chegou; só sai da lista no fim do passo
    let sumW = 0, sumC = 0;
    const start = nA ? this.rot++ % nA : 0;
    for (let q = 0; q < nA; q++) {
      const id = A[(start + q) % nA];
      if (!this.vAlive[id]) continue;
      const w = this.vW[id], isBus = this.vKind[id] === VK.BUS;
      sumW += w; sumC += w * this.congestion[this.edgeOf(id)];
      if (this.vInQ[id]) { if (!isBus && (this.vWait[id] += dt) > 200) { this.vWait[id] = -400; this.stuck.push(id); } if (this.vStamp[id] !== this.stepNo) { this.rTa[id] = 0; this.rTb[id] = dt; } continue; } // espera longa → reavalia rota
      if (this.vStamp[id] !== this.stepNo) this.advance(id, dt, 0, dt, ctx); // quem saiu da fila já andou neste passo
    }
    this.delayRatio = sumW ? sumC / sumW : 0;
    for (const e of this.qEdges) { let m = 0; const L = g.eLen[e], k = JAM_M / g.carLanes(e); for (let id = this.qHead[e]; id >= 0; id = this.vNext[id]) { this.vBack[id] = Math.min(L, m); m += this.vW[id] * k; } }
    for (let q = 0; q < nA; q++) this.record(A[q]);
    for (const id of this.done) { const owner = this.vOwner[id], kind = this.vKind[id]; this.removeVehicle(id, true, true); ctx.bus.emit('vehicle:arrived', { vehicle: id, owner, kind }); }
    this.done.length = 0;
    for (const id of this.blocked) if (this.vAlive[id]) ctx.bus.emit('vehicle:blocked', { vehicle: id, owner: this.vOwner[id], kind: this.vKind[id] });
    this.blocked.length = 0;
    for (const id of this.stuck) if (this.vAlive[id]) ctx.bus.emit('vehicle:stuck', { vehicle: id, owner: this.vOwner[id], kind: this.vKind[id] });
    this.stuck.length = 0;
  }
  private stuck: number[] = [];
  private done: number[] = []; private blocked: number[] = [];

  /** guarda o movimento do passo que acabou */
  private record(id: number) {
    const e = this.edgeOf(id), len = this.g.eLen[e], P = this.vPath[id]!, i1 = this.vIdx[id];
    const off = this.vInQ[id] ? Math.max(0, len - this.vBack[id]) : this.own(id, e) ? Math.min(this.vOff[id], len) : Math.min(this.vOff[id], Math.max(this.vOff[id] >= len ? len : 0, len - (this.queued[e] * JAM_M) / this.g.carLanes(e)));
    this.rIdx[id] = this.rEndIdx[id]; this.rOff[id] = this.rEndOff[id];
    let run = off - this.rOff[id]; for (let i = this.rIdx[id]; i < i1; i++) run += this.g.eLen[P[i]];
    const need = Math.min(this.stepS, Math.abs(run) / 20); // nunca mais rápido que 20 m/s além do que o passo exige
    if (this.rTb[id] - this.rTa[id] < need) { this.rTb[id] = Math.min(this.stepS, this.rTa[id] + need); this.rTa[id] = this.rTb[id] - need; }
    this.rRun[id] = run; this.rEndIdx[id] = i1; this.rEndOff[id] = off;
  }

  /**
   * Onde desenhar o veículo `lead` s depois do início do passo que acabou (o desenho anda um passo atrás da simulação: assim percorre o
   * caminho que foi feito, em vez de adivinhar e saltar). `back0`/`back1` = recuo (m) no início e no fim do passo, para os carros do mesmo pacote.
   * Escreve o índice no trajeto e a distância na aresta; false = ainda não entrou na via.
   */
  locate(id: number, lead: number, out: { i: number; d: number }, back0 = 0, back1 = back0): boolean {
    const P = this.vPath[id]!, a = this.rTa[id], b = Math.max(a + 0.5, this.rTb[id]), last = this.rEndIdx[id];
    let i = this.rIdx[id], d = this.rOff[id] + this.rRun[id] * Math.max(0, Math.min(1, (lead - a) / (b - a))) - back0 - (back1 - back0) * this.frac(lead);
    while (d < 0) { if (--i < 0) return false; d += this.g.eLen[P[i]]; }
    while (i < last && d > this.g.eLen[P[i]]) d -= this.g.eLen[P[i++]];
    if (i === 0 && d <= 0) return false;
    out.i = i; out.d = d; return true;
  }
  /** fração do passo já desenhada */
  frac(lead: number) { return Math.max(0, Math.min(1, lead / this.stepS)); }
  /** aresta em que estava no início do passo */
  edgeBefore(id: number) { return this.vPath[id]![this.rIdx[id]]; }
  /** 0 na pista … 1 encostado no ponto */
  bay(id: number, lead: number) { return this.vWasBay[id] + (this.vBay[id] - this.vWasBay[id]) * this.frac(lead); }
  /** instante (s) da simulação que está sendo desenhado */
  shownTime(now: number, lead: number) { return now - this.stepS + lead; }

  private at = { i: 0, d: 0 };
  position(id: number, out: [number, number], lead = this.stepS) { const p = this.at, P = this.vPath[id]!; if (this.locate(id, lead, p)) this.g.pointAt(P[p.i], p.d, out); else this.g.pointAt(P[0], 0, out); }
}
