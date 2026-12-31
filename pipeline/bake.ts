// Gera os arquivos "assados" consumidos pelo front (public/data/*.json) a partir de data/raw (OSM + IBGE).
import { readFileSync, readdirSync, writeFileSync, mkdirSync } from 'node:fs';
import * as shapefile from 'shapefile';
import { CITY, RAW, OUT } from './config.ts';
import { makeProjection } from '../src/geo/projection.ts';
import { buildRoadGraph, type OsmWay } from '../src/geo/graph-builder.ts';
import { simplifyLine, polygonArea, pointInPolygon, PointGrid } from '../src/geo/geom.ts';
import type { BusData, CityMeta, FacilitiesData, FootprintsData, LanduseData, LotsData, SectorsData } from '../src/geo/types.ts';
import { writeQualityReport } from './quality.ts';

mkdirSync(OUT, { recursive: true });
const [W, S, E, N] = CITY.bbox;
const proj = makeProjection({ lon: (W + E) / 2, lat: (S + N) / 2 });
const readJson = (f: string) => JSON.parse(readFileSync(f, 'utf-8'));
const r1 = (v: number) => Math.round(v * 10) / 10;
const flat = (g: { lat: number; lon: number }[]) => { const o: number[] = []; for (const p of g) { const [x, y] = proj.toXY(p.lon, p.lat); o.push(x, y); } return o; };
const [minX, minY] = proj.toXY(W, S), [maxX, maxY] = proj.toXY(E, N);

// ---------------- 1. IBGE: setores censitários ----------------
console.log('setores…');
const sectors: SectorsData = { id: [], name: [], pop: [], dom: [], domOcc: [], areaKm2: [], urban: [], cx: [], cy: [], ringOff: [0], ring: [] };
const sectorIdx = new Map<string, number>();
{
  const src = await shapefile.open(`${RAW}/ibge_shp/PR_setores_CD2022.shp`, `${RAW}/ibge_shp/PR_setores_CD2022.dbf`, { encoding: 'utf-8' });
  for (;;) {
    const r = await src.read();
    if (r.done) break;
    const p = r.value.properties as Record<string, any>;
    if (p.CD_MUN !== CITY.ibge || !r.value.geometry) continue;
    const g = r.value.geometry as any;
    const polys: number[][][][] = g.type === 'Polygon' ? [g.coordinates] : g.coordinates;
    // maior polígono (anel externo) representa o setor; demais partes são raras
    let best: number[][] = polys[0][0], bestA = 0;
    for (const poly of polys) {
      const ring = poly[0], xs = ring.map((c) => c[0]), ys = ring.map((c) => c[1]);
      const a = polygonArea(xs, ys);
      if (a > bestA) { bestA = a; best = ring; }
    }
    const pts: number[] = [];
    for (const [lo, la] of best) { const [x, y] = proj.toXY(lo, la); pts.push(x, y); }
    const simp = simplifyLine(pts, 4);
    let cx = 0, cy = 0;
    for (let i = 0; i < simp.length; i += 2) { cx += simp[i]; cy += simp[i + 1]; }
    cx /= simp.length / 2; cy /= simp.length / 2;
    sectorIdx.set(p.CD_SETOR, sectors.id.length);
    sectors.id.push(p.CD_SETOR);
    sectors.name.push(p.NM_BAIRRO || p.NM_SUBDIST || p.NM_DIST || '');
    sectors.pop.push(p.v0001 ?? 0);
    sectors.dom.push(p.v0002 ?? 0);
    sectors.domOcc.push(p.v0007 ?? 0);
    sectors.areaKm2.push(Math.round(p.AREA_KM2 * 1000) / 1000);
    sectors.urban.push(p.SITUACAO === 'Urbana' ? 1 : 0);
    sectors.cx.push(r1(cx)); sectors.cy.push(r1(cy));
    for (const v of simp) sectors.ring.push(r1(v));
    sectors.ringOff.push(sectors.ring.length / 2);
  }
}
const sumPop = sectors.pop.reduce((a, b) => a + b, 0);
console.log(`  ${sectors.id.length} setores, pop ${sumPop}`);

