// Diagnóstico: cruzamentos em desnível, altura livre desenhada e inclinação das rampas. Uso: npx tsx scripts/diag-niveis.ts
import { loadCityFs } from './node-city.ts';
import { RoadGraph } from '../src/geo/road-graph.ts';
import { TrafficSystem } from '../src/trafego/traffic-system.ts';
import { RoadMesh } from '../src/render3d/roads-mesh.ts';
const g = new RoadGraph((await loadCityFs()).roads), t0 = performance.now(), R = new RoadMesh({ graph: g, traffic: new TrafficSystem(g) } as any), L = R.levels;
let up = 0, km = 0, max = 0, steep = -1;
for (let l = 0; l < g.nL; l++) if (L.raised(l)) { up++; for (let s = 0; s + 2 <= g.linkPlen[l]; s += 2) { const a = L.at(l, s), b = L.at(l, s + 2); if (a > 0.05) km += 0.002; if (Math.abs(a - b) / 2 > max) { max = Math.abs(a - b) / 2; steep = l; } } }
console.log(`${L.crossings.length} cruzamentos em desnível, ${up} trechos elevados (${km.toFixed(1)} km), inclinação máx ${(max * 100).toFixed(1)}% (${g.name(steep)}), malha em ${(performance.now() - t0).toFixed(0)} ms`);
for (const c of L.crossings) { const f = L.at(c.up, c.su) - L.at(c.low, c.sl); if (f < 5.5) console.log(`baixo: ${f.toFixed(1)} m  ${g.name(c.up)} (${L.at(c.up, c.su).toFixed(1)}) sobre ${g.name(c.low)} (${L.at(c.low, c.sl).toFixed(1)}) em ${c.x | 0},${c.y | 0} camadas ${g.data.layer![c.up]}/${g.data.layer![c.low]}`); }
const big = new Map<string, string>(); for (const c of L.crossings) big.set(`${Math.round(c.x / 200)}_${Math.round(c.y / 200)}`, `${g.name(c.up)} × ${g.name(c.low)} @ ${c.x | 0},${c.y | 0}`); console.log([...big.values()].join('\n'));
