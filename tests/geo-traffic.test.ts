import { describe, it, expect } from 'vitest';
import { makeProjection } from '../src/geo/projection.ts';
import { buildRoadGraph, type OsmWay } from '../src/geo/graph-builder.ts';
import { RoadGraph } from '../src/geo/road-graph.ts';
import { Router } from '../src/trafego/router.ts';
import { TrafficSystem, VK } from '../src/trafego/traffic-system.ts';
import { EventBus } from '../src/core/events.ts';

const proj = makeProjection({ lon: 0, lat: 0 });
const P = (x: number, y: number) => { const [lon, lat] = proj.toLonLat(x, y); return { lon, lat }; };
// grade 3x2: dois caminhos A→B: reta (curta, via "secondary") e desvio (longo)
const ways: OsmWay[] = [
  { id: 1, tags: { highway: 'secondary', lanes: '2', maxspeed: '60' }, geometry: [P(0, 0), P(500, 0), P(1000, 0)] },
  { id: 2, tags: { highway: 'residential' }, geometry: [P(0, 0), P(0, 300), P(500, 300), P(1000, 300), P(1000, 0)] },
  { id: 3, tags: { highway: 'residential', oneway: 'yes' }, geometry: [P(500, 0), P(500, 300)] },
  { id: 4, tags: { highway: 'residential' }, geometry: [P(5000, 5000), P(5100, 5000)] }, // ilha desconectada
];

describe('geo/graph-builder', () => {
  const { roads, quality } = buildRoadGraph(ways, proj);
  it('divide em interseções e descarta ilhas (SCC)', () => {
    expect(roads.a.length).toBe(5); 
    expect(quality.droppedLinks).toBeGreaterThan(0);
  });
  it('mão única e faixas padrão', () => {
    const k = roads.oneway.indexOf(1);
    expect(roads.oneway[k]).toBe(1);
    expect(roads.lanes[0]).toBe(1);
  });
});

describe('trafego/router + congestionamento', () => {
  const { roads } = buildRoadGraph(ways, proj);
  const g = new RoadGraph(roads);
  const cost = new Float32Array(g.nE);
  for (let e = 0; e < g.nE; e++) cost[e] = g.eLen[e] / g.eVf[e];
  const r = new Router(g, cost);
  const A = g.nearestNode(0, 0), B = g.nearestNode(1000, 0);
  it('A* acha a rota mais rápida e respeita fechamento', () => {
    const path: number[] = [];
    const t = r.route(A, B, path);
    expect(t).toBeGreaterThan(0);
    const len1 = path.reduce((a, e) => a + g.eLen[e], 0);
    expect(len1).toBeCloseTo(1000, -1);
    for (const e of path) g.closed[e] = 1; // fecha a via direta
    const alt: number[] = [];
    expect(r.route(A, B, alt)).toBeGreaterThan(t);
    expect(alt.reduce((a, e) => a + g.eLen[e], 0)).toBeGreaterThan(len1);
    for (const e of path) g.closed[e] = 0;
  });
  it('fluxo acima da capacidade forma fila e reduz a velocidade', () => {
    const tr = new TrafficSystem(g);
    const bus = new EventBus();
    const ctx: any = { bus, world: {}, clock: {}, rng: null };
    tr.init(ctx);
    const path: number[] = [];
    r.route(A, B, path);
    const e0 = path[0], v0 = tr.vNow[e0];
    for (let step = 0; step < 120; step++) {
      for (let k = 0; k < 6; k++) tr.addVehicle(1, VK.CAR, 4, path); // ~ 2 veic/s ≫ capacidade
      tr.update(10, ctx);
    }
    expect(tr.vNow[e0]).toBeLessThan(v0 * 0.7);
    expect(tr.queued.some((q) => q > 0)).toBe(true);
  });
});

describe('faixas que o OSM não informa', () => {
  it('usa o que está registrado; senão, outro trecho da mesma via; senão, o mais comum do tipo de via', () => {
    const at = (id: number, y: number, tags: Record<string, string>): OsmWay => ({ id, tags: { highway: 'secondary', ...tags }, geometry: [P(0, y), P(1500, y)] }), side = (id: number, x: number): OsmWay => ({ id, tags: { highway: 'residential', name: `Rua ${id}`, lanes: '2' }, geometry: [0, 200, 400, 600].map((y) => P(x, y)) });
    const { roads: r } = buildRoadGraph([at(1, 0, { name: 'Av. A', lanes: '4' }), at(2, 200, { name: 'Av. A' }), at(3, 400, { name: 'Av. B', lanes: '2' }), at(4, 600, { name: 'Av. C' }), side(5, 0), side(6, 1500)], proj);
    const get = (n: string) => r.a.map((_, i) => i).filter((i) => r.names[r.nameIdx[i]] === n).map((i) => `${r.lanes[i]} de ${r.laneSrc![i]}`).sort();
    expect(get('Av. A')).toEqual(['2 de 0', '2 de 1']); expect(get('Av. B')).toEqual(['1 de 0']); expect(get('Av. C')[0]).toMatch(/de 2$/);
  });
});
