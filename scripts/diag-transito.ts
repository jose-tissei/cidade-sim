// Diagnóstico: onde estão as filas longas numa hora do dia. Uso: npx tsx scripts/diag-transito.ts [hora=8] [escala=6]
import { loadCityFs } from './node-city.ts';
import { createSimulation } from '../src/sim/create.ts';
const until = parseFloat(process.argv[2] ?? '8'), scale = parseInt(process.argv[3] ?? '6');
const { engine, world } = createSimulation(await loadCityFs(), { scale });
while (engine.clock.hour < until) engine.step(10);
const T = world.traffic, g = world.graph, N = T.nodes;
const at = new Map<number, number[]>(); for (const id of T.active) { const e = T.edgeOf(id); (at.get(e) ?? at.set(e, []).get(e)!).push(id); }
console.log(`${engine.clock.format()} carros ${T.carsMoving} ônibus ${world.transit.busesRunning} cong ${T.delayRatio.toFixed(3)} barradas ${T.spillbacks} forçadas ${T.forced} semáforos ${N.count}`);
const q = Array.from({ length: g.nE }, (_, e) => e).filter((e) => T.queued[e] > 0).sort((a, b) => T.queued[b] - T.queued[a]);
const kind = (e: number) => (N.sig[e] >= 0 ? `sem.f${N.phase[e]} ${N.green(e).toFixed(0)}s` : N.inner[e] ? 'miolo' : N.yields(e) ? 'cede' : 'pref');
for (const e of q.slice(0, 25)) { const v = at.get(e) ?? [], nx = new Map<number, number>(); for (const id of v) { const p = T.vPath[id]!, i = T.vIdx[id]; if (i + 1 < p.length) nx.set(p[i + 1], (nx.get(p[i + 1]) ?? 0) + 1); }
  const [n1] = [...nx].sort((a, b) => b[1] - a[1]); console.log(`e${e} ${g.name(g.eLink[e])} cls${g.eCls[e]} ${g.eLen[e].toFixed(0)}m×${g.eLanes[e]} ${kind(e)} fila ${T.queued[e].toFixed(0)} n ${T.count[e].toFixed(0)}/${T.storage[e].toFixed(0)} ônibus ${v.filter((i) => T.vKind[i]).length}/${v.length} fluxo ${T.inflow[e].toFixed(0)} cap ${(T.capRate[e] * 3600).toFixed(0)} espera ${T.wait[e].toFixed(0)}/${T.headWait(e).toFixed(0)}s barrada ${T.spill[e]}s → ${n1 ? `e${n1[0]} ${T.count[n1[0]].toFixed(0)}/${T.storage[n1[0]].toFixed(0)}` : '-'}`); }
