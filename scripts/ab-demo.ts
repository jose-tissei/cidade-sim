// A/B headless: mesma cidade/seed; B fecha a via arterial mais carregada às 06:00. Compara o pico da manhã.
import { loadCityFs } from './node-city.ts';
import { createSimulation } from '../src/sim/create.ts';
import { Interventions } from '../src/sim/interventions.ts';

const city = await loadCityFs();
const run = (closeLink: number | null) => {
  const { engine, world } = createSimulation(JSON.parse(JSON.stringify(city)), { scale: 8, seed: 5 });
  let closed = '';
  const out = { cong: 0, n: 0, carMin: 0, trips: 0, spill: 0 };
  engine.bus.on('trip:end', (e) => { if (e.mode === 'car' && engine.clock.hour >= 7 && engine.clock.hour < 9) { out.carMin += e.minutes; out.trips++; } });
  for (let i = 0; engine.clock.hour < 9.5; i++) {
    if (closeLink !== null && engine.clock.hour >= 6 && !closed) { new Interventions(engine).toggleRoad(closeLink, 1500); closed = world.graph.name(closeLink); }
    engine.step(10);
    if (engine.clock.hour >= 7 && engine.clock.hour < 9 && i % 6 === 0) { out.cong += world.metrics.congestedKm; out.spill += world.traffic.spillbacks; out.n++; }
  }
  return { ...out, avgCongKm: out.cong / out.n, avgCarMin: out.carMin / out.trips, spillAvg: out.spill / out.n, rerouted: world.agents.stats.rerouted, closed, top: world.metrics.topCongested(4), world };
};
// 1) acha o link mais carregado (A, até 07:45)
const probe = createSimulation(JSON.parse(JSON.stringify(city)), { scale: 8, seed: 5 });
for (let i = 0; i < (7.75 - 5.5) * 360; i++) probe.engine.step(10);
const g = probe.world.graph, t = probe.world.traffic;
let best = -1, bf = 0;
for (let l = 0; l < g.nL; l++) { if (g.data.cls[l] > 3) continue; const f = t.inflow[g.linkFwd[l]] + (g.linkBwd[l] >= 0 ? t.inflow[g.linkBwd[l]] : 0); if (f > bf) { bf = f; best = l; } }
console.log(`via mais carregada: ${g.name(best)} (${bf.toFixed(0)} veic/h, ${g.data.len[best].toFixed(0)} m)`);
const A = run(null), B = run(best);
const fmt = (r: any) => `km lentos (7–9h, média) ${r.avgCongKm.toFixed(2)} | tempo médio carro 7–9h ${r.avgCarMin.toFixed(2)} min | filas barradas ${r.spillAvg.toFixed(0)} | desvios ${r.rerouted}`;
console.log('A (sem intervenção):', fmt(A)); console.log('B (via fechada):    ', fmt(B));
console.log('top B:', B.top.map((x: any) => `${x.name} ${x.kmh.toFixed(0)}km/h`).join('; '));
