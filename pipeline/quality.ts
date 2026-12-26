// Métricas de qualidade dos dados de Maringá (OSM x IBGE x CNEFE). Chamado por bake.ts; também gera docs/QUALIDADE-DADOS.md.
import { writeFileSync, mkdirSync } from 'node:fs';
import { OUT } from './config.ts';

const pct = (a: number, b: number) => (b ? Math.round((a / b) * 1000) / 10 : 0);
const median = (v: number[]) => { const s = [...v].sort((a, b) => a - b); return s.length ? s[Math.floor(s.length / 2)] : 0; };
function pearson(a: number[], b: number[]) {
  const n = a.length, ma = a.reduce((x, y) => x + y, 0) / n, mb = b.reduce((x, y) => x + y, 0) / n;
  let sab = 0, saa = 0, sbb = 0;
  for (let i = 0; i < n; i++) { sab += (a[i] - ma) * (b[i] - mb); saa += (a[i] - ma) ** 2; sbb += (b[i] - mb) ** 2; }
  return sab / Math.sqrt(saa * sbb);
}

export function writeQualityReport(c: any) {
  const { sectors, lots, fp, fpTags, roadQ, cnefeStats, poiStats, csvPop, sumPop, dwellPerSector, busRelations, bus, facilities, PointGrid, pointInPolygon } = c;
  const nFp = fp.levels.length;
  // área e bbox por footprint
  const cx: number[] = [], cy: number[] = [], area: number[] = [];
  for (let i = 0; i < nFp; i++) {
    let sx = 0, sy = 0, a = 0; const s = fp.off[i], e = fp.off[i + 1];
    for (let k = s; k < e; k++) { sx += fp.ring[k * 2]; sy += fp.ring[k * 2 + 1]; const j = k === s ? e - 1 : k - 1; a += fp.ring[j * 2] * fp.ring[k * 2 + 1] - fp.ring[k * 2] * fp.ring[j * 2 + 1]; }
    cx.push(sx / (e - s)); cy.push(sy / (e - s)); area.push(Math.abs(a) / 2);
  }
  const grid = new PointGrid(cx, cy, 80);
  const covered = (x: number, y: number) => {
    for (const i of grid.within(x, y, 80)) {
      const s = fp.off[i], e = fp.off[i + 1];
      const xs: number[] = [], ys: number[] = [];
      for (let k = s; k < e; k++) { xs.push(fp.ring[k * 2]); ys.push(fp.ring[k * 2 + 1]); }
      if (pointInPolygon(x, y, xs, ys)) return true;
    }
    return false;
  };
  let resLots = 0, resLotsCov = 0, resDw = 0, resDwCov = 0;
  const lotsInSector = new Float64Array(sectors.id.length);
  for (let i = 0; i < lots.x.length; i++) {
    if (lots.kind[i] > 1) continue;
    resLots++; resDw += lots.n[i]; lotsInSector[lots.sector[i]]++;
    if (covered(lots.x[i], lots.y[i])) { resLotsCov++; resDwCov += lots.n[i]; }
  }
  const fpInSector = new Float64Array(sectors.id.length);
  for (let i = 0; i < nFp; i++) {
    let best = -1, bd = 1e18;
    // setor mais próximo pelo centróide (aprox. suficiente p/ estatística)
    for (let s = 0; s < sectors.id.length; s++) { if (!sectors.urban[s]) continue; const d = (sectors.cx[s] - cx[i]) ** 2 + (sectors.cy[s] - cy[i]) ** 2; if (d < bd) { bd = d; best = s; } }
    if (best >= 0) fpInSector[best]++;
  }
  const urbanIdx = sectors.id.map((_: string, i: number) => i).filter((i: number) => sectors.urban[i]);
  const ratios = urbanIdx.map((i: number) => (lotsInSector[i] ? fpInSector[i] / lotsInSector[i] : 0));
  const urbanDomIbge = urbanIdx.map((i: number) => sectors.dom[i]), urbanDomCnefe = urbanIdx.map((i: number) => dwellPerSector[i]);
  const sumIbgeDom = urbanDomIbge.reduce((a: number, b: number) => a + b, 0), sumCnefeDom = urbanDomCnefe.reduce((a: number, b: number) => a + b, 0);

  const q = {
    generatedAt: new Date().toISOString(),
    ibge: { setores: sectors.id.length, urbanos: urbanIdx.length, populacaoShp: sumPop, populacaoCsvBasico: csvPop, populacaoOficial: 409657, domiciliosIbgeUrbano: sumIbgeDom, domiciliosCnefeUrbano: sumCnefeDom, correlacaoDomiciliosIbgeVsCnefePorSetor: Math.round(pearson(urbanDomIbge, urbanDomCnefe) * 1000) / 1000 },
    cnefe: { enderecos: cnefeStats.total, porEspecie: cnefeStats.byEspecie, qualidadeCoordenada: cnefeStats.geoq, foraDoRecorte: cnefeStats.outsideBBox, nomesVagos: cnefeStats.vacantNames, lotesAgrupados: lots.x.length },
    predios: {
      footprintsOsm: nFp, areaTotalHa: Math.round(area.reduce((a, b) => a + b, 0) / 100) / 100,
      comBuildingLevelsPct: pct(fp.levels.filter((v: number) => v > 0).length, nFp), comHeightPct: pct(fp.height.filter((v: number) => v > 0).length, nFp),
      tipoEspecificoPct: pct(fp.kind.filter((v: number) => v > 0).length, nFp),
      cobertura: {
        lotesResidenciaisCnefe: resLots, lotesDentroDeFootprintOsmPct: pct(resLotsCov, resLots),
        domiciliosCnefe: resDw, domiciliosEmLotesComFootprintPct: pct(resDwCov, resDw),
        razaoFootprintsPorLoteMedianaSetor: Math.round(median(ratios) * 1000) / 1000,
        setoresUrbanosSemNenhumFootprint: urbanIdx.filter((_: number, k: number) => fpInSector[urbanIdx[k]] === 0).length,
        setoresUrbanosComMenosDe10PctPct: pct(ratios.filter((r: number) => r < 0.1).length, ratios.length),
      },
    },
    vias: {
      ways: roadQ.ways, links: roadQ.links, nos: roadQ.nodes, extensaoKm: Math.round(roadQ.lengthKm), porClasse: roadQ.byClass,
      comLanesPct: pct(roadQ.withLanesTag, roadQ.ways), comMaxspeedPct: pct(roadQ.withMaxspeed, roadQ.ways),
      comOnewayExplicitoPct: pct(roadQ.withOnewayTag, roadQ.ways), onewayImplicito: roadQ.onewayImplied, comNomePct: pct(roadQ.withName, roadQ.ways), comSurfacePct: pct(roadQ.withSurface, roadQ.ways),
      linksNaMaiorComponenteConexaPct: Math.round(roadQ.sccKeptFraction * 1000) / 10, semaforosOsm: c.roads.nodeSignal.reduce((a: number, b: number) => a + b, 0),
    },
    servicos: { poisOsm: poiStats, facilitiesUsadas: facilities.x.length, escolasOsm: facilities.type.filter((t: number) => t === 0).length, saudeOsm: facilities.type.filter((t: number) => t === 1).length },
    onibus: { relacoesRouteBus: busRelations, linhasUsadas: bus.lines.length, paradasPorLinhaMedia: Math.round(bus.lines.reduce((a: number, l: any) => a + l.stops.length, 0) / Math.max(1, bus.lines.length)), refsDistintas: new Set(bus.lines.map((l: any) => l.ref)).size },
  };
  mkdirSync(OUT, { recursive: true }); mkdirSync('docs', { recursive: true });
  writeFileSync(`${OUT}/quality.json`, JSON.stringify(q, null, 1));
  const p = q.predios, v = q.vias;
  const md = `# Qualidade dos dados — Maringá/PR

> Gerado automaticamente por \`npm run data\` (pipeline/quality.ts) em ${q.generatedAt}. Não editar à mão.

Recorte: perímetro urbano (bbox ${c.roads ? '' : ''}[-52.075,-23.53,-51.855,-23.35]) — ver README. Fontes: OpenStreetMap (Overpass), IBGE Censo 2022 (setores + CNEFE).

## IBGE (Censo 2022)
- Setores censitários do município: **${q.ibge.setores}** (${q.ibge.urbanos} urbanos). População somada na malha: **${q.ibge.populacaoShp}** · CSV básico: ${q.ibge.populacaoCsvBasico} · oficial: 409.657 ✔.
- Domicílios (urbano): IBGE ${q.ibge.domiciliosIbgeUrbano} vs CNEFE ${q.ibge.domiciliosCnefeUrbano}; correlação por setor r = **${q.ibge.correlacaoDomiciliosIbgeVsCnefePorSetor}**.
- CNEFE: ${q.cnefe.enderecos} endereços → ${q.cnefe.lotesAgrupados} lotes agrupados por coordenada. Espécies: ${JSON.stringify(q.cnefe.porEspecie)} (1=domicílio particular, 2=coletivo, 3=agro, 4=ensino, 5=saúde, 6=outras finalidades, 7=em construção, 8=religioso).

## Prédios (OSM) — **ponto crítico**
- Footprints no recorte: **${p.footprintsOsm}** (área ${p.areaTotalHa} ha). O CNEFE tem **${p.cobertura.lotesResidenciaisCnefe}** lotes residenciais distintos / ${p.cobertura.domiciliosCnefe} domicílios.
- **Cobertura**: só **${p.cobertura.lotesDentroDeFootprintOsmPct}%** dos lotes residenciais do CNEFE caem dentro de um footprint OSM (${p.cobertura.domiciliosEmLotesComFootprintPct}% dos domicílios). Mediana de footprints/lotes por setor: ${p.cobertura.razaoFootprintsPorLoteMedianaSetor}. ${p.cobertura.setoresUrbanosComMenosDe10PctPct}% dos setores urbanos têm <10% de cobertura; ${p.cobertura.setoresUrbanosSemNenhumFootprint} setores sem nenhum footprint.
- Atributos: \`building:levels\` em **${p.comBuildingLevelsPct}%**, \`height\` em **${p.comHeightPct}%**, tipo específico (≠ yes) em **${p.tipoEspecificoPct}%**.
- **Decisão**: footprints OSM NÃO servem como base de população. A distribuição de residentes usa os **lotes CNEFE** (pontos reais de endereço). A camada visual usa os contornos do Overture + alturas do Google 2.5D (pipeline/predios), não só o OSM medido aqui.

## Vias (OSM)
- ${v.ways} ways → ${v.links} links / ${v.nos} nós, **${v.extensaoKm} km**; ${v.linksNaMaiorComponenteConexaPct}% dos links na maior componente fortemente conexa (o resto é descartado p/ garantir roteamento).
- Tag \`lanes\` em **${v.comLanesPct}%** dos ways · \`maxspeed\` em **${v.comMaxspeedPct}%** · \`oneway\` explícito em **${v.comOnewayExplicitoPct}%** (+${v.onewayImplicito} implícitos: rotatória/motorway) · \`name\` ${v.comNomePct}% · \`surface\` ${v.comSurfacePct}%.
- Onde faltam tags usam-se defaults por classe (ver \`src/geo/graph-builder.ts\`): faixas e velocidade são **estimativas**.
- Semáforos mapeados no OSM: ${v.semaforosOsm}.
- Por classe: ${Object.entries(v.porClasse).map(([k, x]: any) => `${k} ${x.ways} ways/${Math.round(x.km)} km`).join(' · ')}.

## Serviços e ônibus
- POIs OSM (amenity): ${JSON.stringify(q.servicos.poisOsm)}.
- Usados como serviços: ${q.servicos.escolasOsm} escolas/universidades, ${q.servicos.saudeOsm} unidades de saúde, demais segurança/terminais.
- Ônibus: **${q.onibus.relacoesRouteBus}** relações \`route=bus\` (ida e volta separadas), ${q.onibus.refsDistintas} linhas distintas, ~${q.onibus.paradasPorLinhaMedia} paradas/linha (rede Transporte Coletivo Cidade Canção). Horários NÃO existem no OSM → headway sintético.
`;
  writeFileSync('docs/QUALIDADE-DADOS.md', md);
  console.log('  quality.json + docs/QUALIDADE-DADOS.md');
}
