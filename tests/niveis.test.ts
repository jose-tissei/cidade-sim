import { describe, it, expect } from 'vitest';
import type * as THREE from 'three';
import { makeProjection } from '../src/geo/projection.ts';
import { buildRoadGraph, layerOf, type OsmWay } from '../src/geo/graph-builder.ts';
import { RoadGraph } from '../src/geo/road-graph.ts';
import { TrafficSystem, VK } from '../src/trafego/traffic-system.ts';
import { EventBus } from '../src/core/events.ts';
import { RoadMesh } from '../src/render3d/roads-mesh.ts';
import { CarPath, type CarPose } from '../src/render3d/car-path.ts';
import { DECK_H } from '../src/render3d/road-levels.ts';

const proj = makeProjection({ lon: 0, lat: 0 }), P = (x: number, y: number) => { const [lon, lat] = proj.toLonLat(x, y); return { lon, lat }; };
// viaduto norte-sul (ponte entre y = -20 e 20) sobre avenida leste-oeste; um anel liga as duas
const ways: OsmWay[] = [
  { id: 1, tags: { highway: 'primary', lanes: '4' }, geometry: [P(-400, 0), P(400, 0)] },
  { id: 2, tags: { highway: 'secondary' }, geometry: [P(0, -400), P(0, -60), P(0, -20)] },
  { id: 3, tags: { highway: 'secondary', bridge: 'yes' }, geometry: [P(0, -20), P(0, 20)] },
  { id: 4, tags: { highway: 'secondary' }, geometry: [P(0, 20), P(0, 60), P(0, 400)] },
  { id: 5, tags: { highway: 'residential' }, geometry: [P(0, -60), P(200, -60)] },
  { id: 6, tags: { highway: 'residential' }, geometry: [P(400, 0), P(400, 400), P(0, 400), P(-400, 400), P(-400, 0), P(-400, -400), P(0, -400), P(200, -400), P(200, -60)] },
];
const g = new RoadGraph(buildRoadGraph(ways, proj).roads), T = new TrafficSystem(g), w: any = { graph: g, traffic: T }, R = new RoadMesh(w), L = R.levels;
const edge = (x0: number, y0: number, x1: number, y1: number) => { const a = g.nearestNode(x0, y0), b = g.nearestNode(x1, y1); for (let e = 0; e < g.nE; e++) if (g.eFrom[e] === a && g.eTo[e] === b) return e; throw new Error('sem aresta'); };

describe('desníveis', () => {
  it('camada: etiqueta layer, senão ponte/túnel', () => { expect([layerOf({ layer: '-1' }), layerOf({ bridge: 'viaduct' }), layerOf({ tunnel: 'yes' }), layerOf({ bridge: 'no' }), layerOf({ bridge: 'yes', layer: '2' })]).toEqual([-1, 1, -1, 0, 2]); });
  it('a via de cima passa livre, a de baixo fica no chão', () => {
    expect(L.crossings.length).toBe(1); const c = L.crossings[0];
    expect(L.at(c.up, c.su)).toBeGreaterThan(DECK_H - 0.3); expect(L.at(c.low, c.sl)).toBe(0);
  });
  it('rampas contínuas, sem degrau nem subida íngreme, e a rua ligada à rampa sobe junto', () => {
    for (let l = 0; l < g.nL; l++) for (let s = 0; s + 1 <= g.linkPlen[l]; s++) expect(Math.abs(L.at(l, s + 1) - L.at(l, s))).toBeLessThan(0.15);
    for (let l = 0; l < g.nL; l++) { expect(L.at(l, 0)).toBeCloseTo(L.nodeH[g.data.a[l]], 3); expect(L.at(l, g.linkPlen[l])).toBeCloseTo(L.nodeH[g.data.b[l]], 3); }
    expect(L.nodeH[g.nearestNode(0, -60)]).toBeGreaterThan(1); expect(L.nodeH[g.nearestNode(0, 400)]).toBe(0);
  });
  it('nenhum muro ou pilar fica no meio da via de baixo', () => {
    const wall = (R.group.children as THREE.Mesh[]).filter((m) => m.castShadow && !m.geometry.getAttribute('color')); let n = 0;
    for (const m of wall) { const p = m.geometry.getAttribute('position').array; for (let i = 0; i < p.length; i += 3) if (p[i + 1] < 4 && Math.abs(p[i + 2]) < 6 && Math.abs(p[i]) < 12) n++; }
    expect(wall.length).toBeGreaterThan(0); expect(n).toBe(0);
  });
});

describe('trajetória desenhada', () => {
  const C = new CarPath(w, R), at = { i: 0, d: 0 }, o: CarPose = { x: 0, y: 0, z: 0, dx: 0, dy: 0, slope: 0 };
  it('dobra a esquina em curva, sem salto nem giro brusco, e sobe a rampa', () => {
    const path = [edge(200, -400, 200, -60), edge(200, -60, 0, -60), edge(0, -60, 0, -20), edge(0, -20, 0, 20)]; let q: number[] | null = null, top = 0, step = 0, turn = 0;
    path.forEach((e, i) => { for (let d = 0; d < g.eLen[e]; d += 0.25) { C.pose(path, i, d, 0, false, 0, o); if (q) { step = Math.max(step, Math.hypot(o.x - q[0], o.y - q[1])); turn = Math.max(turn, Math.acos(Math.min(1, o.dx * q[2] + o.dy * q[3])) * 57.3); } q = [o.x, o.y, o.dx, o.dy]; top = Math.max(top, o.z); } });
    expect(step).toBeLessThan(1); expect(turn).toBeLessThan(12); expect(top).toBeGreaterThan(5);
  });
  it('entre passos o carro percorre o trajeto feito: contínuo, e quem chega completa o percurso', () => {
    const bus = new EventBus(), clock = { t: 0 }, ctx: any = { bus, world: w, clock, rng: null }; T.init(ctx);
    const path = [edge(200, -400, 200, -60), edge(200, -60, 0, -60), edge(0, -60, 0, -20), edge(0, -20, 0, 20)], id = T.addVehicle(1, VK.CAR, 4, path); let prev = 0, max = 0, last = 0;
    const cum = [0]; for (const e of path) cum.push(cum[cum.length - 1] + g.eLen[e]);
    for (let k = 0; k < 40 && (T.active.length || k === 0); k++) { T.update(10, ctx); clock.t += 10; for (let lead = 0; lead <= 10; lead += 0.5) if (T.locate(id, lead, at)) { const s = cum[at.i] + at.d; max = Math.max(max, Math.abs(s - prev)); prev = last = s; } }
    expect(max).toBeLessThan(12); expect(last).toBeCloseTo(cum[4], 0); expect(T.leaving).toEqual([id]);
    T.update(10, ctx); expect(T.leaving.length).toBe(0);
  });
});
