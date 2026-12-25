import { describe, it, expect } from 'vitest';
import { existsSync } from 'node:fs';
import { loadCityFs } from '../scripts/node-city.ts';
import { createSimulation } from '../src/sim/create.ts';
import { Interventions } from '../src/sim/interventions.ts';
import { serialize, restore, baselineOf } from '../src/persistencia/save.ts';

const has = existsSync('public/data/meta.json');
describe.skipIf(!has)('integração (dados assados de Maringá)', async () => {
  const city = await loadCityFs();
  const mk = () => createSimulation(JSON.parse(JSON.stringify(city)), { scale: 12, seed: 3 });
  const sim = mk();
  const { engine, world } = sim;

  it('população conserva o total IBGE por setor', () => {
    const P = world.pop.places, S = city.sectors;
    const bySec = new Float64Array(S.id.length);
    for (let p = 0; p < P.n; p++) if (P.sector[p] >= 0) bySec[P.sector[p]] += P.residents[p];
    let bad = 0;
    for (let s = 0; s < S.id.length; s++) if (S.urban[s] && Math.abs(bySec[s] - S.pop[s]) > 0.5) bad++;
    expect(bad).toBe(0);
  });
  it('agentes ≈ população/escala', () => {
    expect(Math.abs(world.agents.population - 407000)).toBeLessThan(6000);
  });
  it('simula o pico da manhã: viagens, carros e ônibus', () => {
    engine.clock.t = 6.4 * 3600; engine.resync(); world.agents.planDay(0, 384);
    for (let i = 0; i < 6 * 150; i++) engine.step(10);
    expect(world.agents.stats.tripsStarted).toBeGreaterThan(2000);
    expect(world.agents.stats.doneCar).toBeGreaterThan(100);
    expect(world.transit.busesRunning).toBeGreaterThan(10);
    expect(world.metrics.avgCarMin).toBeGreaterThan(1);
  });
  it('serviços: nova escola aumenta a cobertura', () => {
    const iv = new Interventions(engine);
    const w = world.services;
    // posição com baixa cobertura: nó com pior tempo entre residências
    let best = 0, bx = 0, by = 0;
    for (let n = 0; n < world.graph.nN; n += 7) { const d = w.dist[0][n]; if (Number.isFinite(d) && d > best) { best = d; bx = world.graph.nodeX[n]; by = world.graph.nodeY[n]; } }
    const r = iv.addFacility(0, bx, by);
    expect(r.after).toBeGreaterThan(r.before);
  });
  it('fechar via dispara road:changed e vias ficam fechadas; reabrir restaura', () => {
    const iv = new Interventions(engine); let n = 0;
    engine.bus.on('road:changed', () => n++);
    const l = world.graph.nearestLink(0, 0, 3000);
    expect(iv.toggleRoad(l)).toBe(true); expect(world.graph.closed[world.graph.linkFwd[l]]).toBe(1);
    expect(iv.toggleRoad(l)).toBe(false); expect(n).toBe(2);
  });
  it('persistência: round-trip preserva relógio, intervenções e população', () => {
    const base = baselineOf(mk());
    const iv = new Interventions(engine);
    const l = world.graph.nearestLink(500, 500, 3000);
    iv.toggleRoad(l);
    const save = JSON.parse(JSON.stringify(serialize(sim, base, base.facilities, base.lines)));
    const fresh = mk(); restore(fresh, save);
    expect(fresh.engine.clock.t).toBe(engine.clock.t);
    expect(fresh.world.graph.closed[fresh.world.graph.linkFwd[l]]).toBe(1);
    expect(fresh.world.agents.n).toBe(world.agents.n);
    expect(fresh.world.city.facilities.x.length).toBe(world.city.facilities.x.length);
  }, 60000);
}, 120000);
