import { describe, it, expect } from 'vitest';
import { makeProjection } from '../src/geo/projection.ts';
import { buildRoadGraph, type OsmWay } from '../src/geo/graph-builder.ts';
import { RoadGraph } from '../src/geo/road-graph.ts';
import { TrafficSystem, VK, JAM_M } from '../src/trafego/traffic-system.ts';
import { CYCLE_S, gapCapacity } from '../src/trafego/intersections.ts';
import { EventBus } from '../src/core/events.ts';

const proj = makeProjection({ lon: 0, lat: 0 });
const P = (x: number, y: number) => { const [lon, lat] = proj.toLonLat(x, y); return { lon, lat }; };
const ll = (x: number, y: number) => proj.toLonLat(x, y) as [number, number];
// avenida leste-oeste cruzada por duas ruas (x=0 e x=200)
const ways: OsmWay[] = [
  { id: 1, tags: { highway: 'secondary', lanes: '2' }, geometry: [P(-300, 0), P(0, 0), P(200, 0), P(500, 0)] },
  { id: 2, tags: { highway: 'residential' }, geometry: [P(0, -300), P(0, 0), P(0, 300)] },
  { id: 3, tags: { highway: 'residential' }, geometry: [P(200, -300), P(200, 0), P(200, 300)] },
];
function mk(signals: [number, number][], W = ways) {
  const g = new RoadGraph(buildRoadGraph(W, proj, signals).roads), T = new TrafficSystem(g), bus = new EventBus(), clock = { t: 0 };
  const ctx: any = { bus, world: {}, clock, rng: null }; T.init(ctx);
  const edge = (x0: number, y0: number, x1: number, y1: number) => { const a = g.nearestNode(x0, y0), b = g.nearestNode(x1, y1); for (let e = 0; e < g.nE; e++) if (g.eFrom[e] === a && g.eTo[e] === b) return e; throw new Error('sem aresta'); };
  const run = (s: number, each?: () => void) => { for (let k = 0; k < s / 10; k++) { each?.(); T.update(10, ctx); clock.t += 10; } };
  return { g, T, bus, edge, run };
}

describe('semáforos', () => {
  const { g, T, edge } = mk([ll(0, 0)]), N = T.nodes;
  const main = edge(-300, 0, 0, 0), back = edge(200, 0, 0, 0), side = edge(0, -300, 0, 0);
  it('fases: sentidos opostos juntos, transversal separada, nunca verdes ao mesmo tempo', () => {
    expect(N.count).toBe(1); expect(N.phase[main]).toBe(N.phase[back]); expect(N.phase[side]).not.toBe(N.phase[main]);
    let gm = 0, gs = 0;
    for (let t = 0; t < CYCLE_S; t++) { const a = N.light(main, t), b = N.light(side, t); expect(a > 0 && b > 0).toBe(false); if (a === 2) gm++; if (b === 2) gs++; }
    expect(Math.abs(gm - N.green(main))).toBeLessThanOrEqual(1); expect(Math.abs(gs - N.green(side))).toBeLessThanOrEqual(1);
    let sum = 0; for (let t = 0; t < CYCLE_S; t += 10) sum += N.greenIn(main, t, 10); expect(sum).toBeCloseTo(N.green(main), 3);
  });
  it('o verde migra para a fase com mais demanda, com mínimo para a outra', () => {
    for (let i = 0; i < 30; i++) N.retime((e) => (e === side ? 0.4 : 0.01), () => 0.5);
    expect(N.green(side)).toBeGreaterThan(N.green(main) * 2); expect(N.green(main)).toBeGreaterThanOrEqual(15);
    expect(g.nodeSignal.reduce((a, b) => a + b, 0)).toBe(1);
  });
  it('descarga saturada respeita saturação × verde', () => {
    const s = mk([ll(0, 0)]), e = s.edge(-300, 0, 0, 0), path = [e, s.edge(0, 0, 200, 0), s.edge(200, 0, 500, 0)]; let out = 0;
    s.bus.on('vehicle:arrived', () => { out += 4; });
    s.run(900, () => { while (s.T.queued[e] < 30 && s.T.count[e] < 45) s.T.addVehicle(-1, VK.CAR, 4, path); }); out = 0;
    s.run(3600, () => { while (s.T.count[e] < 45) s.T.addVehicle(-1, VK.CAR, 4, path); });
    const cap = 0.5 * s.g.eLanes[e] * (s.T.nodes.green(e) / CYCLE_S) * 3600;
    expect(out / cap).toBeGreaterThan(0.9); expect(out / cap).toBeLessThan(1.08);
  });
});

