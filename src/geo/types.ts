/** Formatos dos arquivos "assados" (public/data/*.json). Colunar = compacto e rápido de parsear. */

export const ROAD_CLASSES = ['motorway', 'trunk', 'primary', 'secondary', 'tertiary', 'unclassified', 'residential', 'living_street'] as const;

export interface CityMeta {
  name: string;
  ibge: string;
  population2022: number;
  bbox: [number, number, number, number];
  origin: { lon: number; lat: number };
  extent: { minX: number; minY: number; maxX: number; maxY: number };
  generatedAt: string;
  sources: { name: string; url: string; license: string }[];
}

export interface RoadsData {
  nodeX: number[]; nodeY: number[]; nodeSignal: number[];
  /** links (segmentos entre interseções) */
  a: number[]; b: number[]; len: number[];
  /** faixas POR SENTIDO */
  lanes: number[];
  /** de onde veio: 0 = registrado no OSM, 1 = registrado em outro trecho da mesma via, 2 = o mais comum em vias do mesmo tipo */
  laneSrc?: number[];
  /** km/h livre-fluxo */
  speed: number[];
  cls: number[];
  /** 0 = mão dupla; 1 = mão única a→b */
  oneway: number[];
  /** 1 = pista circular de rotatória (tem a preferência) */
  round?: number[];
  /** camada OSM: >0 ponte/viaduto, <0 túnel/trincheira, 0 no nível do terreno */
  layer?: number[];
  nameIdx: number[];
  names: string[];
  /** geometria: geomOff[i]..geomOff[i+1] em geom (x,y alternados) */
  geomOff: number[]; geom: number[];
}

export interface SectorsData {
  id: string[]; name: string[];
  pop: number[]; dom: number[]; domOcc: number[]; areaKm2: number[]; urban: number[];
  cx: number[]; cy: number[];
  ringOff: number[]; ring: number[];
}

/** Lotes/pontos de endereço (CNEFE agrupado por coordenada). */
export const LOT_KINDS = ['casa', 'apto', 'comercio', 'industria', 'escola', 'saude', 'religioso', 'obra'] as const;
export interface LotsData {
  x: number[]; y: number[];
  kind: number[];
  /** nº de domicílios (casa/apto) ou de estabelecimentos/endereços */
  n: number[];
  sector: number[];
  /** nível de precisão da coordenada CNEFE (1 = melhor) */
  geoq: number[];
  /** nome do estabelecimento (escola/saúde/comércio) – índice em names ou -1 */
  nameIdx: number[]; names: string[];
}

/** contornos OSM: só no bake, para o relatório de qualidade (o runtime usa src/predios) */
export interface FootprintsData {
  off: number[]; ring: number[];
  levels: number[]; height: number[]; kind: number[]; // 0 = sem info
}

export interface LanduseData { kind: string[]; off: number[]; ring: number[] }

export const FACILITY_TYPES = ['escola', 'saude', 'seguranca', 'terminal'] as const;
export interface FacilitiesData { x: number[]; y: number[]; type: number[]; cap: number[]; name: string[]; source: string[] }

export interface BusData {
  lines: { ref: string; name: string; stops: [number, number, string][]; shape: number[] }[];
  stops: [number, number][];
}

/** grupos do zoneamento oficial, na ordem de pipeline/predios/5_zoneamento.py; o que é rural não vem no arquivo */
export const ZONES = ['Residencial 1 e 2', 'Residencial 3 a 6', 'Interesse social', 'Centro', 'Comércio e serviços', 'Indústria', 'Áreas especiais', 'Parques e fundos de vale'] as const;
/** cada polígono tem `rings[i]` contornos em sequência em off/ring: o de fora e os buracos */
export interface ZoningData { date: string; cls: number[]; rings: number[]; off: number[]; ring: number[] }

/** Bairros oficiais e pontos conhecidos da cidade (pipeline/predios/6_bairros.py). O contorno `i` é do bairro `of[i]`; um bairro pode ter vários. */
export interface PlacesData {
  date: string; name: string[]; cx: number[]; cy: number[]; km2: number[]; of: number[]; off: number[]; ring: number[];
  /** `rank`: 1 = aparece com a cidade toda na tela, 3 = só de perto */
  marks: { name: string[]; x: number[]; y: number[]; rank: number[] };
}

export interface BakedCity {
  meta: CityMeta; roads: RoadsData; sectors: SectorsData; lots: LotsData;
  landuse: LanduseData; facilities: FacilitiesData; bus: BusData; /** zoneamento da prefeitura; null = arquivo retirado */ zones: ZoningData | null; /** bairros e pontos conhecidos; null = arquivo retirado */ places: PlacesData | null;
}
