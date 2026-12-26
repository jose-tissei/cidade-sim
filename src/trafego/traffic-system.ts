import type { System, SimContext } from '../core/engine.ts';
import type { RoadGraph } from '../geo/road-graph.ts';
import { Router } from './router.ts';
import type { World } from '../sim/world.ts';

export const VK = { CAR: 0, BUS: 1 } as const;
/** equivalentes de veículo (PCE) de um ônibus */
export const BUS_PCE = 2.5;
const SAT_FLOW = 0.36;    // veículos/s/faixa (1800 veh/h)
const EDGE_UPDATE_S = 30; // atualização de velocidades/orçamentos (granularidade do modelo mesoscópico)
const TAU_S = 300;        // constante de tempo da média móvel do fluxo

/**
 * Subsistema de TRÁFEGO — mesoscópico por aresta.
 *  - velocidade da aresta = livre × f(fluxo/capacidade) × f(fila)  (BPR-like), recalculada a cada 30 s simulados
 *  - descarga limitada pela capacidade (orçamento de veículos por aresta): gargalos formam FILA → congestionamento emergente
 *  - semáforos simplificados: arestas que terminam em nó semaforizado têm verde efetivo (~45%) e atraso médio no custo
 * Eventos: emite 'vehicle:arrived' / 'vehicle:blocked' / 'vehicle:busEdge'; escuta 'road:changed'.
 */
export class TrafficSystem implements System<World> {
  readonly name = 'trafego';
  readonly g: RoadGraph;
  readonly router: Router;
  /** custo (s) por aresta p/ roteamento */
  readonly cost: Float32Array;
  readonly vNow: Float32Array; readonly count: Float32Array; readonly queued: Float32Array;
  readonly inflow: Float32Array; readonly capRate: Float32Array; private budget: Float32Array; private entered: Float32Array;
  /** fator de congestionamento (0 livre … 1 parado) por aresta, p/ visualização */
  readonly congestion: Float32Array;

  // veículos (SoA com lista livre)
  private cap = 8192;
  vOwner = new Int32Array(this.cap); vKind = new Uint8Array(this.cap); vW = new Float32Array(this.cap); vIdx = new Int32Array(this.cap);
  vOff = new Float32Array(this.cap); vHold = new Float32Array(this.cap); vWait = new Float32Array(this.cap); vAlive = new Uint8Array(this.cap);
  vPath: (number[] | null)[] = new Array(this.cap).fill(null);
  private freeList: number[] = [];
  private nextId = 0;
  active: number[] = [];
  private activePos = new Int32Array(this.cap).fill(-1);
  private sinceUpdate = 0;
  private rot = 0;
  // estatísticas
  carsMoving = 0; vehiclesMoved = 0; delayRatio = 0;

  constructor(g: RoadGraph) {
    this.g = g;
    const nE = g.nE;
    this.cost = new Float32Array(nE); this.vNow = new Float32Array(nE); this.count = new Float32Array(nE); this.queued = new Float32Array(nE);
    this.inflow = new Float32Array(nE); this.capRate = new Float32Array(nE); this.budget = new Float32Array(nE); this.entered = new Float32Array(nE);
    this.congestion = new Float32Array(nE);
    this.recomputeCapacity();
    this.vNow.set(g.eVf);
    this.recomputeCost(true);
    this.router = new Router(g, this.cost);
  }

  /** capacidade de descarga (veh/s) de cada aresta — depende de faixas e do tipo de interseção no fim */
  recomputeCapacity() {
    const g = this.g;
    for (let e = 0; e < g.nE; e++) {
      const sig = g.nodeSignal[g.eTo[e]];
      const green = g.eCls[e] === 0 ? 1.0 : sig ? 0.5 : g.eCls[e] >= 5 ? 0.75 : 0.9;
      this.capRate[e] = Math.max(0.05, g.eLanes[e] * SAT_FLOW * green);
      if (this.budget[e] === 0) this.budget[e] = this.capRate[e] * 60;
    }
  }

  private recomputeCost(initial = false) {
    const g = this.g;
    for (let e = 0; e < g.nE; e++) {
      const v = initial ? g.eVf[e] : Math.max(this.vNow[e], 0.7);
      this.cost[e] = g.eLen[e] / v + (g.nodeSignal[g.eTo[e]] ? 9 : 1.5) + (initial ? 0 : this.queued[e] / this.capRate[e]);
    }
  }

