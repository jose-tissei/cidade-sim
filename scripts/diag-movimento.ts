// Diagnóstico: os carros desenhados andam sem saltar? Mede deslocamento e giro por meio segundo no pico. Uso: npx tsx scripts/diag-movimento.ts [hora=8]
import { loadCityFs } from './node-city.ts';
import { createSimulation } from '../src/sim/create.ts';
import { RoadMesh } from '../src/render3d/roads-mesh.ts';
import { CarPath } from '../src/render3d/car-path.ts';
import { JAM_M, VK } from '../src/trafego/traffic-system.ts';
const until = parseFloat(process.argv[2] ?? '8'), { engine, world: w } = createSimulation(await loadCityFs(), { scale: 6 }), T = w.traffic, g = w.graph;
while (engine.clock.hour < until) engine.step(10);
const C = new CarPath(w, new RoadMesh(w)), at = { i: 0, d: 0 }, H = 0.5; let prev = new Map<string, number[]>(), n = 0; const jump: number[] = [], turn: number[] = [], worst: [number, string][] = [];
for (let k = 0; k < 12; k++) { engine.step(10);
  for (let lead = k ? 0 : H; lead < 10; lead += H) { const cur = new Map<string, number[]>();
    for (const L of [T.active, T.leaving]) for (const id of L) { const bus = T.vKind[id] === VK.BUS, P = T.vPath[id]!, gap = 16, l0 = g.eLanes[T.edgeBefore(id)], l1 = g.eLanes[T.edgeOf(id)];
      for (let j = 0; j < (bus ? 1 : 4); j++) { const o = { x: 0, y: 0, z: 0, dx: 0, dy: 0, slope: 0 }; if (!T.locate(id, lead, at, Math.floor(j / l0) * (T.vWasQ[id] ? JAM_M : gap), Math.floor(j / l1) * (T.vInQ[id] ? JAM_M : gap))) continue;
        C.pose(P, at.i, at.d, id + j, bus, bus ? 2 * T.bay(id, lead) : 0, o); const key = `${id}_${T.vOwner[id]}_${j}`, q = prev.get(key); cur.set(key, [o.x, o.y, o.dx, o.dy, at.i]);
        if (q) { n++; const D = Math.hypot(o.x - q[0], o.y - q[1]); jump.push(D); turn.push(Math.acos(Math.max(-1, Math.min(1, o.dx * q[2] + o.dy * q[3]))) * 57.3); if (D > 25) worst.push([D, `${D.toFixed(0)} m  id ${key} lead ${lead} aresta ${g.name(g.eLink[P[at.i]])} i ${q[4]}→${at.i} len ${g.eLen[P[at.i]].toFixed(0)}`]); } } }
    prev = cur; } }
const pc = (a: number[], p: number) => a.sort((x, y) => x - y)[Math.floor((a.length - 1) * p)].toFixed(1);
console.log(`${n} amostras de ${H} s; deslocamento p50 ${pc(jump, 0.5)} p99 ${pc(jump, 0.99)} p99.9 ${pc(jump, 0.999)} máx ${pc(jump, 1)} m; giro p99 ${pc(turn, 0.99)} p99.9 ${pc(turn, 0.999)} máx ${pc(turn, 1)}°; > 25 m: ${worst.length}`);
console.log(worst.sort((a, b) => b[0] - a[0]).slice(0, 12).map((x) => x[1]).join('\n'));
