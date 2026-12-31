// A previsão acerta quando o jogador junta obras (abre as faixas que cabem e procura o melhor tempo de sinal)? Faz as obras de verdade, simula duas manhãs e compara.
// Uso: npx tsx scripts/validar-obras-juntas.ts [semente] [quantos cruzamentos] [faixas,verde,juntas] [nó,nó…]
import { loadCityFs } from './node-city.ts';
import { createSimulation } from '../src/sim/create.ts';
import { Interventions } from '../src/sim/interventions.ts';
import { effect, mean, probe } from '../src/trafego/previsao.ts';
import { emptyFlow } from '../src/mandato/traffic-log.ts';
import { sidesOf } from '../src/render/state.ts';

const seed = +(process.argv[2] ?? 42), many = +(process.argv[3] ?? 36), kinds = (process.argv[4] ?? 'faixas,verde,juntas').split(','), only = process.argv[5]?.split(',').map(Number), city = await loadCityFs();
const start = () => { const s = createSimulation(city, { scale: 6, seed, scenario: 'livre' }); while (s.engine.clock.hour < 6.75) s.engine.step(10); return { ...s, iv: new Interventions(s.engine, true) }; };
const until = (s: ReturnType<typeof start>, h: number) => { while (s.engine.clock.t < h * 3600) s.engine.step(10); };
const A = start(), g = A.world.graph, N = A.world.traffic.nodes; until(A, 9.05);
const flow = Array.from({ length: 9 }, (_, i) => A.world.mandate.log.days[0].frame(7 * 3600 + i * 900, emptyFlow(g.nE)));
const wait = (s: ReturnType<typeof start>, ns: number[], k: number) => s.world.mandate.peaks.wait(ns, k);
/** cruzamentos com semáforo de duas fases que mais esperam: os que viram chamado */
const seen = new Set<number>(), L: { n: number; ns: number[]; w0: number }[] = [];
for (let n = 0; n < g.nN; n++) { if (seen.has(n) || N.at[n] < 0) continue; const ns = [...N.nodesAt(n)]; ns.forEach((x) => seen.add(x)); if (sidesOf(A.world, ns).length < 2 || N.phases(N.at[n]) !== 2) continue; L.push({ n, ns, w0: wait(A, ns, 0) }); }
L.sort((a, b) => b.w0 - a.w0); const batches: (typeof L)[] = [];
for (const c of L.filter((x) => (only ? only.some((n) => x.ns.includes(n)) : x.w0 >= 7 && x.w0 < 60)).slice(0, many)) { const b = batches.find((B) => B.length < 6 && B.every((o) => Math.hypot(g.nodeX[o.n] - g.nodeX[c.n], g.nodeY[o.n] - g.nodeY[c.n]) > 900)); if (b) b.push(c); else batches.push([c]); }
const base = start(); until(base, 33.05);
console.log('obra semente nó antes semObra2 previsto real1 real2 previstoSemTabela');
for (const kind of kinds) for (const B of batches) {
  const s = start(), T = s.world.traffic, G = s.world.graph;
  const plain = new Map<number, number>(), out = B.map((c) => {
    const p = probe(s.world, sidesOf(s.world, c.ns).flatMap((z) => z.edges), flow), now = () => { const m = mean(p, effect(s.world, p), p.e); return (m.now / m.was) * c.w0; }; // como no painel: a mudança prevista aplicada à espera medida
    if (kind !== 'verde') { let k = 0; for (const l of new Set(T.nodes.entering(c.ns).map((e) => G.eLink[e]))) if (G.data.cls[l] <= 4 && G.eLanes[G.linkFwd[l]] < s.iv.maxLanes(l) && s.iv.setLanes(l, G.eLanes[G.linkFwd[l]] + 1).ok) k++; if (!k) return NaN; }
    if (kind !== 'faixas') { const sg = T.nodes.at[c.n], [lo, hi] = T.nodes.greenRange(sg); let best = now(), at: number | null = null; for (let v = Math.ceil(lo); v <= hi; v += 5) { s.iv.setGreen(c.n, v); const x = now(); if (x < best) { best = x; at = v; } } s.iv.setGreen(c.n, at); if (at === null && kind === 'verde') return NaN; }
    const with1 = now(); delete p.n; plain.set(c.n, now()); return with1;
  });
  until(s, 33.05); B.forEach((c, i) => { if (!Number.isNaN(out[i])) console.log(['R', kind, seed, c.n, c.w0.toFixed(1), wait(base, c.ns, 0).toFixed(1), out[i].toFixed(1), wait(s, c.ns, 1).toFixed(1), wait(s, c.ns, 0).toFixed(1), plain.get(c.n)!.toFixed(1)].join(' ')); });
}
