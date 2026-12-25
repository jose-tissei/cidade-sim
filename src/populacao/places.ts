import type { BakedCity } from '../geo/types.ts';
import type { RoadGraph } from '../geo/road-graph.ts';
import { makeRng, type Rng } from '../geo/geom.ts';

/** Tipos de "lugar" (extensão de LOT_KINDS: 0..7) + serviços (8+). */
export const PK = { CASA: 0, APTO: 1, COMERCIO: 2, INDUSTRIA: 3, ESCOLA_LOTE: 4, SAUDE_LOTE: 5, RELIGIOSO: 6, OBRA: 7, ESCOLA: 8, SAUDE: 9, SEGURANCA: 10, TERMINAL: 11 } as const;
export const isRes = (k: number) => k <= 1;

/** Tabela estrutural de lugares (lotes CNEFE + serviços). Índices estáveis = ids de lugar. */
export class PlaceTable {
  n = 0;
  x: Float32Array; y: Float32Array; node: Int32Array; kind: Uint8Array; sector: Int32Array;
  dwell: Float32Array; residents: Float32Array; jobs: Float32Array; jobsFilled: Float32Array;
  /** índice em FacilitiesData (ou -1) */
  facility: Int32Array;
  constructor(cap: number) {
    this.x = new Float32Array(cap); this.y = new Float32Array(cap); this.node = new Int32Array(cap).fill(-1); this.kind = new Uint8Array(cap);
    this.sector = new Int32Array(cap).fill(-1); this.dwell = new Float32Array(cap); this.residents = new Float32Array(cap);
    this.jobs = new Float32Array(cap); this.jobsFilled = new Float32Array(cap); this.facility = new Int32Array(cap).fill(-1);
  }
  add(x: number, y: number, kind: number, sector: number): number {
    const i = this.n++;
    this.x[i] = x; this.y[i] = y; this.kind[i] = kind; this.sector[i] = sector;
    return i;
  }
}

/** Empregos por unidade de endereço, por tipo de lote (premissas documentadas no README). */
export const JOBS_PER_UNIT: Record<number, number> = {
  [PK.CASA]: 0.08, [PK.APTO]: 0.03, [PK.COMERCIO]: 3.6, [PK.INDUSTRIA]: 11, [PK.ESCOLA_LOTE]: 0, [PK.SAUDE_LOTE]: 5, [PK.RELIGIOSO]: 1, [PK.OBRA]: 4,
};
/** pessoas atendidas por emprego em serviço (escola: alunos/funcionário…) */
export const FACILITY_JOBS_DIV: Record<number, number> = { [PK.ESCOLA]: 22, [PK.SAUDE]: 9 };
export const FACILITY_FIXED_JOBS: Record<number, number> = { [PK.SEGURANCA]: 30, [PK.TERMINAL]: 15 };

export interface PopulationBuild { places: PlaceTable; sectorPlaces: number[][]; facilityPlace: number[] }

/**
 * Distribui a população do IBGE (por setor) nos lotes CNEFE residenciais proporcionalmente aos domicílios,
 * conservando exatamente o total do setor (maiores restos). Gera empregos por lote e lugares para serviços.
 */
export function buildPopulation(city: BakedCity, graph: RoadGraph, rng: Rng = makeRng(7)): PopulationBuild {
  const { lots, sectors, facilities } = city;
  const nSec = sectors.id.length;
  const places = new PlaceTable(lots.x.length + facilities.x.length + nSec);
  const sectorPlaces: number[][] = Array.from({ length: nSec }, () => []);
  for (let i = 0; i < lots.x.length; i++) {
    if (!sectors.urban[lots.sector[i]]) continue;
    const p = places.add(lots.x[i], lots.y[i], lots.kind[i], lots.sector[i]);
    if (isRes(lots.kind[i])) places.dwell[p] = lots.n[i];
    places.jobs[p] = (JOBS_PER_UNIT[lots.kind[i]] ?? 0) * lots.n[i];
    sectorPlaces[lots.sector[i]].push(p);
  }
  // população por setor → lotes
  for (let s = 0; s < nSec; s++) {
    if (!sectors.urban[s] || !sectors.pop[s]) continue;
    let res = sectorPlaces[s].filter((p) => isRes(places.kind[p]));
    if (!res.length) { // setor sem endereços residenciais no CNEFE: ponto sintético no centróide
      const p = places.add(sectors.cx[s], sectors.cy[s], PK.CASA, s); places.dwell[p] = Math.max(1, sectors.dom[s]); sectorPlaces[s].push(p); res = [p];
    }
    const totalDw = res.reduce((a, p) => a + places.dwell[p], 0);
    const quota = res.map((p) => (places.dwell[p] / totalDw) * sectors.pop[s]);
    let assigned = 0;
    res.forEach((p, i) => { const f = Math.floor(quota[i]); places.residents[p] = f; assigned += f; });
    let rem = sectors.pop[s] - assigned;
    const order = res.map((_, i) => i).sort((a, b) => (quota[b] % 1) - (quota[a] % 1) + (rng.next() - 0.5) * 1e-6);
    for (let k = 0; rem > 0; k = (k + 1) % order.length, rem--) places.residents[res[order[k]]]++;
  }
  // serviços como lugares
  const facilityPlace: number[] = [];
  for (let f = 0; f < facilities.x.length; f++) {
    facilityPlace.push(addFacilityPlace(places, facilities.x[f], facilities.y[f], facilities.type[f], facilities.cap[f], f));
  }
  // nós do grafo
  for (let p = 0; p < places.n; p++) places.node[p] = graph.nearestNode(places.x[p], places.y[p]);
  return { places, sectorPlaces, facilityPlace };
}

export function addFacilityPlace(places: PlaceTable, x: number, y: number, type: number, cap: number, facIdx: number): number {
  const kind = PK.ESCOLA + type;
  const p = places.add(x, y, kind, -1);
  places.facility[p] = facIdx;
  places.jobs[p] = FACILITY_FIXED_JOBS[kind] ?? cap / (FACILITY_JOBS_DIV[kind] ?? 20);
  return p;
}

/** Escala empregos para ≈ target (vagas totais), preservando proporções entre lotes. */
export function scaleJobs(places: PlaceTable, target: number) {
  let tot = 0;
  for (let i = 0; i < places.n; i++) tot += places.jobs[i];
  const k = target / Math.max(1, tot);
  for (let i = 0; i < places.n; i++) places.jobs[i] *= k;
  return k;
}