// validação cruzada com o CSV "básico"
let csvPop = 0;
{
  const txt = readFileSync(`${RAW}/ibge_csv/Agregados_por_setores_basico_BR.csv`, 'latin1').split(/\r?\n/);
  const head = txt[0].replace(/"/g, '').split(';');
  const iMun = head.indexOf('CD_MUN'), iV1 = head.indexOf('v0001');
  for (const line of txt.slice(1)) {
    const c = line.replace(/"/g, '').split(';');
    if (c[iMun] === CITY.ibge) csvPop += parseInt(c[iV1]) || 0;
  }
}

// ---------------- 2. OSM: vias ----------------
console.log('vias…');
const roadsRaw = readJson(`${RAW}/osm/roads.json`).elements as OsmWay[];
const signals = (readJson(`${RAW}/osm/signals.json`).elements as any[]).map((n) => [n.lon, n.lat] as [number, number]);
const { roads, quality: roadQ } = buildRoadGraph(roadsRaw, proj, signals);
console.log(`  ${roads.nodeX.length} nós, ${roads.a.length} links, ${roadQ.lengthKm.toFixed(0)} km, semáforos ${roads.nodeSignal.reduce((a, b) => a + b, 0)}`);

// ---------------- 3. CNEFE: lotes ----------------
console.log('cnefe…');
const lots: LotsData = { x: [], y: [], kind: [], n: [], sector: [], geoq: [], nameIdx: [], names: [] };
const cnefeStats = { total: 0, byEspecie: {} as Record<string, number>, outsideBBox: 0, noSector: 0, vacantNames: 0, geoq: {} as Record<string, number>, dwellings: 0 };
const dwellPerSector = new Float64Array(sectors.id.length);
{
  const lines = readFileSync(`${RAW}/cnefe/4115200_MARINGA.csv`, 'latin1').split(/\r?\n/);
  const H = lines[0].split(';');
  const col = (n: string) => H.indexOf(n);
  const cSet = col('COD_SETOR'), cLat = col('LATITUDE'), cLon = col('LONGITUDE'), cEsp = col('COD_ESPECIE'), cNm = col('DSC_ESTABELECIMENTO'), cQ = col('NV_GEO_COORD'), cTipo = col('COD_TIPO_ESPECI');
  const IND = /METALURG|MARCENAR|OFICINA|INDUSTR|FABRIC|SERRALHER|USINA|FRIGORIF|GRAFICA|CONFEC|MARMORAR|TORNEAR|VIDRA|BARRACAO|TRANSPORT|COOPERATIVA|MECANIC|FUNILARIA|ESTAMPARIA|MOVEIS|PRE MOLD|CONCRETO|MADEIREIRA/;
  const VAC = /^(VAGO|VAZIO|SEM NOME|SEM IDENTIFICACAO|LOJA VAGA|SALA VAGA|ESTACIONAMENTO|ALUGA|FECHADO|DESOCUPADO|TERRENO)/;
  const groups = new Map<string, { x: number; y: number; kind: number; n: number; sector: number; q: number; name: string; apt: boolean }>();
  for (let i = 1; i < lines.length; i++) {
    if (!lines[i]) continue;
    const c = lines[i].split(';');
    cnefeStats.total++;
    const esp = c[cEsp];
    cnefeStats.byEspecie[esp] = (cnefeStats.byEspecie[esp] ?? 0) + 1;
    cnefeStats.geoq[c[cQ]] = (cnefeStats.geoq[c[cQ]] ?? 0) + 1;
    const lat = parseFloat(c[cLat]), lon = parseFloat(c[cLon]);
    if (!(lat >= S && lat <= N && lon >= W && lon <= E)) { cnefeStats.outsideBBox++; continue; }
    const sec = sectorIdx.get(c[cSet].replace(/[A-Za-z]$/, ''));
    if (sec === undefined) { cnefeStats.noSector++; continue; }
    const name = (c[cNm] || '').trim();
    let kind: number;
    switch (esp) {
      case '1': case '2': kind = 0; break;
      case '4': kind = 4; break;
      case '5': kind = 5; break;
      case '6': if (VAC.test(name)) { cnefeStats.vacantNames++; continue; } kind = IND.test(name) ? 3 : 2; break;
      case '7': kind = 7; break;
      case '8': kind = 6; break;
      default: continue; // 3 = agropecuário (fora do recorte urbano)
    }
    const k = `${lat.toFixed(5)},${lon.toFixed(5)},${kind === 0 ? 'r' : kind}`;
    let g = groups.get(k);
    if (!g) { const [x, y] = proj.toXY(lon, lat); g = { x, y, kind, n: 0, sector: sec, q: parseInt(c[cQ]) || 9, name, apt: false }; groups.set(k, g); }
    g.n++;
    if (kind === 0) { cnefeStats.dwellings++; dwellPerSector[sec]++; if (c[cTipo] === '103' || esp === '2') g.apt = true; }
    if (!g.name && name) g.name = name;
  }
  const nameMap = new Map<string, number>();
  for (const g of groups.values()) {
    lots.x.push(r1(g.x)); lots.y.push(r1(g.y));
    lots.kind.push(g.kind === 0 && (g.apt || g.n >= 4) ? 1 : g.kind);
    lots.n.push(g.n); lots.sector.push(g.sector); lots.geoq.push(g.q);
    let ni = -1;
    if (g.name && [2, 3, 4, 5, 6].includes(g.kind)) { ni = nameMap.get(g.name) ?? -1; if (ni < 0) { ni = lots.names.length; lots.names.push(g.name); nameMap.set(g.name, ni); } }
    lots.nameIdx.push(ni);
  }
  console.log(`  ${cnefeStats.total} endereços → ${lots.x.length} lotes (${cnefeStats.dwellings} domicílios)`);
}

// ---------------- 4. OSM: footprints ----------------
console.log('prédios…');
const fp: FootprintsData = { off: [0], ring: [], levels: [], height: [], kind: [] };
const fpTags: Record<string, string>[] = [];
const KIND_OF: Record<string, number> = { house: 1, residential: 1, detached: 1, semidetached_house: 1, terrace: 1, apartments: 2, dormitory: 2, commercial: 3, retail: 3, office: 3, supermarket: 3, industrial: 4, warehouse: 4, factory: 4, school: 5, hospital: 5, university: 5, church: 5, public: 5, civic: 5, kindergarten: 5, college: 5 };
{
  const files = readdirSync(`${RAW}/osm`).filter((f) => f.startsWith('buildings_'));
  const seen = new Set<number>();
  for (const f of files) for (const w of readJson(`${RAW}/osm/${f}`).elements as OsmWay[]) {
    if (seen.has(w.id) || !w.geometry || w.geometry.length < 4) continue;
    seen.add(w.id);
    const ring = simplifyLine(flat(w.geometry), 0.6);
    if (ring.length < 8) continue;
    const t = w.tags ?? {};
    fpTags.push(t);
    for (const v of ring) fp.ring.push(r1(v));
    fp.off.push(fp.ring.length / 2);
    fp.levels.push(parseFloat(t['building:levels'] ?? '') || 0);
    fp.height.push(parseFloat(t.height ?? '') || 0);
    fp.kind.push(KIND_OF[t.building] ?? 0);
  }
  console.log(`  ${fp.levels.length} footprints`);
}

// ---------------- 5. landuse ----------------
const landuse: LanduseData = { kind: [], off: [0], ring: [] };
/** junta os trechos "outer" de uma relação em anéis fechados (ilhas internas são ignoradas) */
function outerRings(rel: any): { lat: number; lon: number }[][] {
  const segs = (rel.members as any[]).filter((m) => m.type === 'way' && m.role !== 'inner' && m.geometry?.length > 1).map((m) => m.geometry.slice()), out: any[][] = [];
  const same = (a: any, b: any) => a.lat === b.lat && a.lon === b.lon;
  while (segs.length) {
    const r = segs.pop()!;
    for (let grew = true; grew && !same(r[0], r[r.length - 1]); ) {
      grew = false;
      for (let i = 0; i < segs.length; i++) { const g = segs[i], end = r[r.length - 1]; if (same(g[0], end)) r.push(...g.slice(1)); else if (same(g[g.length - 1], end)) r.push(...g.reverse().slice(1)); else continue; segs.splice(i, 1); grew = true; break; }
    }
    if (same(r[0], r[r.length - 1])) out.push(r);
  }
  return out;
}
const luRel = (readJson(`${RAW}/osm/landuse_rel.json`).elements as any[]).flatMap((r) => (r.type === 'way' ? [r] : outerRings(r).map((geometry) => ({ id: r.id, tags: r.tags, geometry }))));
for (const w of [...readJson(`${RAW}/osm/landuse.json`).elements, ...luRel] as OsmWay[]) {
  if (!w.geometry || w.geometry.length < 4 || !w.tags) continue;
  const t = w.tags;
  const kind = t.landuse ?? (t.leisure ? 'leisure_' + t.leisure : t.natural ? 'natural_' + t.natural : null);
  if (!kind) continue;
  const ring = simplifyLine(flat(w.geometry), 3);
  if (ring.length < 8) continue;
  landuse.kind.push(kind);
  for (const v of ring) landuse.ring.push(r1(v));
  landuse.off.push(landuse.ring.length / 2);
}

// ---------------- 6. facilities (OSM POIs) ----------------
const fac: FacilitiesData = { x: [], y: [], type: [], cap: [], name: [], source: [] };
const poiStats: Record<string, number> = {};
{
  const T: Record<string, [number, number]> = {
    school: [0, 700], kindergarten: [0, 120], college: [0, 1500], university: [0, 8000],
    hospital: [1, 1500], clinic: [1, 400], doctors: [1, 150],
    police: [2, 1], fire_station: [2, 1], bus_station: [3, 1],
  };
  const seen: [number, number, number][] = [];
  for (const e of readJson(`${RAW}/osm/pois.json`).elements) {
    const a = e.tags?.amenity as string | undefined;
    if (a) poiStats[a] = (poiStats[a] ?? 0) + 1;
    if (!a || !T[a]) continue;
    const lat = e.lat ?? e.center?.lat, lon = e.lon ?? e.center?.lon;
    if (lat === undefined) continue;
    const [x, y] = proj.toXY(lon, lat);
    const [type, cap] = T[a];
    if (seen.some(([sx, sy, st]) => st === type && Math.hypot(sx - x, sy - y) < 40)) continue; // dedupe nó+polígono
    seen.push([x, y, type]);
    fac.x.push(r1(x)); fac.y.push(r1(y)); fac.type.push(type); fac.cap.push(cap); fac.name.push(e.tags.name ?? a); fac.source.push('osm:' + a);
  }
  console.log(`  ${fac.x.length} serviços (escola/saúde/seg./terminal)`);
}

// ---------------- 7. ônibus ----------------
const bus: BusData = { lines: [], stops: [] };
{
  const els = readJson(`${RAW}/osm/bus.json`).elements as any[];
  for (const e of els) {
    if (e.type === 'node') { const [x, y] = proj.toXY(e.lon, e.lat); bus.stops.push([r1(x), r1(y)]); continue; }
    if (e.type !== 'relation') continue;
    const stops: [number, number, string][] = [];
    const shape: number[] = [];
    for (const m of e.members as any[]) {
      if (m.type === 'node' && (m.role === 'stop' || m.role === 'stop_entry_only' || m.role === 'stop_exit_only') && m.lat !== undefined) {
        const [x, y] = proj.toXY(m.lon, m.lat); stops.push([r1(x), r1(y), '']);
      } else if (m.type === 'way' && m.geometry && !/platform/.test(m.role)) {
        for (const v of flat(m.geometry)) shape.push(r1(v));
      }
    }
    const inside = stops.filter(([x, y]) => x >= minX && x <= maxX && y >= minY && y <= maxY);
    if (inside.length < 3) continue;
    bus.lines.push({ ref: e.tags?.ref ?? '', name: e.tags?.name ?? '', stops: inside, shape });
  }
  console.log(`  ${bus.lines.length} linhas de ônibus (relações), ${bus.stops.length} paradas OSM`);
}

// ---------------- 8. qualidade ----------------
console.log('qualidade…');
writeQualityReport({
  sectors, lots, fp, fpTags, roads, roadQ, cnefeStats, poiStats, bus, csvPop, sumPop, dwellPerSector,
  busRelations: (readJson(`${RAW}/osm/bus.json`).elements as any[]).filter((e) => e.type === 'relation').length,
  facilities: fac, PointGrid, pointInPolygon,
});

// ---------------- 9. grava ----------------
const meta: CityMeta = {
  name: CITY.name, ibge: CITY.ibge, population2022: sumPop, bbox: CITY.bbox, origin: proj.origin,
  extent: { minX, minY, maxX, maxY }, generatedAt: new Date().toISOString(),
  sources: [
    { name: 'OpenStreetMap contributors', url: 'https://www.openstreetmap.org/copyright', license: 'ODbL' },
    { name: 'IBGE — Censo Demográfico 2022 (setores, CNEFE)', url: 'https://www.ibge.gov.br', license: 'dados abertos IBGE' },
    { name: 'Overture Maps Foundation — Buildings (OSM, Google, Microsoft)', url: 'https://overturemaps.org', license: 'ODbL' },
    { name: 'Google Open Buildings 2.5D Temporal (alturas, 2023)', url: 'https://sites.research.google/gr/open-buildings/temporal/', license: 'CC BY 4.0' },
    { name: 'Prefeitura de Maringá — SIGMARINGÁ (polígonos de lote e zoneamento)', url: 'https://geoproc.maringa.pr.gov.br', license: 'não informada pelo serviço' },
  ],
};
const put = (n: string, o: unknown) => { const s = JSON.stringify(o); writeFileSync(`${OUT}/${n}.json`, s); console.log(`  ${n}.json ${(s.length / 1e6).toFixed(2)} MB`); };
put('meta', meta); put('roads', roads); put('sectors', sectors); put('lots', lots); put('landuse', landuse); put('facilities', fac); put('bus', bus);
console.log('bake ok');
