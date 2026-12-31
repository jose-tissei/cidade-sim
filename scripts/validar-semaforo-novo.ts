// A previsão para um semáforo NOVO acerta? Instala semáforos de verdade em cruzamentos sem semáforo, simula duas manhãs e compara com a conta de previsao.ts.
// Uso: npx tsx scripts/validar-semaforo-novo.ts [semente] [quantos cruzamentos]
import { loadCityFs } from './node-city.ts';
import { createSimulation } from '../src/sim/create.ts';
import { Interventions } from '../src/sim/interventions.ts';
import { delays, effect, mean, probe } from '../src/trafego/previsao.ts';
import { emptyFlow } from '../src/mandato/traffic-log.ts';
import { sidesOf } from '../src/render/state.ts';

const seed = +(process.argv[2] ?? 42), many = +(process.argv[3] ?? 60), city = await loadCityFs();
const start = () => { const s = createSimulation(city, { scale: 6, seed, scenario: 'livre' }); while (s.engine.clock.hour < 6.75) s.engine.step(10); return { ...s, iv: new Interventions(s.engine, true) }; };
const until = (s: ReturnType<typeof start>, h: number) => { while (s.engine.clock.t < h * 3600) s.engine.step(10); };
const A = start(), g = A.world.graph, N = A.world.traffic.nodes; until(A, 9.05);
const flow = Array.from({ length: 9 }, (_, i) => A.world.mandate.log.days[0].frame(7 * 3600 + i * 900, emptyFlow(g.nE)));
const wait = (s: ReturnType<typeof start>, ns: number[], k = 0) => s.world.mandate.peaks.wait(ns, k);
// cruzamentos sem semáforo, com duas vias e movimento de verdade, dos que mais esperam para os que menos esperam
const seen = new Set<number>(), L: { n: number; ns: number[]; w0: number }[] = [];
for (let n = 0; n < g.nN; n++) { if (seen.has(n) || N.at[n] >= 0) continue; const ns = [...N.nodesAt(n)]; ns.forEach((x) => seen.add(x)); const S = sidesOf(A.world, ns); if (S.length < 2) continue; const q = (E: number[]) => E.reduce((a, e) => a + flow[2].inflow[e], 0); if (q(S[0].edges) < 300 || q(S[1].edges) < 60) continue; L.push({ n, ns, w0: wait(A, ns) }); }
L.sort((a, b) => b.w0 - a.w0); const pick = L.slice(0, many), batches: (typeof L)[] = [];
for (const c of pick) { const b = batches.find((B) => B.length < 6 && B.every((o) => Math.hypot(g.nodeX[o.n] - g.nodeX[c.n], g.nodeY[o.n] - g.nodeY[c.n]) > 900)); if (b) b.push(c); else batches.push([c]); }
const base = start(); until(base, 33.05);
console.log('semente nó antes real1 real2 painel conta semSinal2');
for (const B of batches) {
  const s = start(), P = B.map((c) => { const p = probe(s.world, sidesOf(s.world, c.ns).flatMap((z) => z.edges), flow), r = s.iv.setSignal([...c.ns], true); return { p, ok: r.ok }; });
  const out = B.map((c, i) => { const { p } = P[i], f = delays(s.world, p.e, p.q); return { painel: mean(p, effect(s.world, p), p.e).now, conta: mean(p, p.e.map((_, k) => ({ was: 0, now: f[k] })), p.e).now, ok: P[i].ok }; });
  until(s, 33.05); B.forEach((c, i) => { if (out[i].ok) console.log(['R', seed, c.n, c.w0.toFixed(1), wait(s, c.ns, 1).toFixed(1), wait(s, c.ns, 0).toFixed(1), out[i].painel.toFixed(1), out[i].conta.toFixed(1), wait(base, c.ns, 0).toFixed(1)].join(' ')); });
}
