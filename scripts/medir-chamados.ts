// Mede o pico da manhã sem intervenção e descobre em quais cruzamentos uma obra ao alcance do jogador corta a espera em 25% ou mais.
// Gera src/mandato/base.json (referência do jogo). Demora alguns minutos; usa vários núcleos. Uso: npx tsx scripts/medir-chamados.ts
// PAR=n limita os processos. GUARDA=arquivo grava cada rodada e continua dali se for interrompido (apague o arquivo se mudar o mapa ou as regras).
import { fork } from 'node:child_process';
import { appendFileSync, existsSync, readFileSync, writeFileSync } from 'node:fs';
import { cpus } from 'node:os';
import { loadCityFs } from './node-city.ts';
import { createSimulation } from '../src/sim/create.ts';
import { Interventions } from '../src/sim/interventions.ts';

type Fix = 'sinal' | 'verde+' | 'verde-' | 'faixas' | 'sinal e faixas' | 'verde+ e faixas' | 'verde- e faixas';
interface Job { seed: number; days: number; acts: { node: number; fix: Fix }[]; watch: number[] | null }
const SCALE = 6;

async function work(j: Job) {
  const { engine, world: w } = createSimulation(await loadCityFs(), { scale: SCALE, seed: j.seed, scenario: 'livre' });
  const N = w.traffic.nodes, g = w.graph, iv = new Interventions(engine, true), P = w.mandate.peaks;
  while (engine.clock.hour < 6) engine.step(10);
  for (const { node, fix } of j.acts) {
    const ns = [...N.nodesAt(node)];
    if (fix.endsWith('faixas')) for (const l of new Set(N.entering(ns).map((e) => g.eLink[e]))) if (g.data.cls[l] <= 4 && g.eLanes[g.linkFwd[l]] < iv.maxLanes(l)) iv.setLanes(l, g.eLanes[g.linkFwd[l]] + 1);
    if (fix.startsWith('sinal')) iv.setSignal(ns, N.at[node] < 0);
    if (fix.startsWith('verde')) { const s = N.at[node]; if (s >= 0) iv.setGreen(node, N.mainGreen(s) + (fix.startsWith('verde+') ? 15 : -15)); }
  }
  let car = 0, n = 0; engine.bus.on('trip:end', (e) => { const h = engine.clock.hour; if (e.mode === 'car' && h >= 7 && h < 9) { car += e.minutes; n++; } });
  while (engine.clock.day < j.days - 1 || engine.clock.hour < 9.05) engine.step(10);
  const avg = (ns: number[], f: 'wait' | 'lost') => P.days.reduce((a, _, k) => a + P[f](ns, k), 0) / P.days.length;
  if (j.watch) return { peak: car / n, W: j.watch.map((x) => avg(N.nodesAt(x), 'wait')) };
  const seen = new Set<number>(), J: [number, number, number][] = [];
  for (let x = 0; x < g.nN; x++) if (!seen.has(x) && (N.at[x] >= 0 || g.linksAt(x).length > 2)) { const ns = N.nodesAt(x); ns.forEach((m) => seen.add(m)); J.push([x, avg(ns, 'wait'), avg(ns, 'lost')]); }
  return { peak: car / n, J };
}
if (process.send) process.on('message', async (j: Job) => { process.send!(await work(j)); process.exit(0); });
else {
  const file = process.env.GUARDA, saved = new Map<string, any>(); if (file && existsSync(file)) for (const l of readFileSync(file, 'utf8').split('\n')) try { const [k, v] = JSON.parse(l); saved.set(k, v); } catch { /* linha cortada na interrupção */ }
  /** cada rodada é um processo; se cair (falta de memória), repete */
  const run = (jobs: Job[], par = +(process.env.PAR ?? Math.min(7, cpus().length))) => new Promise<any[]>((ok) => {
    const out: any[] = [], todo = jobs.map((_, i) => i).filter((i) => { const v = saved.get(JSON.stringify(jobs[i])); if (v) out[i] = v; return !v; }); let left = todo.length; if (!left) return ok(out);
    const next = () => {
      const k = todo.shift(); if (k === undefined) return;
      const c = fork(process.argv[1], [], { execArgv: process.execArgv }); let done = false; c.on('error', () => {});
      c.on('message', (m) => { done = true; out[k] = m; if (file) appendFileSync(file, `\n${JSON.stringify([JSON.stringify(jobs[k]), m])}`); if (--left % 25 === 0) console.log('faltam', left); if (!left) ok(out); });
      c.on('exit', () => { if (!done) { todo.push(k); setTimeout(next, 5000); } else next(); }); c.send(jobs[k], () => {});
    };
    for (let p = 0; p < par; p++) next();
  });
  const sim0 = createSimulation(await loadCityFs(), { scale: 40, scenario: 'livre' }), iv0 = new Interventions(sim0.engine), w = sim0.world, g = w.graph, N = w.traffic.nodes;
  const seeds = [42, 7], base = await run([42, 7, 11, 23].map((seed) => ({ seed, days: 3, acts: [], watch: null })));
  const by = new Map<number, number[][]>(); for (const b of base) for (const [n, a, l] of b.J) by.set(n, [...(by.get(n) ?? []), [a, l]]);
  const J = [...by].map(([n, L]) => ({ n, wait: L.reduce((a, x) => a + x[0], 0) / L.length, lost: L.reduce((a, x) => a + x[1], 0) / L.length, var: Math.max(...L.map((x) => x[0])) / Math.max(0.1, Math.min(...L.map((x) => x[0]))) })).sort((a, b) => b.lost - a.lost);
  const cand = J.filter((j) => j.wait >= 8 && j.var < 1.35 && !N.label(N.nodesAt(j.n)).includes('sem nome')).slice(0, 110);
  console.log('pico (min) por semente', base.map((b) => b.peak.toFixed(2)).join(' '), '| cruzamentos', J.length, '| candidatos', cand.length);
  // grupos com cruzamentos a 1,5 km ou mais uns dos outros, para uma obra não influenciar a outra
  const groups: number[][] = []; for (const { n } of cand) { const G = groups.find((G) => G.every((m) => Math.hypot(g.nodeX[m] - g.nodeX[n], g.nodeY[m] - g.nodeY[n]) >= 1500)); if (G) G.push(n); else groups.push([n]); }
  const fixes: Fix[] = ['sinal', 'verde+', 'verde-', 'faixas', 'sinal e faixas', 'verde+ e faixas', 'verde- e faixas'], jobs: (Job & { fix: Fix | null })[] = [];
  // só o que o jogador pode fazer: mudar o verde exige semáforo, e entre duas avenidas ele não sai
  const can = (n: number, f: Fix) => f.startsWith('verde') ? N.at[n] >= 0 : !f.startsWith('sinal') || !iv0.needsSignal(N.nodesAt(n));
  for (const seed of seeds) { jobs.push({ seed, days: 1, acts: [], watch: cand.map((c) => c.n), fix: null }); for (const fix of fixes) for (const A of groups) { const G = A.filter((n) => can(n, fix)); if (G.length) jobs.push({ seed, days: 1, acts: G.map((node) => ({ node, fix })), watch: G, fix }); } }
  console.log('grupos', groups.length, 'rodadas', jobs.length); const R = await run(jobs);
  const ref = seeds.map((s) => { const k = jobs.findIndex((j) => j.seed === s && !j.fix); return new Map(cand.map((c, i) => [c.n, R[k].W[i] as number])); });
  const best = new Map<number, { fix: Fix; r: number }>();
  for (const c of cand) for (const fix of fixes) { if (!can(c.n, fix)) continue; const r = Math.max(...seeds.map((s, si) => { const k = jobs.findIndex((j) => j.seed === s && j.fix === fix && j.watch!.includes(c.n)); return R[k].W[jobs[k].watch!.indexOf(c.n)] / ref[si].get(c.n)!; })); if (r <= 0.75 && r < (best.get(c.n)?.r ?? 1)) best.set(c.n, { fix, r }); }
  const pool = cand.filter((c) => best.has(c.n)).map((c) => ({ node: c.n, wait: +c.wait.toFixed(1), fix: best.get(c.n)!.fix }));
  writeFileSync('src/mandato/base.json', JSON.stringify({ scale: SCALE, peak: +(base.reduce((a, b) => a + b.peak, 0) / base.length).toFixed(3), waits: J.filter((j) => j.lost > 0.5 && j.wait >= 1).slice(0, 2500).map((j) => [j.n, +j.wait.toFixed(1)]), pool }));
  console.log('solúveis', pool.length); for (const p of pool) console.log(`${N.label(N.nodesAt(p.node))} | ${N.at[p.node] >= 0 ? 'com' : 'sem'} semáforo | ${p.wait} s | ${p.fix} ×${best.get(p.node)!.r.toFixed(2)}`);
}