  init(ctx: SimContext<World>) {
    ctx.bus.on('road:changed', ({ links, kind }) => {
      if (kind === 'lanes' || kind === 'speed') this.recomputeCapacity();
      this.recomputeCost(false);
      for (const l of links) for (const e of [this.g.linkFwd[l], this.g.linkBwd[l]]) if (e >= 0) this.vNow[e] = Math.min(this.vNow[e], this.g.eVf[e]);
      if (kind === 'close') this.flagBlocked(ctx);
    });
  }

  addVehicle(owner: number, kind: number, w: number, path: number[]): number {
    let id: number;
    if (this.freeList.length) id = this.freeList.pop()!;
    else { if (this.nextId >= this.cap) this.grow(); id = this.nextId++; }
    this.vOwner[id] = owner; this.vKind[id] = kind; this.vW[id] = w; this.vIdx[id] = 0; this.vOff[id] = 0; this.vHold[id] = 0; this.vWait[id] = 0; this.vAlive[id] = 1; this.vPath[id] = path;
    this.activePos[id] = this.active.length; this.active.push(id);
    const e = path[0];
    this.count[e] += w; this.entered[e] += w;
    if (kind === VK.CAR) this.carsMoving++;
    return id;
  }

  removeVehicle(id: number, skipCount = false) {
    if (!this.vAlive[id]) return;
    if (!skipCount) { const e = this.vPath[id]![this.vIdx[id]]; this.count[e] = Math.max(0, this.count[e] - this.vW[id]); }
    if (this.vKind[id] === VK.CAR) this.carsMoving--;
    this.vAlive[id] = 0; this.vPath[id] = null;
    const pos = this.activePos[id], last = this.active.pop()!;
    if (last !== id) { this.active[pos] = last; this.activePos[last] = pos; }
    this.activePos[id] = -1;
    this.freeList.push(id);
  }

  /** substitui o resto do trajeto a partir da aresta atual (já percorrida em parte). `rest` deve começar na aresta ATUAL. */
  replacePath(id: number, rest: number[]) {
    const old = this.vPath[id]!;
    const e0 = old[this.vIdx[id]];
    if (rest[0] !== e0) { // alinha: trajeto novo começa na aresta seguinte
      this.vPath[id] = [e0, ...rest];
    } else this.vPath[id] = rest;
    this.vIdx[id] = 0;
  }
  edgeOf(id: number) { return this.vPath[id]![this.vIdx[id]]; }

