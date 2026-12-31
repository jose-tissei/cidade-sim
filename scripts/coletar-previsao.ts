// Dados para ajustar previsao.ts: faz obras em muitos cruzamentos com semáforo, simula a manhã e grava, por chegada, o que havia, o que a conta diz e o que aconteceu (uma linha JSON por caso). Interrompido, continua de onde parou.
// Uso: npx tsx scripts/coletar-previsao.ts <semente> <quantos cruzamentos> <arquivo>
import { appendFileSync, existsSync, readFileSync } from 'node:fs';
import { loadCityFs } from './node-city.ts';
import { createSimulation } from '../src/sim/create.ts';
import { Interventions } from '../src/sim/interventions.ts';
import { delays, probe } from '../src/trafego/previsao.ts';
import { emptyFlow } from '../src/mandato/traffic-log.ts';
import { sidesOf } from '../src/render/state.ts';
import BASE from '../src/mandato/base.json';

const seed = +process.argv[2], many = +process.argv[3], out = process.argv[4], city = await loadCityFs();
const start = () => { const s = createSimulation(city, { scale: 6, seed, scenario: 'livre' }); while (s.engine.clock.hour < 6.75) s.engine.step(10); return { ...s, iv: new Interventions(s.engine, true) }; };
type S = ReturnType<typeof start>; const until = (s: S, h: number) => { while (s.engine.clock.t < h * 3600) s.engine.step(10); };
const A = start(), g = A.world.graph, N = A.world.traffic.nodes; until(A, 9.05);
const frames = (s: S) => Array.from({ length: 9 }, (_, i) => s.world.mandate.log.days[0].frame(7 * 3600 + i * 900, emptyFlow(g.nE))), F = frames(A);
const seen = new Set<number>(), must = new Set<number>([10535, 11945, ...(BASE.pool as { node: number }[]).map((p) => p.node)]), L: { n: number; ns: number[]; w0: number; own: boolean }[] = [];
for (let n = 0; n < g.nN; n++) { if (seen.has(n) || N.at[n] < 0) continue; const ns = [...N.nodesAt(n)]; ns.forEach((x) => seen.add(x)); if (sidesOf(A.world, ns).length < 2 || N.phases(N.at[n]) !== 2) continue; L.push({ n, ns, w0: A.world.mandate.peaks.wait(ns), own: ns.some((x) => must.has(x)) }); }
L.sort((a, b) => +b.own - +a.own || b.w0 - a.w0); const batches: (typeof L)[] = [];
for (const c of L.filter((x) => x.own || (x.w0 >= 6 && x.w0 < 60)).slice(0, many)) { const b = batches.find((B) => B.length < 10 && B.every((o) => Math.hypot(g.nodeX[o.n] - g.nodeX[c.n], g.nodeY[o.n] - g.nodeY[c.n]) > 800)); if (b) b.push(c); else batches.push([c]); }
console.log('cruzamentos', batches.flat().length, 'grupos', batches.length);
const done = new Set(existsSync(out) ? readFileSync(out, 'utf8').split(/\n/).filter(Boolean).map((l) => { const r = JSON.parse(l); return `${r.lanes}|${r.dg}|${r.n}`; }) : []);
for (const [lanes, dg] of [[1, 0], [0, 10], [0, -10], [0, 20], [1, 10], [1, -10], [0, -20], [0, 35], [1, 25], [0, -35], [1, -25]]) for (const [bi, B] of batches.entries()) {
  if (B.some((c) => done.has(`${lanes}|${dg}|${c.n}`))) continue;
  const s = start(), T = s.world.traffic, G = s.world.graph;
  const R = B.map((c) => {
    const p = probe(s.world, sidesOf(s.world, c.ns).flatMap((z) => z.edges), F), sg = T.nodes.at[c.n], L0 = p.e.map((e) => G.carLanes(e)), g0 = T.nodes.mainGreen(sg); let k = 0;
    if (lanes) { for (const l of new Set(T.nodes.entering(c.ns).map((e) => G.eLink[e]))) if (G.data.cls[l] <= 4 && G.eLanes[G.linkFwd[l]] < s.iv.maxLanes(l) && s.iv.setLanes(l, G.eLanes[G.linkFwd[l]] + 1).ok) k++; if (!k) return null; }
    if (dg) { const [lo, hi] = T.nodes.greenRange(sg), v = Math.max(Math.ceil(lo), Math.min(Math.floor(hi), Math.round((g0 + dg) / 5) * 5)); s.iv.setGreen(c.n, v); }
    return { seed, n: c.n, own: c.own, lanes, dg, w0: c.w0, p, f: delays(s.world, p.e, p.q), L0, L1: p.e.map((e) => G.carLanes(e)), cls: p.e.map((e) => G.eCls[e]), len: p.e.map((e) => Math.round(G.eLen[e])), ph: p.e.map((e) => (T.nodes.sig[e] >= 0 ? T.nodes.phase[e] : -1)), gr: p.e.map((e) => (T.nodes.sig[e] >= 0 ? T.nodes.green(e) : -1)) };
  });
  until(s, 9.05); const F2 = frames(s), sum = (e: number, f: (x: (typeof F2)[0]) => number) => F2.reduce((a, x) => a + f(x), 0);
  B.forEach((c, i) => { const r = R[i]; if (!r) return; appendFileSync(out, JSON.stringify({ ...r, real: s.world.mandate.peaks.wait(c.ns), q2: r.p.e.map((e) => Math.round(sum(e, (x) => x.inflow[e]) / 9)), w2: r.p.e.map((e) => +(sum(e, (x) => x.inflow[e] * x.wait[e]) / Math.max(1, sum(e, (x) => x.inflow[e]))).toFixed(2)) }) + '\n'); });
  console.log(new Date().toISOString(), 'obra', lanes, dg, 'grupo', bi + 1);
}
