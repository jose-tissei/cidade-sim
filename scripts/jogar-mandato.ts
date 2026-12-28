// Joga mandatos inteiros sem interface, para calibrar o jogo. Estratégias: nada | tudo (atende cada chamado como um jogador atento) | cauto (igual, mas só constrói se sobrar R$ 1,5 mi).
// Uso: npx tsx scripts/jogar-mandato.ts [cenário] [estratégia] [semente]
import { loadCityFs, storeFs } from './node-city.ts';
import { createSimulation } from '../src/sim/create.ts';
import { Interventions } from '../src/sim/interventions.ts';
import { FISCAL } from '../src/economia/params.ts';
import { RULES } from '../src/mandato/mandate-system.ts';
import { SiteSearch } from '../src/render3d/sites.ts';
import BASE from '../src/mandato/base.json';

const [scen = 'mandato', how = 'tudo', seed = '42'] = process.argv.slice(2);
const { engine, world: w } = createSimulation(await loadCityFs(), { scale: 6, seed: +seed, scenario: scen });
const M = w.mandate, N = w.traffic.nodes, g = w.graph, iv = new Interventions(engine); iv.blocked = M.rules.blocked ?? {};
const fixes = new Map<number, string>((BASE as any).pool.map((p: any) => [p.node, p.fix]));
const say = (...a: unknown[]) => console.log(`[${scen}/${how}/${seed}] dia ${engine.clock.day + 1}`, ...a);
const seen = new Set<number>(), tried = new Map<number, number>();
const store = storeFs('public/data/predios/'), plots = storeFs('public/data/lotes/'); await store.init(); await plots.init();
/** o terreno que um jogador atento compra: o mais barato que cumpre o pedido */
async function site(c: { kind: string; service: number; x: number; y: number; goal: number }) {
  const cover = c.kind === 'cobertura', S = new SiteSearch(w, c.service, c.x, c.y, 600, store, plots, [...w.services.sites.values()], () => false, cover ? { x: c.x, y: c.y, r: RULES.covRadius } : undefined);
  for (let n = 0; !S.done && n < 5000; n++) { S.step(); if (store.loading + plots.loading) await new Promise((r) => setTimeout(r, 1)); }
  return S.offers(cover ? RULES.covGoal : 0).filter((o) => !cover || o.served >= c.goal).sort((a, b) => a.land - b.land)[0];
}
async function play() {
  if (how === 'nada') return;
  if (scen === 'onibus' && !seen.has(-1e9)) { seen.add(-1e9); for (const l of w.transit.lines) if (l.boardings >= 0 && !l.custom) iv.setHeadway(l.id, how === 'frota' ? 6 : 9); }
  for (const c of M.open) {
    if (seen.has(c.id)) continue;
    // lições: exatamente o que o jogo manda fazer
    if (c.lesson === 'onibus') { seen.add(c.id); const h = RULES.headway; iv.setHeadway(c.line!, h); say('ônibus', c.title, `a cada ${h} min, meta ${c.goal}, base ${c.base}`); continue; }
    if (c.lesson === 'instalar') { seen.add(c.id); say('lição instalar', iv.setSignal([...c.nodes], true)); continue; }
    if (c.lesson === 'verde') { seen.add(c.id); const s = N.at[c.nodes[0]], G = N.mainGreen(s); iv.setGreen(c.nodes[0], RULES.green); say('lição verde', G, N.greenRange(s)); continue; }
    if (c.lesson === 'faixas') { seen.add(c.id); say('lição faixas', iv.setLanes(c.link!, g.eLanes[g.linkFwd[c.link!]] + 1)); continue; }
    if (c.kind !== 'transito') {
      const type = c.service; if (tried.get(c.id) === engine.clock.day) continue; tried.set(c.id, engine.clock.day); const o = await site(c); if (how === 'cauto' && w.econ.budget.balance < FISCAL.facilityBuild[type] + (o?.land ?? 1e6) + 1.5e6) continue; const r = iv.build(type, c.x, c.y, o); if (r.ok) seen.add(c.id); if (r.ok || !seen.has(-c.id)) say(c.kind, c.title, r.ok ? `gastou ${r.cost / 1e6}` : r.why, 'agora', c.now.toFixed(2)); seen.add(-c.id); continue;
    }
    const node = [...fixes.keys()].find((n) => c.nodes.includes(n))!, fix = fixes.get(node)!; seen.add(c.id); let cost = 0; const why: string[] = [];
    const add = (r: any) => { if (r.ok) cost += r.cost; else why.push(r.why); };
    if (fix.endsWith('faixas')) for (const l of new Set(N.entering(c.nodes).map((e) => g.eLink[e]))) if (g.data.cls[l] <= 4 && g.eLanes[g.linkFwd[l]] < iv.maxLanes(l)) add(iv.setLanes(l, g.eLanes[g.linkFwd[l]] + 1));
    if (fix.startsWith('sinal')) add(iv.setSignal([...c.nodes], N.at[node] < 0));
    if (fix.startsWith('verde')) add(iv.setGreen(node, N.mainGreen(N.at[node]) + (fix.startsWith('verde+') ? 15 : -15)));
    say('trânsito', c.title, fix, `gastou ${(cost / 1e6).toFixed(2)}`, ...why);
  }
}
engine.bus.on('mandate:call', (e) => { const c = M.s.calls.find((c) => c.id === e.id)!; say(e.status, c.title, c.seen.length && c.kind !== 'cobertura' ? `${c.base.toFixed(1)} → ${c.seen.map((x) => x.toFixed(1)).join(', ')} (meta ${c.goal.toFixed(1)})` : ''); });
engine.bus.on('mandate:week', () => { const k = M.s.weeks.at(-1)!; say(`semana ${k.n}: trânsito ${k.traffic} serviços ${k.services} caixa ${k.cash} | pico ${k.peak.toFixed(2)} (início ${M.s.peak0.toFixed(2)}) | aprovação ${M.s.approval} | caixa ${(w.econ.budget.balance / 1e6).toFixed(1)} | ônibus ${(M.s.busShare * 100).toFixed(1)}% (${(M.s.bus0 * 100).toFixed(1)}%)`); });
const days = (M.rules.days || 14) + 0.02;
while (engine.clock.t < days * 86400 && !M.s.outcome) { if (engine.clock.hour >= 6.75) await play(); if (how !== 'nada') M.vote(); engine.step(10); }
say('FIM', M.s.outcome, 'aprovação', M.s.approval, 'caixa', (w.econ.budget.balance / 1e6).toFixed(1), 'resolvidos', M.s.calls.filter((c) => c.status === 'resolvido').length, 'de', M.s.calls.length, 'obras que pioraram vizinho', M.s.works.filter((k) => k.worst).length, 'de', M.s.works.length);
