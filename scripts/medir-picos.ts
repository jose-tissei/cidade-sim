// Retrato do pior momento do pico da manhã em cada cruzamento que pode virar chamado: é o que a prévia mostra antes da primeira manhã medida.
// Gera src/mandato/pico.json (cruzamento → [aresta, carros por hora, espera em s]). Uso: npx tsx scripts/medir-picos.ts
import { writeFileSync } from 'node:fs';
import { loadCityFs } from './node-city.ts';
import { createSimulation } from '../src/sim/create.ts';
import { LESSONS } from '../src/mandato/scenarios.ts';
import BASE from '../src/mandato/base.json';

const { engine, world: w } = createSimulation(await loadCityFs(), { scale: 6, seed: 42, scenario: 'mandato' }), N = w.traffic.nodes, g = w.graph, out: Record<string, number[][]> = {};
while (engine.clock.day === 0 && engine.clock.hour < 9.05) engine.step(10);
for (const n of new Set([...(BASE as any).pool.map((p: any) => p.node as number), ...Object.values(LESSONS).flatMap((l) => l.node ?? [])])) {
  const ns = N.nodesAt(n), s = w.mandate.peaks.worst(ns)!, E = new Set(ns.flatMap((m) => g.linksAt(m).flatMap((l) => [g.linkFwd[l], g.linkBwd[l]]).filter((e) => e >= 0 && g.eTo[e] === m)));
  out[n] = [...E].map((e) => [e, Math.round(s.inflow[e]), Math.round(s.wait[e])]);
}
writeFileSync('src/mandato/pico.json', JSON.stringify(out)); console.log(Object.keys(out).length, 'cruzamentos', JSON.stringify(out).length, 'bytes');
