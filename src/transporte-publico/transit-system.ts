import type { System, SimContext } from '../core/engine.ts';
import type { World } from '../sim/world.ts';
import { PointGrid } from '../geo/geom.ts';
import { VK, BUS_PCE } from '../trafego/traffic-system.ts';

export interface Line {
  id: number; ref: string; name: string; custom: boolean; active: boolean;
  stopNode: number[]; stopX: number[]; stopY: number[];
  edges: number[]; stopEdgeIdx: number[]; cumDist: number[];
  headwayPeak: number; headwayOff: number; offset: number;
  /** sentido de volta de uma linha do jogador (criada junto com a ida) */
  back?: boolean;
  /** atraso acumulado (s) pelas filas de carros até cada parada; trechos com faixa de ônibus não somam */
  delay?: number[];
  busesSpawned: number; boardings: number; kmRun: number;
}
interface Bus { vehicle: number; line: number; nextStop: number; lastIdx: number; load: number; riders: number[]; }
export interface RideOption { line: number; board: number; alight: number; accessM: number; egressM: number; minutes: number }

/** intervalo (min) no pico das linhas do OSM, que não traz horário */
export const DEFAULT_HEADWAY = 18;
const CAPACITY = 75;
const BUS_SPEED_EST = 4.8;  // m/s efetivo incl. paradas (estimativa p/ escolha modal)
const WALK = 1.3;

/**
 * Subsistema TRANSPORTE PÚBLICO. Linhas a partir de relações OSM route=bus (paradas ordenadas, ida/volta separadas),
 * conectadas pelo grafo viário (A* em tempo livre). Horário sintético (headway por faixa do dia). Ônibus circulam como
 * veículos no tráfego (PCE 2,5), embarque/desembarque nas paradas; passageiros são agentes agregados.
 * Eventos: escuta 'minute', 'vehicle:busEdge', 'vehicle:arrived'; emite 'transit:alighted', 'busline:added'.
 */
export class TransitSystem implements System<World> {
  readonly name = 'transporte-publico';
  lines: Line[] = [];
  private buses = new Map<number, Bus>(); // vehicle → bus
  private waiting = new Map<number, { agent: number; since: number }[]>();
  private rideOf = new Map<number, { line: number; board: number; alight: number }>();
  private grid!: PointGrid;
  private entLine: number[] = []; private entIdx: number[] = [];
  private w!: World;
  private scale = 8;
  totalBoardings = 0; busesRunning = 0; private kmAcc = 0;
  /** km rodados (ônibus×extensão) desde a última chamada — usado pelo orçamento diário */
  dailyBusKm(): number { const k = this.kmAcc; this.kmAcc = 0; return k; }

  constructor(private readonly opts: { scale: number }) { this.scale = opts.scale; }
  /** liga ao World antes do init (roteador necessário p/ construir linhas) */
  bind(w: World) { this.w = w; }

  init(ctx: SimContext<World>) {
    this.w = ctx.world;
    const { bus } = ctx;
    bus.on('minute', (e) => this.onMinute(e.minuteOfDay, ctx));
    bus.on('vehicle:busEdge', (e) => this.onBusEdge(e.vehicle, e.pathIdx, ctx));
    bus.on('vehicle:arrived', (e) => { if (e.kind === VK.BUS) this.endBus(e.vehicle, ctx); });
    bus.on('vehicle:blocked', (e) => { if (e.kind === VK.BUS) { this.w.traffic.removeVehicle(e.vehicle); this.endBus(e.vehicle, ctx); } });
    bus.on('road:changed', () => this.rerouteAffected());
  }

  /** constrói todas as linhas OSM (chamado pela criação da simulação) */
  buildFromCity() {
    const { city, graph } = this.w;
    for (const l of city.bus.lines) this.addLine(l.ref, l.name, l.stops.map((s) => [s[0], s[1]] as [number, number]), false);
    this.rebuildGrid();
    void graph;
  }