  private grow() {
    const n = this.cap * 2;
    const g1 = <T extends { length: number; set(a: ArrayLike<number>): void }>(a: T, C: new (n: number) => T) => { const b = new C(n); b.set(a as any); return b; };
    this.vOwner = g1(this.vOwner, Int32Array); this.vKind = g1(this.vKind, Uint8Array); this.vW = g1(this.vW, Float32Array); this.vIdx = g1(this.vIdx, Int32Array);
    this.vOff = g1(this.vOff, Float32Array); this.vHold = g1(this.vHold, Float32Array); this.vWait = g1(this.vWait, Float32Array); this.vAlive = g1(this.vAlive, Uint8Array);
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

  update(dt: number, ctx: SimContext<World>) {
    this.sinceUpdate += dt;
    if (this.sinceUpdate >= EDGE_UPDATE_S) { this.updateEdges(this.sinceUpdate); this.sinceUpdate = 0; }
    this.moveVehicles(dt, ctx);
  }

  private updateEdges(dt: number) {
    const g = this.g, nE = g.nE, k = 1 - Math.exp(-dt / TAU_S);
    for (let e = 0; e < nE; e++) {
      const cap = this.capRate[e];
      const maxB = Math.max(cap * 90, 12);
      const b = this.budget[e] + cap * dt;
      this.budget[e] = b > maxB ? maxB : b;
      const ent = this.entered[e];
      this.inflow[e] += ((ent * 3600) / dt - this.inflow[e]) * k;
      this.entered[e] = 0;
      const vf = g.eVf[e];
      const xf = this.inflow[e] / (cap * 3600);
      // fila: veículos aguardando no fim da aresta × 7,5 m / faixas, relativo ao comprimento
      const xq = (this.queued[e] * 7.5) / (g.eLanes[e] * g.eLen[e]);
      let f = 1 / (1 + 0.6 * xf * xf * xf) / (1 + 3 * xq);
      if (f < 0.04) f = 0.04;
      this.vNow[e] = vf * f;
      this.congestion[e] = 1 - f;
    }
    this.recomputeCost(false);
  }

  private moveVehicles(dt: number, ctx: SimContext<World>) {
    const g = this.g, A = this.active, nA = A.length;
    this.queued.fill(0);
    let sumW = 0, sumWvf = 0;
    const start = nA ? this.rot++ % nA : 0;
    for (let q = 0; q < nA; q++) {
      const id = A[(start + q) % nA];
      if (!this.vAlive[id]) continue;
      const path = this.vPath[id]!, w = this.vW[id];
      let rem = dt;
      if (this.vHold[id] > 0) { const h = Math.min(rem, this.vHold[id]); this.vHold[id] -= h; rem -= h; if (rem <= 0) continue; }
      const isBus = this.vKind[id] === VK.BUS;
      let idx = this.vIdx[id], off = this.vOff[id];
      for (let guard = 0; guard < 64; guard++) {
        const e = path[idx];
        const len = g.eLen[e];
        if (off < len) {
          const v = this.vNow[e] * (isBus ? 0.85 : 1);
          sumW += w; sumWvf += w * (this.vNow[e] / g.eVf[e]);
          const adv = v * rem;
          if (off + adv < len) { off += adv; rem = 0; break; }
          rem -= (len - off) / v; off = len;
        }
        // fim da aresta
        if (isBus) { // paradas: o sistema de transporte decide pausar
          ctx.bus.emit('vehicle:busEdge', { vehicle: id, pathIdx: idx });
          if (this.vHold[id] > 0) { this.vIdx[id] = idx; this.vOff[id] = off; rem = 0; break; }
        }
        if (idx === path.length - 1) { this.vIdx[id] = idx; this.vOff[id] = off; this.count[e] = Math.max(0, this.count[e] - w); this.done.push(id); rem = -1; break; }
        const nx = path[idx + 1];
        if (g.closed[nx]) { this.queued[e] += w; this.blocked.push(id); rem = 0; break; }
        const need = isBus ? BUS_PCE : w;
        if (this.budget[e] >= need) {
          this.budget[e] -= need;
          this.count[e] = Math.max(0, this.count[e] - w); this.count[nx] += w; this.entered[nx] += w;
          idx++; off = 0; this.vehiclesMoved++; this.vWait[id] = 0;
        } else {
          this.queued[e] += w; rem = 0;
          if (!isBus && (this.vWait[id] += dt) > 200) { this.vWait[id] = -400; this.stuck.push(id); } // espera longa → reavalia rota
          break;
        }
      }
      if (rem >= 0) { this.vIdx[id] = idx; this.vOff[id] = off; }
    }
    this.delayRatio = sumW ? 1 - sumWvf / sumW : 0;
    for (const id of this.done) { const owner = this.vOwner[id], kind = this.vKind[id]; this.removeVehicle(id, true); ctx.bus.emit('vehicle:arrived', { vehicle: id, owner, kind }); }
    this.done.length = 0;
    for (const id of this.blocked) if (this.vAlive[id]) ctx.bus.emit('vehicle:blocked', { vehicle: id, owner: this.vOwner[id], kind: this.vKind[id] });
    this.blocked.length = 0;
    for (const id of this.stuck) if (this.vAlive[id]) ctx.bus.emit('vehicle:stuck', { vehicle: id, owner: this.vOwner[id], kind: this.vKind[id] });
    this.stuck.length = 0;
  }
  private stuck: number[] = [];
  private done: number[] = []; private blocked: number[] = [];

  /** (x,y) do veículo */
  /** pose para render: posição extrapolada `lead` s à frente do último passo, com direção unitária e se está parado na fila */
  pose(id: number, lead: number, out: { x: number; y: number; dx: number; dy: number; e: number; queued: boolean }) {
    const e = this.vPath[id]![this.vIdx[id]], len = this.g.eLen[e], off = this.vOff[id];
    const d = Math.min(len, off + Math.max(0, lead - this.vHold[id]) * this.vNow[e]);
    const a = this.pa, b = this.pb, s = Math.min(4, len / 2), d0 = Math.min(d, len - s);
    this.g.pointAt(e, d, a); out.x = a[0]; out.y = a[1];
    this.g.pointAt(e, d0, a); this.g.pointAt(e, d0 + s, b);
    const L = Math.hypot(b[0] - a[0], b[1] - a[1]) || 1;
    out.dx = (b[0] - a[0]) / L; out.dy = (b[1] - a[1]) / L; out.e = e; out.queued = off >= len;
  }
  private pa: [number, number] = [0, 0]; private pb: [number, number] = [0, 0];

  position(id: number, out: [number, number]) { this.g.pointAt(this.vPath[id]![this.vIdx[id]], this.vOff[id], out); }
}
