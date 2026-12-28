/**
 * Prédios reais (Overture + alturas Google 2.5D), assados em células de 1 km e carregados sob demanda.
 * Não depende de DOM nem de Three.js: serve ao mapa e aos testes.
 */
export const USES = ['residencial', 'apartamentos', 'comércio/serviço', 'indústria/galpão', 'escola', 'saúde', 'religioso', 'sem uso conhecido'] as const;
export const GEOM_SRC = ['OpenStreetMap', 'Google Open Buildings', 'Microsoft Building Footprints'] as const;
export const HEIGHT_SRC = ['mapeada no OSM', 'medida por satélite (Google 2.5D)', 'estimada pelo nº de domicílios (CNEFE)', 'suposta (sem medida)'] as const;

export interface BuildingIndex {
  cell: number; total: number;
  /** "i_j" → nº de prédios */
  cells: Record<string, number>;
  /** "i_j" → { índice do prédio: nome OSM } */
  names: Record<string, Record<string, string>>;
}

/** Uma célula: anéis em metros relativos ao centro (cx, cy). */
export interface BuildingCell {
  key: string; cx: number; cy: number; n: number;
  off: Uint32Array; ring: Float32Array;
  height: Float32Array; use: Uint8Array; geomSrc: Uint8Array; heightSrc: Uint8Array;
  /** caixa de cada prédio: x0,y0,x1,y1 */
  box: Float32Array;
}

const MAGIC = 0x31445250; // "PRD1"

export function decodeCell(key: string, cell: number, buf: ArrayBuffer): BuildingCell {
  const dv = new DataView(buf);
  if (dv.getUint32(0, true) !== MAGIC) throw new Error(`célula ${key}: formato inválido`);
  const n = dv.getUint32(4, true), nv = dv.getUint32(8, true);
  const [i, j] = key.split('_').map(Number);
  let p = 12;
  const cnt = new Uint8Array(buf, p, n); p += n;
  const h = new Uint8Array(buf, p, n); p += n;
  const src = new Uint8Array(buf, p, n); p += n;
  const use = new Uint8Array(buf, p, n); p += n;
  p += p % 2;
  const q = new Int16Array(buf, p, nv * 2);
  const c: BuildingCell = {
    key, cx: (i + 0.5) * cell, cy: (j + 0.5) * cell, n, off: new Uint32Array(n + 1), ring: new Float32Array(nv * 2),
    height: new Float32Array(n), use, geomSrc: new Uint8Array(n), heightSrc: new Uint8Array(n), box: new Float32Array(n * 4),
  };
  for (let k = 0; k < q.length; k++) c.ring[k] = q[k] / 10;
  for (let b = 0; b < n; b++) {
    c.off[b + 1] = c.off[b] + cnt[b];
    c.height[b] = h[b] / 2; c.geomSrc[b] = src[b] & 3; c.heightSrc[b] = src[b] >> 2;
    let x0 = 1e9, y0 = 1e9, x1 = -1e9, y1 = -1e9;
    for (let v = c.off[b]; v < c.off[b + 1]; v++) { const x = c.ring[v * 2], y = c.ring[v * 2 + 1]; if (x < x0) x0 = x; if (x > x1) x1 = x; if (y < y0) y0 = y; if (y > y1) y1 = y; }
    c.box.set([x0, y0, x1, y1], b * 4);
  }
  return c;
}

export function ringArea(c: BuildingCell, b: number): number {
  let a = 0; const R = c.ring;
  for (let i = c.off[b], j = c.off[b + 1] - 1; i < c.off[b + 1]; j = i++) a += R[j * 2] * R[i * 2 + 1] - R[i * 2] * R[j * 2 + 1];
  return Math.abs(a) / 2;
}

/** índice do prédio que contém (x,y) mundo com altura > z, ou -1 */
export function buildingAt(c: BuildingCell, x: number, y: number, z = 0): number {
  const px = x - c.cx, py = y - c.cy, B = c.box, R = c.ring;
  for (let b = 0; b < c.n; b++) {
    if (px < B[b * 4] || py < B[b * 4 + 1] || px > B[b * 4 + 2] || py > B[b * 4 + 3] || c.height[b] <= z) continue;
    let inside = false;
    for (let i = c.off[b], j = c.off[b + 1] - 1; i < c.off[b + 1]; j = i++) {
      const yi = R[i * 2 + 1], yj = R[j * 2 + 1];
      if ((yi > py) !== (yj > py) && px < ((R[j * 2] - R[i * 2]) * (py - yi)) / (yj - yi) + R[i * 2]) inside = !inside;
    }
    if (inside) return b;
  }
  return -1;
}

export class BuildingStore {
  index: BuildingIndex | null = null;
  readonly cells = new Map<string, BuildingCell>();
  /** muda quando chega célula nova  */
  version = 0;
  private pending = new Set<string>();
  private lastUse = new Map<string, number>(); private tick = 0;

  constructor(private readIndex: () => Promise<BuildingIndex>, private readCell: (key: string) => Promise<ArrayBuffer>, private maxCells = 140, private parallel = 6) {}

  async init() { this.index = await this.readIndex(); this.version++; }

