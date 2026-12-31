// A previsão do painel ("Melhorou", "Piorou") acerta? Compara com as obras simuladas de verdade por medir-chamados.ts (rode com GUARDA=arquivo).
// Uso: npx tsx scripts/validar-previsao.ts <arquivo da GUARDA> [-v]
import { readFileSync } from 'node:fs';
import { loadCityFs } from './node-city.ts';
import { createSimulation } from '../src/sim/create.ts';
import { Interventions } from '../src/sim/interventions.ts';
import { effect, mean, probe, verdict } from '../src/trafego/previsao.ts';
import { emptyFlow } from '../src/mandato/traffic-log.ts';
import { sidesOf } from '../src/render/state.ts';

interface Job { seed: number; days: number; acts: { node: number; fix: string }[]; watch: number[] | null }
const rows = readFileSync(process.argv[2], 'utf8').split('\n').filter(Boolean).flatMap((l) => { try { const [k, v] = JSON.parse(l); return [[JSON.parse(k), v] as [Job, { W: number[] }]]; } catch { return []; } }).filter(([j]) => j.watch), city = await loadCityFs();
const by: Record<string, number[]> = {}, all: { f: string; real: number; pred: number }[] = [];
for (const seed of new Set(rows.map(([j]) => j.seed))) {
  const { engine, world: w } = createSimulation(city, { scale: 6, seed, scenario: 'livre' }), iv = new Interventions(engine, true), g = w.graph, N = w.traffic.nodes; while (engine.clock.hour < 6) engine.step(10);
  const R = rows.filter(([j]) => j.seed === seed), [j0, v0] = R.find(([j]) => !j.acts.length)!, ref = new Map(j0.watch!.map((n, i) => [n, v0.W[i]])), G6 = new Map(j0.watch!.map((n) => [n, N.at[n] >= 0 ? N.mainGreen(N.at[n]) : 0])); while (engine.clock.hour < 9.05) engine.step(10);
  const F = Array.from({ length: 9 }, (_, i) => w.mandate.log.days[0].frame(7 * 3600 + i * 900, emptyFlow(g.nE)));
  for (const [j, v] of R) for (const [i, { node: n, fix }] of j.acts.entries()) {
    const ns = [...N.nodesAt(n)], p = probe(w, sidesOf(w, ns).flatMap((z) => z.edges), F), o = iv.remember(ns, []);
    if (fix.endsWith('faixas')) { const L = [...new Set(N.entering(ns).map((e) => g.eLink[e]))].filter((l) => g.data.cls[l] <= 4 && g.eLanes[g.linkFwd[l]] < iv.maxLanes(l)); iv.remember(ns, L); for (const l of L) iv.setLanes(l, g.eLanes[g.linkFwd[l]] + 1); }
    if (fix.startsWith('sinal')) iv.setSignal(ns, N.at[n] < 0); if (fix.startsWith('verde')) iv.setGreen(n, G6.get(n)! + (fix.startsWith('verde+') ? 15 : -15));
    const m = mean(p, effect(w, p), p.e); iv.revert(o); const was = ref.get(n)!, a = verdict({ was, now: v.W[i] }), b = verdict({ was, now: (m.now / Math.max(0.1, m.was)) * was }), real = v.W[i] / was, pred = m.now / Math.max(0.1, m.was); all.push({ f: fix, real, pred });
    const c = (by[fix] ??= [0, 0, 0, 0, 0, 0]); c[0]++; if (b && Math.abs(real - 1) >= 0.15) { c[1]++; if (a === b) c[2]++; } if (a * b < 0) c[3]++; if (!b && Math.abs(real - 1) >= 0.15) c[4]++; if (b && !a) c[5]++;
    if (process.argv[3] === '-v' && a * b < 0) console.log(`X ${fix.padEnd(15)} ${N.label(ns).slice(0, 50).padEnd(50)} ${was.toFixed(1)} previsto ${(pred * was).toFixed(1)} real ${v.W[i].toFixed(1)}`);
  }
}
console.log('obra | casos | mudou 15%+ e previu mudança | acertou o sentido | sentido contrário (qualquer tamanho) | mudou 15%+ e disse "quase igual" | não mudou e disse que mudou');
const T = [0, 0, 0, 0, 0, 0]; for (const f in by) { by[f].forEach((x, i) => { T[i] += x; }); console.log(f.padEnd(16), by[f].join(' ')); } for (const f of Object.keys(by)) { const L = all.filter((x) => x.f === f), E = L.map((x) => x.pred / x.real).sort((a, b) => a - b); console.log(`${f}: previsto ÷ real, 10% / mediana / 90%:`, [0.1, 0.5, 0.9].map((q) => E[Math.floor(q * E.length)]?.toFixed(2)).join(' / ')); }
console.log('total'.padEnd(16), T.join(' '), `→ ${((100 * T[2]) / T[1]).toFixed(0)}% do sentido`);
for (const [a, b] of [[0.06, 0.1], [0.1, 0.15], [0.15, 0.25], [0.25, 0.5], [0.5, 99]]) { const L = all.filter((x) => Math.abs(x.pred - 1) >= a && Math.abs(x.pred - 1) < b); console.log(`previu mudança de ${a * 100}% a ${b * 100}%:`, L.length, 'casos, sentido certo em', ((100 * L.filter((x) => (x.pred - 1) * (x.real - 1) > 0).length) / L.length).toFixed(0) + '%'); }