describe('filas físicas', () => {
  it('gargalo enche o trecho, a fila recua para o anterior e não passa da lotação', () => {
    const s = mk([]), a = s.edge(-300, 0, 0, 0), b = s.edge(0, 0, 200, 0), c = s.edge(200, 0, 500, 0), side = s.edge(0, -300, 0, 0), up = s.edge(0, 0, 0, 300);
    // satura a saída: trecho c lotado e sem escoar
    s.T.storage[c] = 0; s.T.recomputeCapacity = () => {}; // congela a lotação forçada
    let left = 0; s.bus.on('vehicle:arrived', (v: any) => { if (v.owner === 7) left++; });
    let k = 0; s.run(120, () => { if (k++ < 12) s.T.addVehicle(-1, VK.CAR, 4, [a, b, c]); });
    expect(s.T.count[b]).toBeGreaterThanOrEqual(s.T.storage[b]); expect(s.T.count[b]).toBeLessThan(s.T.storage[b] + 4);
    expect(s.T.storage[b]).toBeCloseTo((200 * s.g.eLanes[b]) / JAM_M, 0);
    expect(s.T.queued[a]).toBeGreaterThan(0); expect(s.T.spillbacks).toBeGreaterThan(0);
    // quem cruza sem usar o trecho lotado continua passando
    s.T.addVehicle(7, VK.CAR, 4, [side, up]); s.run(150); expect(left).toBe(1);
  });
  it('conserva veículos: nada some nem fica na contagem depois que todos chegam', () => {
    const s = mk([ll(0, 0)]), path = [s.edge(-300, 0, 0, 0), s.edge(0, 0, 200, 0), s.edge(200, 0, 500, 0)]; let n = 0; s.bus.on('vehicle:arrived', () => n++);
    let k = 0; s.run(600, () => { if (k++ < 30) s.T.addVehicle(-1, VK.CAR, 4, path); }); s.run(1800);
    expect(n).toBe(30); expect(s.T.active.length).toBe(0); expect(Math.max(...s.T.count)).toBeLessThan(0.01); expect(Math.max(...s.T.queued)).toBe(0);
  });
});

describe('preferencial', () => {
  it('rua local cede à avenida, e perde capacidade quando a avenida enche', () => {
    const { T, edge } = mk([]), side = edge(0, -300, 0, 0), main = edge(-300, 0, 0, 0);
    expect(T.nodes.yields(side)).toBe(true); expect(T.nodes.yields(main)).toBe(false);
    expect(gapCapacity(0) * 3600).toBeGreaterThan(1000); expect(gapCapacity(800)).toBeLessThan(gapCapacity(200)); expect(gapCapacity(5000)).toBeGreaterThan(0);
  });
});