  /** cria linha a partir de pontos (x,y) das paradas; retorna id ou -1 se inviável */
  addLine(ref: string, name: string, stops: [number, number][], custom: boolean, headway = DEFAULT_HEADWAY): number {
    const { graph, traffic } = this.w;
    const nodes: number[] = [], xs: number[] = [], ys: number[] = [];
    for (const [x, y] of stops) {
      const n = graph.nearestNode(x, y, 250);
      if (n < 0 || n === nodes[nodes.length - 1]) continue;
      nodes.push(n); xs.push(graph.nodeX[n]); ys.push(graph.nodeY[n]);
    }
    if (nodes.length < 2) return -1;
    // custo em tempo livre (independe de congestão no momento da construção)
    const prevCost = traffic.router.cost;
    const ff = new Float32Array(graph.nE);
    for (let e = 0; e < graph.nE; e++) ff[e] = graph.eLen[e] / graph.eVf[e];
    traffic.router.cost = ff;
    const edges: number[] = [], stopEdgeIdx: number[] = [-1], cum: number[] = [0], keepNodes = [nodes[0]], kx = [xs[0]], ky = [ys[0]];
    const tmp: number[] = [];
    let dist = 0;
    for (let i = 1; i < nodes.length; i++) {
      const from = keepNodes[keepNodes.length - 1];
      if (traffic.router.route(from, nodes[i], tmp) < 0 || !tmp.length) continue;
      for (const e of tmp) { edges.push(e); dist += graph.eLen[e]; }
      stopEdgeIdx.push(edges.length - 1); cum.push(dist); keepNodes.push(nodes[i]); kx.push(xs[i]); ky.push(ys[i]);
    }
    traffic.router.cost = prevCost;
    if (keepNodes.length < 2) return -1;
    const id = this.lines.length;
    this.lines.push({
      id, ref, name, custom, active: true, stopNode: keepNodes, stopX: kx, stopY: ky, edges, stopEdgeIdx, cumDist: cum,
      headwayPeak: headway, headwayOff: headway * 2, offset: (id * 7) % 13, busesSpawned: 0, boardings: 0, kmRun: 0,
    });
    return id;
  }

  /** linhas cujo trajeto passa por via fechada são recalculadas pelos mesmos pontos de parada */
  private rerouteAffected() {
    const g = this.w.graph;
    for (const l of this.lines) {
      if (!l.edges.some((e) => g.closed[e])) continue;
      const stops = l.stopX.map((x, i) => [x, l.stopY[i]] as [number, number]);
      const tmp = this.addLine(l.ref, l.name, stops, l.custom, l.headwayPeak);
      if (tmp < 0) { l.active = false; continue; }
      const n = this.lines.pop()!; // reaproveita geometria calculada
      Object.assign(l, { stopNode: n.stopNode, stopX: n.stopX, stopY: n.stopY, edges: n.edges, stopEdgeIdx: n.stopEdgeIdx, cumDist: n.cumDist, delay: undefined });
    }
    this.rebuildGrid();
  }

  rebuildGrid() {
    const xs: number[] = [], ys: number[] = [];
    this.entLine = []; this.entIdx = [];
    for (const l of this.lines) l.stopX.forEach((x, i) => { xs.push(x); ys.push(l.stopY[i]); this.entLine.push(l.id); this.entIdx.push(i); });
    this.grid = new PointGrid(xs, ys, 300);
    this.gxs = xs; this.gys = ys;
  }
  private gxs: number[] = []; private gys: number[] = [];