  /** chaves existentes num raio, da mais próxima à mais distante */
  keysNear(x: number, y: number, r: number): string[] {
    if (!this.index) return [];
    const s = this.index.cell, out: [number, string][] = [];
    for (let i = Math.floor((x - r) / s); i <= Math.floor((x + r) / s); i++) for (let j = Math.floor((y - r) / s); j <= Math.floor((y + r) / s); j++) {
      const k = `${i}_${j}`;
      if (!this.index.cells[k]) continue;
      const dx = Math.max(0, Math.abs((i + 0.5) * s - x) - s / 2), dy = Math.max(0, Math.abs((j + 0.5) * s - y) - s / 2), d = Math.hypot(dx, dy);
      if (d <= r) out.push([Math.hypot((i + 0.5) * s - x, (j + 0.5) * s - y), k]);
    }
    return out.sort((a, b) => a[0] - b[0]).map((o) => o[1]);
  }

  /** pede as células; devolve as que já estão prontas (na ordem pedida) */
  request(keys: string[]): BuildingCell[] {
    const ready: BuildingCell[] = []; this.tick++;
    for (const k of keys) {
      const c = this.cells.get(k);
      if (c) { ready.push(c); this.lastUse.set(k, this.tick); continue; }
      if (this.pending.size >= this.parallel || this.pending.has(k)) continue;
      this.pending.add(k);
      this.readCell(k).then((buf) => { this.cells.set(k, decodeCell(k, this.index!.cell, buf)); this.lastUse.set(k, this.tick); this.version++; this.evict(); })
        .catch((e) => console.warn('prédios', k, e)).finally(() => this.pending.delete(k));
    }
    return ready;
  }
  get loading() { return this.pending.size; }

  private evict() {
    if (this.cells.size <= this.maxCells) return;
    const old = [...this.cells.keys()].sort((a, b) => (this.lastUse.get(a) ?? 0) - (this.lastUse.get(b) ?? 0));
    for (const k of old.slice(0, this.cells.size - this.maxCells)) { this.cells.delete(k); this.lastUse.delete(k); }
  }

  /** polígono carregado que contém o ponto do chão, com a área em m² (usado para lotes) */
  areaAt(x: number, y: number): number | null {
    const s = this.index?.cell; if (!s) return null;
    // o polígono fica na célula do seu centroide: pode ser uma vizinha
    const i0 = Math.floor(x / s), j0 = Math.floor(y / s);
    for (const di of [0, -1, 1]) for (const dj of [0, -1, 1]) {
      const c = this.cells.get(`${i0 + di}_${j0 + dj}`), b = c ? buildingAt(c, x, y, -1) : -1;
      if (c && b >= 0) return ringArea(c, b);
    }
    return null;
  }

  name(c: BuildingCell, b: number): string { return this.index?.names[c.key]?.[b] ?? ''; }

  /** primeiro prédio atingido pelo raio (origem → direção; z para cima), entre as células carregadas */
  pickRay(ox: number, oy: number, oz: number, dx: number, dy: number, dz: number): { cell: BuildingCell; b: number } | null {
    if (dz >= -1e-4) return null;
    const s = this.index?.cell; if (!s) return null;
    const TOP = 128;
    let t = oz > TOP ? (TOP - oz) / dz : 0; const end = Math.min(-oz / dz, t + 4000);
    for (; t <= end; t += 0.75) {
      const x = ox + dx * t, y = oy + dy * t, z = oz + dz * t;
      const c = this.cells.get(`${Math.floor(x / s)}_${Math.floor(y / s)}`);
      if (!c) continue;
      const b = buildingAt(c, x, y, Math.max(0, z));
      if (b >= 0) return { cell: c, b };
    }
    return null;
  }
}

/** Leitor para o navegador. Os .bin são gzip (o GitHub Pages não comprime binários). */
export function fetchBuildings(base = './data/predios/'): BuildingStore {
  return new BuildingStore(
    async () => { const r = await fetch(base + 'index.json'); if (!r.ok) throw new Error('sem índice de prédios'); return r.json(); },
    async (k) => {
      const r = await fetch(`${base}${k}.bin`);
      if (!r.ok) throw new Error(`HTTP ${r.status}`);
      const b = await r.arrayBuffer(), u = new Uint8Array(b);
      if (u[0] !== 0x1f || u[1] !== 0x8b) return b; // servidor já descomprimiu
      return new Response(new Blob([b]).stream().pipeThrough(new DecompressionStream('gzip'))).arrayBuffer();
    },
  );
}

/** teste repetido de “há prédio aqui?” na mesma célula: só confere os prédios da quadrinha de 40 m */
export function roofs(c: BuildingCell): (x: number, y: number) => boolean {
  const G = new Map<number, number[]>(), B = c.box, R = c.ring, q = (v: number) => Math.floor(v / 40) + 500;
  for (let b = 0; b < c.n; b++) for (let i = q(B[b * 4]); i <= q(B[b * 4 + 2]); i++) for (let j = q(B[b * 4 + 1]); j <= q(B[b * 4 + 3]); j++) { const k = i * 1000 + j, a = G.get(k); if (a) a.push(b); else G.set(k, [b]); }
  return (x, y) => {
    const px = x - c.cx, py = y - c.cy;
    for (const b of G.get(q(px) * 1000 + q(py)) ?? []) { let inside = false; for (let i = c.off[b], j = c.off[b + 1] - 1; i < c.off[b + 1]; j = i++) { const yi = R[i * 2 + 1], yj = R[j * 2 + 1]; if ((yi > py) !== (yj > py) && px < ((R[j * 2] - R[i * 2]) * (py - yi)) / (yj - yi) + R[i * 2]) inside = !inside; } if (inside) return true; }
    return false;
  };
}
