import { describe, it, expect } from 'vitest';
import type * as THREE from 'three';
import { makeProjection } from '../src/geo/projection.ts';
import { buildRoadGraph, type OsmWay } from '../src/geo/graph-builder.ts';
import { RoadGraph } from '../src/geo/road-graph.ts';
import { TrafficSystem } from '../src/trafego/traffic-system.ts';
import { RoadMesh } from '../src/render3d/roads-mesh.ts';

const proj = makeProjection({ lon: 0, lat: 0 }), P = (x: number, y: number) => { const [lon, lat] = proj.toLonLat(x, y); return { lon, lat }; };
const ways: OsmWay[] = [
  { id: 1, tags: { highway: 'secondary', lanes: '4' }, geometry: [P(-100, 0), P(0, 0), P(100, 0)] },
  { id: 2, tags: { highway: 'residential' }, geometry: [P(0, -100), P(0, 0), P(0, 100)] },
  { id: 3, tags: { highway: 'residential' }, geometry: [P(100, 0), P(100, 100), P(0, 100)] },
];
const g = new RoadGraph(buildRoadGraph(ways, proj, [proj.toLonLat(0, 0) as [number, number]]).roads);
const R = new RoadMesh({ graph: g, traffic: new TrafficSystem(g) } as any);
const asphalt = (R.group.children as THREE.Mesh[]).filter((m) => m.renderOrder === -60);

/** o ponto (x,y) está coberto por asfalto? */
function covered(x: number, y: number) {
  for (const m of asphalt) { const p = m.geometry.getAttribute('position').array; for (let i = 0; i < p.length; i += 9) {
    let pos = 0, neg = 0; for (let k = 0; k < 3; k++) { const a = i + k * 3, b = i + ((k + 1) % 3) * 3, c = (p[b] - p[a]) * (-y - p[a + 2]) - (p[b + 2] - p[a + 2]) * (x - p[a]); if (c > 1e-4) pos++; if (c < -1e-4) neg++; }
    if (!(pos && neg)) return true; } }
  return false;
}
describe('malha viária 3D', () => {
  it('geometria finita e virada para cima', () => { for (const m of R.group.children as THREE.Mesh[]) { const p = m.geometry.getAttribute('position').array; let bad = 0; for (let i = 0; i < p.length; i += 9) { if (!Number.isFinite(p[i] + p[i + 2])) bad++; const up = (p[i + 5] - p[i + 2]) * (p[i + 6] - p[i]) - (p[i + 3] - p[i]) * (p[i + 8] - p[i + 2]); if (up < -1e-2) bad++; } expect(bad).toBe(0); } });
  it('cruzamento sem buracos, com a esquina arredondada', () => {
    for (let x = -7; x <= 7; x += 0.7) for (let y = -4; y <= 4; y += 0.7) expect(covered(x, y)).toBe(true);
    const w = g.eLanes[0] * 2 * 3.3 / 2 + 0.7; // meia-largura da avenida; rua local tem 4 m
    expect(covered(4.6, w + 0.6)).toBe(true); expect(covered(14, w + 8)).toBe(false);
  });
  it('curva fechada (duas vias no nó) não deixa cunha aberta do lado de fora', () => { for (let a = 0; a <= 90; a += 10) { const t = (a * Math.PI) / 180; expect(covered(100 + Math.cos(t) * 3.4, 100 + Math.sin(t) * 3.4)).toBe(true); } });
  it('recuo do cruzamento cabe no trecho', () => { for (let l = 0; l < g.nL; l++) { expect(R.trim[l * 2] + R.trim[l * 2 + 1]).toBeLessThanOrEqual(g.linkPlen[l] + 1e-3); } });
});