describe('semáforos do jogador', () => {
  const flow = (s: ReturnType<typeof mk>, secs: number) => { // avenida cheia nos dois sentidos + rua transversal
    const E = s.edge, ew = [E(-300, 0, 0, 0), E(0, 0, 200, 0), E(200, 0, 500, 0)], we = [E(500, 0, 200, 0), E(200, 0, 0, 0), E(0, 0, -300, 0)], side = [E(0, -300, 0, 0), E(0, 0, 0, 300)];
    s.run(secs, () => { s.T.addVehicle(-1, VK.CAR, 3, ew); s.T.addVehicle(-1, VK.CAR, 3, we); s.T.addVehicle(-1, VK.CAR, 1, side); });
  };
  it('instalar controla todas as chegadas; retirar volta ao estado original', () => {
    const s = mk([]), n = s.g.nearestNode(0, 0), N = s.T.nodes, side = s.edge(0, -300, 0, 0), v = N.version;
    expect(N.nodesAt(n)).toEqual([n]); expect(N.entering([n]).length).toBe(4); expect(s.g.nearestJunction(5, 5, 50)).toBe(n); expect(s.g.nearestJunction(-300, 0, 50)).toBe(-1);
    s.T.setSignal([n], true); expect(N.count).toBe(1); expect(N.approaches[N.at[n]].length).toBe(4); expect(N.sig[side]).toBe(0); expect(N.yields(side)).toBe(false); expect(N.version).toBeGreaterThan(v);
    s.T.setSignal([n], false); expect(N.count).toBe(0); expect(N.sig[side]).toBe(-1); expect(N.yields(side)).toBe(true);
  });
  it('ajuda a rua que cedia a uma avenida cheia', () => {
    const a = mk([]), b = mk([]), side = a.edge(0, -300, 0, 0); b.T.setSignal([b.g.nearestNode(0, 0)], true); flow(a, 3600); flow(b, 3600);
    expect(b.T.wait[side]).toBeLessThan(a.T.wait[side] * 0.7); expect(b.T.queued[side]).toBeLessThan(a.T.queued[side]);
  });
  it('verde fixo não muda com a demanda, respeita os limites e sobrevive a outro semáforo novo', () => {
    const s = mk([ll(0, 0)]), n = s.g.nearestNode(0, 0), N = s.T.nodes, side = s.edge(0, -300, 0, 0);
    s.T.setGreen(n, 30); expect(N.mainGreen(N.at[n])).toBe(30); expect(N.green(side)).toBe(CYCLE_S - 10 - 30); flow(s, 1800); expect(N.mainGreen(N.at[n])).toBe(30);
    s.T.setSignal([s.g.nearestNode(200, 0)], true); expect(N.count).toBe(2); expect(N.mainGreen(N.at[n])).toBe(30); expect(N.manual[N.at[n]]).toBe(1);
    s.T.setGreen(n, 500); expect(N.green(side)).toBe(15); s.T.setGreen(n, null); expect(N.manual[N.at[n]]).toBe(0);
  });
  it('ninguém some ao trocar o controle com fila formada', () => {
    const s = mk([]), n = s.g.nearestNode(0, 0); let out = 0; s.bus.on('vehicle:arrived', () => out++);
    flow(s, 600); s.T.setSignal([n], true); flow(s, 600); s.T.setSignal([n], false); s.run(9000); expect(out).toBe(360); expect(s.T.active.length).toBe(0);
  });
  it('guarda a espera de ontem no mesmo horário', () => {
    const s = mk([ll(0, 0)]), e = s.edge(0, -300, 0, 0); s.run(3600); expect(s.T.meanWait([e], 1)).toBeNaN(); s.run(86400); expect(s.T.meanWait([e], 1)).toBeCloseTo(s.T.meanWait([e]), -1);
  });
});

describe('faixa de ônibus', () => {
  /** avenida de 2 faixas com semáforo e demanda acima da capacidade; devolve o tempo do ônibus e quantos carros passaram */
  const trip = (lane: boolean) => {
    const { g, T, bus, edge, run } = mk([ll(0, 0)], ways.map((w) => (w.id === 1 ? { ...w, tags: { ...w.tags, lanes: '4' } } : w))), a = edge(-300, 0, 0, 0), b = edge(0, 0, 200, 0), c = edge(200, 0, 500, 0), arr = { car: 0, bus: 0 }; let now = 0;
    T.setGreen(g.eTo[a], 20); if (lane) T.setBusLane([a, b, c].map((e) => g.eLink[e]), true);
    bus.on('vehicle:arrived', (e) => { if (e.kind === VK.BUS) arr.bus = now; else arr.car++; });
    const cars = () => { now += 10; for (let k = 0; k < 6; k++) if (T.count[a] < T.storage[a]) T.addVehicle(-1, VK.CAR, 1, [a, b, c]); };
    run(900, cars); const t0 = now; T.addVehicle(-1, VK.BUS, 2.5, [a, b, c]); run(1200, cars);
    return { bus: arr.bus - t0, car: arr.car, T, g, links: [a, b, c].map((e) => g.eLink[e]), edges: [a, b, c], run };
  };
  const no = trip(false), yes = trip(true);
  it('o ônibus passa ao lado da fila; os carros perdem vazão', () => { expect(yes.bus).toBeGreaterThan(0); expect(yes.bus).toBeLessThan(no.bus * 0.6); expect(yes.car).toBeLessThan(no.car); });
  it('o ônibus respeita o vermelho', () => { const free = 800 / (yes.g.eVf[yes.edges[0]] * 0.85); expect(yes.bus).toBeGreaterThanOrEqual(free - 10); });
  it('pintar e apagar com ônibus na via não deixa vaga ocupada para sempre', () => {
    const { T, links, edges, run } = trip(false); for (let k = 0; k < 6; k++) { T.addVehicle(-1, VK.BUS, 2.5, [...edges]); run(20); T.setBusLane(links, k % 2 === 0); }
    run(6000); expect(T.active.length).toBe(0); for (const e of edges) expect(T.count[e]).toBeCloseTo(0, 3);
  });
});
