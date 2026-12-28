// A/B headless: instala semáforo nos cruzamentos sem controle com mais atraso e retira um dos mais movimentados. Uso: npx tsx scripts/ab-semaforo.ts [n=3]
import { loadCityFs } from './node-city.ts';
import { createSimulation } from '../src/sim/create.ts';
const city = await loadCityFs(), top = parseInt(process.argv[2] ?? '3');
const run = (act: (T: any) => void, watch: (T: any) => number[][], seed = 5) => {
  const { engine, world } = createSimulation(JSON.parse(JSON.stringify(city)), { scale: 6, seed }), T = world.traffic; act(T); const W = watch(T), acc = W.map(() => 0); let n = 0, car = 0, trips = 0;
  engine.bus.on('trip:end', (e) => { if (e.mode === 'car' && engine.clock.hour >= 7) { car += e.minutes; trips++; } });
  for (let i = 0; engine.clock.hour < 9; i++) { engine.step(10); if (engine.clock.hour >= 7 && i % 6 === 0) { W.forEach((E, k) => { acc[k] += T.meanWait(E); }); n++; } }
  return { wait: acc.map((a) => a / n), car: car / trips, T };
};
const base = run(() => {}, () => []), T0 = base.T, N = T0.nodes, g = T0.g, seen = new Set<number>(), J: { ns: number[]; d: number }[] = [];
for (let n = 0; n < g.nN; n++) if (N.at[n] < 0 && !seen.has(n) && g.linksAt(n).length > 2) { const ns = N.nodesAt(n); ns.forEach((m) => seen.add(m)); const E = N.entering(ns); J.push({ ns, d: E.reduce((a, e) => a + T0.wait[e] * T0.inflow[e], 0) }); }
J.sort((a, b) => b.d - a.d); const S = N.members.map((ns) => ({ ns, d: N.entering(ns).reduce((a, e) => a + T0.inflow[e], 0) })).sort((a, b) => b.d - a.d);
const cases = [...J.slice(0, top).map((j) => ({ ...j, on: true })), { ...S[0], on: false }], W = cases.map((c) => N.entering(c.ns));
for (const seed of [5, 6]) { const A = run(() => {}, () => W, seed); console.log(`semente ${seed}, sem mudança: carro ${A.car.toFixed(2)} min`);
  cases.forEach((c, k) => { const B = run((T) => T.setSignal(c.ns, c.on), () => W, seed); console.log(`  ${c.on ? 'instala' : 'retira '} ${N.label(c.ns)}: espera ${A.wait[k].toFixed(0)} → ${B.wait[k].toFixed(0)} s; carro ${B.car.toFixed(2)} min  @ ${g.nodeX[c.ns[0]] | 0},${g.nodeY[c.ns[0]] | 0}`); }); }