  /** melhor opção de ônibus entre dois pontos (sem baldeação) ou null */
  findRide(ox: number, oy: number, dx: number, dy: number, maxWalk = 450): RideOption | null {
    const near = this.grid.within(ox, oy, maxWalk), now = this.minuteNow, weekend = this.w.clock.isWeekend;
    let best: RideOption | null = null;
    for (const ent of near) {
      const line = this.lines[this.entLine[ent]];
      if (!line.active) continue;
      const hw = this.headway(line, now, weekend); if (!hw) continue; // não está rodando agora
      const bi = this.entIdx[ent];
      const accessM = Math.hypot(this.gxs[ent] - ox, this.gys[ent] - oy);
      for (let j = bi + 1; j < line.stopX.length; j++) {
        const ex = line.stopX[j] - dx, ey = line.stopY[j] - dy; if (ex > maxWalk || ex < -maxWalk || ey > maxWalk || ey < -maxWalk) continue; // longe: nem calcula a distância
        const egressM = Math.hypot(ex, ey);
        if (egressM > maxWalk) continue;
        const ride = (line.cumDist[j] - line.cumDist[bi]) / BUS_SPEED_EST + (line.delay ? line.delay[j] - line.delay[bi] : 0);
        const wait = hw * 30; // metade do intervalo
        const minutes = (accessM / WALK + wait + ride + egressM / WALK) / 60;
        if (!best || minutes < best.minutes) best = { line: line.id, board: bi, alight: j, accessM, egressM, minutes };
      }
    }
    return best;
  }
  private get minuteNow() { return this.w.clock.minuteOfDay; }
  /** muda o intervalo (min) da linha no pico; fora dele é o dobro. Vale para ida e volta */
  setHeadway(id: number, min: number) { for (const l of this.pair(id)) { l.headwayPeak = Math.max(3, Math.min(60, min)); l.headwayOff = l.headwayPeak * 2; } }
  /** retira ou religa a linha: quem espera desiste e segue a pé; ônibus na rua terminam a viagem */
  setActive(id: number, on: boolean, ctx: SimContext<World>) {
    for (const l of this.pair(id)) {
      l.active = on; if (on) continue;
      for (const [k, q] of this.waiting) if (Math.floor(k / 1024) === l.id) { this.waiting.delete(k); for (const p of q) { this.rideOf.delete(p.agent); ctx.bus.emit('transit:alighted', { agent: p.agent }); } }
    }
  }
  /** ida e volta (linha do jogador) ou só ela mesma */
  pair(id: number): Line[] { const l = this.lines[id], o = l.back ? this.lines[id - 1] : this.lines[id + 1]?.back ? this.lines[id + 1] : null; return o ? [l, o] : [l]; }
  /** ônibus·km por dia útil da linha com o intervalo dado (estimativa pelo horário) */
  kmPerDay(l: Line, headwayPeak = l.headwayPeak): number { let n = 0; for (let m = 0; m < 1440; m++) { const h = this.headway({ ...l, headwayPeak, headwayOff: headwayPeak * 2 }, m, false); if (h > 0 && m % Math.max(1, Math.round(h)) === 0) n++; } return (n * l.cumDist[l.cumDist.length - 1]) / 1000; }

  /** agente chegou ao ponto de embarque: entra na fila da parada */
  queue(agent: number, line: number, board: number, alight: number, now: number) {
    this.rideOf.set(agent, { line, board, alight });
    const k = line * 1024 + board;
    let q = this.waiting.get(k);
    if (!q) this.waiting.set(k, (q = []));
    q.push({ agent, since: now });
  }

  private headway(l: Line, minuteOfDay: number, weekend: boolean) {
    const h = minuteOfDay / 60;
    if (weekend) return h >= 6 && h < 21 ? l.headwayOff * 1.3 : 0;
    if (h < 5.5 || h >= 23) return 0;
    const peak = (h >= 6.3 && h < 9) || (h >= 11.5 && h < 13.5) || (h >= 16.5 && h < 19.2);
    return peak ? l.headwayPeak : l.headwayOff;
  }

