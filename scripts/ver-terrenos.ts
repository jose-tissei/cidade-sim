// Lista os terrenos que o jogo oferece para os chamados de serviço, com preço e atendimento. Uso: npx tsx scripts/ver-terrenos.ts [cenário] [quantos chamados]
import { loadCityFs, storeFs } from './node-city.ts';
import { createSimulation } from '../src/sim/create.ts';
import { SiteSearch } from '../src/render3d/sites.ts';
import { RULES } from '../src/mandato/mandate-system.ts';

const [scen = 'mandato', many = '12'] = process.argv.slice(2);
const store = storeFs('public/data/predios/'), lots = storeFs('public/data/lotes/'); await store.init(); await lots.init();
const { world: w } = createSimulation(await loadCityFs(), { scale: 6, seed: 42, scenario: scen }), M = w.mandate as any;
const list = [...M.open.filter((c: any) => c.service >= 0)]; for (let i = 0; i < 60 && list.length < +many; i++) { const c = i % 5 === 4 ? M.schoolCall(0) : M.coverCall(0, 1 + (i % 2)); if (c) list.push(c); }
for (const c of list) {
  const cover = c.kind === 'cobertura', S = new SiteSearch(w, c.service, c.x, c.y, 600, store, lots, [], () => false, cover ? { x: c.x, y: c.y, r: RULES.covRadius } : undefined); let ms = 0, worst = 0, n = 0;
  while (!S.done && n++ < 5000) { const t = performance.now(); S.step(); const d = performance.now() - t; ms += d; worst = Math.max(worst, d); if (store.loading + lots.loading) await new Promise((r) => setTimeout(r, 2)); }
  console.log(`\n${c.title} (${ms.toFixed(0)} ms no total, pior ${worst.toFixed(0)} ms)`);
  for (const o of S.offers(cover ? RULES.covGoal : 0)) console.log(`  ${o.tag.padEnd(18)} R$ ${(o.land / 1e6).toFixed(2)} mi  ${o.lots} lotes, ${o.gone} prédios saem  atende ${cover ? (o.served * 100).toFixed(0) + '% da área, ' : ''}+${o.gain} moradores  ${o.street}  a ${Math.hypot(o.x - c.x, o.y - c.y).toFixed(0)} m`);
}
