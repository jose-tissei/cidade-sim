import { beforeAll, describe, expect, it } from 'vitest';
import { loadCityFs } from '../scripts/node-city.ts';
import { createSimulation } from '../src/sim/create.ts';
import { makeRng } from '../src/geo/geom.ts';
import { Router } from '../src/trafego/router.ts';

let sim: ReturnType<typeof createSimulation>;
beforeAll(async () => { sim = createSimulation(await loadCityFs(), { scale: 20, scenario: 'livre' }); while (sim.engine.clock.hour < 7.5) sim.engine.step(10); }, 120000);
/** rotas ao acaso: tempo do atalho com marcos sobre o tempo ótimo, achado pela busca simples; e ruas olhadas em cada uma */
const against = (n: number) => {
  const { graph: g, traffic: T } = sim.world, best = new Router(g, T.cost), r = makeRng(9), R: number[] = []; let few = 0, many = 0;
  while (R.length < n) {
    const a = r.int(g.nN), b = r.int(g.nN), p: number[] = [], t0 = best.route(a, b, []), t = T.router.route(a, b, p); expect(t < 0).toBe(t0 < 0); if (t0 <= 0) continue;
    many += best.nodesExpanded; few += T.router.nodesExpanded; R.push(t / t0);
    expect(g.eFrom[p[0]]).toBe(a); expect(g.eTo[p[p.length - 1]]).toBe(b); for (let i = 1; i < p.length; i++) expect(g.eFrom[p[i]]).toBe(g.eTo[p[i - 1]]);
  }
  return { mean: R.reduce((a, b) => a + b) / n, worst: Math.max(...R), best: Math.min(...R), ratio: few / many };
};
describe('rotas rápidas', () => {
  it('no pico, a rota com marcos é quase a ótima e olha menos da metade das ruas', () => { const r = against(200); expect(r.best).toBeGreaterThan(0.99999); expect(r.mean).toBeLessThan(1.01); expect(r.worst).toBeLessThan(1.3); expect(r.ratio).toBeLessThan(0.5); });
  it('depois que uma avenida fica bem mais rápida, as rotas continuam quase ótimas', () => {
    const { graph: g, traffic: T } = sim.world, L = Array.from({ length: g.nL }, (_, l) => l).filter((l) => g.data.cls[l] <= 2); for (const l of L) g.setLinkSpeedKmh(l, 200);
    sim.engine.bus.emit('road:changed', { links: L, kind: 'speed' }); const r = against(200); expect(r.mean).toBeLessThan(1.01); expect(r.worst).toBeLessThan(1.3);
  });
  it('o recálculo rápido das ruas dá o mesmo que o completo, com ruas paradas e em movimento', () => {
    const T = sim.world.traffic, p = T as unknown as { base: Float32Array; updateEdges(dt: number): void; idle: Uint8Array }; p.updateEdges(30); const cap = T.capRate.slice(), base = p.base.slice(), still = p.idle.reduce((a, b) => a + b, 0);
    expect(still).toBeGreaterThan(0); expect(still).toBeLessThan(T.g.nE); for (let e = 0; e < T.g.nE; e++) if (p.idle[e]) { expect(T.congestion[e]).toBeCloseTo(0, 5); expect(T.queued[e]).toBe(0); }
    T.recomputeCapacity(); expect([...T.capRate]).toEqual([...cap]); expect([...p.base]).toEqual([...base]);
  });
});