  private onMinute(m: number, ctx: SimContext<World>) {
    const weekend = ctx.clock.isWeekend;
    for (const l of this.lines) {
      if (!l.active) continue;
      const h = this.headway(l, m, weekend);
      if (h > 0 && (m + l.offset) % Math.max(1, Math.round(h)) === 0) this.spawn(l, ctx);
    }
    if (m % 15 === 0) this.updateDelays();
    if (m % 15 === 0) { // desistência: espera > 50 min
      const t = ctx.clock.t;
      for (const [k, q] of this.waiting) {
        for (let i = q.length - 1; i >= 0; i--) if (t - q[i].since > 3000) { const a = q[i].agent; q.splice(i, 1); this.rideOf.delete(a); ctx.bus.emit('transit:alighted', { agent: a }); }
        if (!q.length) this.waiting.delete(k);
      }
    }
  }

  /** o ônibus preso na fila dos carros demora mais: quem escolhe o modo leva isso em conta */
  updateDelays() {
    const T = this.w.traffic;
    for (const l of this.lines) { const D = [0]; let a = 0, k = 0; for (let i = 0; i < l.edges.length; i++) { a += T.busDelay(l.edges[i]); while (l.stopEdgeIdx[k + 1] === i) D[++k] = a; } l.delay = D; }
  }

  private spawn(l: Line, ctx: SimContext<World>) {
    const { traffic } = this.w;
    const v = traffic.addVehicle(-1, VK.BUS, BUS_PCE, l.edges);
    const b: Bus = { vehicle: v, line: l.id, nextStop: 1, lastIdx: -2, load: 0, riders: [] };
    this.buses.set(v, b);
    l.busesSpawned++; this.busesRunning++; this.kmAcc += l.cumDist[l.cumDist.length - 1] / 1000;
    this.boardAt(b, l, 0, ctx);
    traffic.vHold[v] = 15;
  }

  private boardAt(b: Bus, l: Line, stop: number, ctx: SimContext<World>) {
    const q = this.waiting.get(l.id * 1024 + stop);
    let moved = 0;
    if (q && q.length) {
      while (q.length && b.load + this.scale <= CAPACITY) {
        const p = q.shift()!;
        b.riders.push(p.agent); b.load += this.scale; moved++; ctx.bus.emit('transit:boarded', { agent: p.agent }); l.boardings += this.scale; this.totalBoardings += this.scale;
      }
      if (!q.length) this.waiting.delete(l.id * 1024 + stop);
    }
    return moved;
  }

  private onBusEdge(vehicle: number, pathIdx: number, ctx: SimContext<World>) {
    const b = this.buses.get(vehicle);
    if (!b || b.lastIdx === pathIdx) return;
    b.lastIdx = pathIdx;
    const l = this.lines[b.line];
    let handled = 0, stops = 0;
    while (b.nextStop < l.stopNode.length && l.stopEdgeIdx[b.nextStop] === pathIdx) {
      const s = b.nextStop++; stops++;
      // desembarque
      for (let i = b.riders.length - 1; i >= 0; i--) {
        const a = b.riders[i], r = this.rideOf.get(a);
        if (!r || r.alight === s || s === l.stopNode.length - 1) { b.riders.splice(i, 1); b.load -= this.scale; this.rideOf.delete(a); handled++; ctx.bus.emit('transit:alighted', { agent: a }); }
      }
      handled += this.boardAt(b, l, s, ctx);
      l.kmRun = l.cumDist[s] / 1000;
    }
    if (stops) this.w.traffic.vHold[vehicle] = 10 + handled * 1.2;
  }

  private endBus(vehicle: number, ctx: SimContext<World>) {
    const b = this.buses.get(vehicle);
    if (!b) return;
    for (const a of b.riders) { this.rideOf.delete(a); ctx.bus.emit('transit:alighted', { agent: a }); }
    this.buses.delete(vehicle); this.busesRunning--;
  }

  /** passageiros esperando (pessoas) */
  waitingPeople(): number { let n = 0; for (const q of this.waiting.values()) n += q.length; return n * this.scale; }
  /** posição de ônibus para render */
  forEachBus(fn: (x: number, y: number, load: number) => void, lead?: number) {
    const p: [number, number] = [0, 0];
    for (const [v, b] of this.buses) { this.w.traffic.position(v, p, lead); fn(p[0], p[1], b.load); }
  }
}
