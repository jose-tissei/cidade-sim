// Baixa extrato OSM de Maringá via Overpass (uma vez; resultado em data/raw/osm). Reprodutível: rode `npm run data:osm`.
import { mkdirSync, writeFileSync, existsSync } from 'node:fs';
import { CITY, OVERPASS, RAW, UA } from './config.ts';

const [w, s, e, n] = CITY.bbox;
const dir = `${RAW}/osm`;
mkdirSync(dir, { recursive: true });

async function overpass(name: string, query: string) {
  const file = `${dir}/${name}.json`;
  if (existsSync(file)) { console.log('já existe', name); return; }
  for (let attempt = 0; attempt < 6; attempt++) {
    const url = OVERPASS[attempt % OVERPASS.length];
    try {
      console.log(`[${name}] tentativa ${attempt + 1} em ${new URL(url).host}`);
      const res = await fetch(url, {
        method: 'POST',
        headers: { 'User-Agent': UA, 'Content-Type': 'application/x-www-form-urlencoded' },
        body: 'data=' + encodeURIComponent(query),
        signal: AbortSignal.timeout(240_000),
      });
      if (!res.ok) throw new Error('HTTP ' + res.status);
      const text = await res.text();
      const j = JSON.parse(text);
      if (j.remark && /error|timeout/i.test(j.remark)) throw new Error(j.remark);
      writeFileSync(file, text);
      console.log(`[${name}] ${j.elements.length} elementos, ${(text.length / 1e6).toFixed(1)} MB`);
      return;
    } catch (err) {
      console.warn(`[${name}] falhou:`, (err as Error).message);
      await new Promise((r) => setTimeout(r, 4000));
    }
  }
  throw new Error('Overpass indisponível para ' + name);
}

const H = '[out:json][timeout:200]';
const bb = (a: number, b: number, c: number, d: number) => `(${b},${a},${d},${c})`; // s,w,n,e

await overpass('roads', `${H};way["highway"~"^(motorway|trunk|primary|secondary|tertiary|unclassified|residential|living_street|motorway_link|trunk_link|primary_link|secondary_link|tertiary_link)$"]${bb(w, s, e, n)};out geom tags;`);
await overpass('signals', `${H};node["highway"="traffic_signals"]${bb(w, s, e, n)};out body;`);
await overpass('landuse', `${H};(way["landuse"]${bb(w, s, e, n)};way["leisure"~"park|pitch|stadium"]${bb(w, s, e, n)};way["natural"~"water|wood"]${bb(w, s, e, n)};);out geom tags;`);
// matas e parques mapeados como multipolígono (ex.: Bosque dos Pioneiros), fora da consulta de ways
await overpass('landuse_rel', `${H};(relation["type"="multipolygon"]["landuse"~"forest|grass|recreation_ground|reservoir|cemetery"]${bb(w, s, e, n)};relation["type"="multipolygon"]["leisure"~"park|nature_reserve"]${bb(w, s, e, n)};relation["type"="multipolygon"]["natural"~"water|wood"]${bb(w, s, e, n)};relation["type"="boundary"]["leisure"="nature_reserve"]${bb(w, s, e, n)};way["leisure"="nature_reserve"]${bb(w, s, e, n)};);out geom;`);
await overpass('pois', `${H};(nwr["amenity"~"^(school|kindergarten|college|university|hospital|clinic|doctors|police|fire_station|bus_station|marketplace|townhall|library|place_of_worship|restaurant|bank|pharmacy|fuel|cinema|theatre)$"]${bb(w, s, e, n)};nwr["shop"]${bb(w, s, e, n)};nwr["office"]${bb(w, s, e, n)};nwr["healthcare"]${bb(w, s, e, n)};);out center tags;`);
await overpass('bus', `${H};(relation["route"="bus"]${bb(w, s, e, n)};node["highway"="bus_stop"]${bb(w, s, e, n)};);out geom;`);
// prédios em grade 3x3 para não estourar timeout/memória
const G = 3;
for (let i = 0; i < G; i++) for (let j = 0; j < G; j++) {
  const x0 = w + ((e - w) * i) / G, x1 = w + ((e - w) * (i + 1)) / G;
  const y0 = s + ((n - s) * j) / G, y1 = s + ((n - s) * (j + 1)) / G;
  await overpass(`buildings_${i}_${j}`, `${H};way["building"]${bb(x0, y0, x1, y1)};out geom tags;`);
}
console.log('OSM ok');
