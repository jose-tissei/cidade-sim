import { describe, it, expect } from 'vitest';
import { existsSync, readFileSync } from 'node:fs';
import { gunzipSync } from 'node:zlib';
import { BuildingStore, buildingAt, decodeCell, ringArea, type BuildingIndex } from '../src/predios/store.ts';
import { buildCellGeometry } from '../src/render3d/buildings-mesh.ts';

/** célula com um quadrado 10×10 m (h=6) e uma torre 20×20 m (h=30), centro da célula em (500,500) */
function fake(): ArrayBuffer {
  const rings = [[0, 0, 10, 0, 10, 10, 0, 10], [50, 0, 70, 0, 70, 20, 50, 20]], n = 2, nv = 8, b = new ArrayBuffer(12 + n * 4 + nv * 4), d = new DataView(b);
  d.setUint32(0, 0x31445250, true); d.setUint32(4, n, true); d.setUint32(8, nv, true);
  [4, 4, 12, 60, 0, 1 | (1 << 2), 0, 1].forEach((v, i) => d.setUint8(12 + i, v));
  rings.flat().forEach((v, i) => d.setInt16(20 + i * 2, v * 10, true));
  return b;
}
const idx: BuildingIndex = { cell: 1000, total: 2, cells: { '0_0': 2 }, names: { '0_0': { '1': 'Torre' } } };

describe('predios', () => {
  it('decodifica célula e acha prédio por ponto e altura', () => {
    const c = decodeCell('0_0', 1000, fake());
    expect([...c.height]).toEqual([6, 30]); expect([...c.geomSrc]).toEqual([0, 1]); expect([...c.heightSrc]).toEqual([0, 1]);
    expect(buildingAt(c, 505, 505)).toBe(0); expect(buildingAt(c, 530, 505)).toBe(-1);
    expect(buildingAt(c, 560, 510, 10)).toBe(1); expect(buildingAt(c, 505, 505, 10)).toBe(-1);
  });
  it('rejeita arquivo inválido', () => expect(() => decodeCell('0_0', 1000, new ArrayBuffer(12))).toThrow());
  it('store carrega sob demanda e o raio acerta a torre antes do chão', async () => {
    const s = new BuildingStore(async () => idx, async () => fake());
    await s.init();
    const keys = s.keysNear(400, 400, 300); expect(keys).toEqual(['0_0']);
    expect(s.request(keys)).toHaveLength(0);
    await new Promise((r) => setTimeout(r, 5));
    expect(s.request(keys)).toHaveLength(1);
    const h = s.pickRay(460, 510, 80, 1, 0, -0.8)!; // bate na torre a ~10 m de altura
    expect(h.b).toBe(1); expect(s.name(h.cell, h.b)).toBe('Torre');
  });
  it('malha 3D: tamanho finito e altura certa', () => {
    const g = buildCellGeometry(decodeCell('0_0', 1000, fake()), 'realista', new Set()), p = g.getAttribute('position');
    let mx = 0; for (let i = 0; i < p.count; i++) { expect(Number.isFinite(p.getX(i) + p.getY(i) + p.getZ(i))).toBe(true); mx = Math.max(mx, p.getY(i)); }
    expect(p.count % 3).toBe(0); expect(mx).toBeGreaterThanOrEqual(30); expect(mx).toBeLessThan(35);
  });
  const dir = 'public/data/predios/';
  it.skipIf(!existsSync(dir + 'index.json'))('dados assados: índice bate com as células; alturas plausíveis; Catedral com 114 m', () => {
    const ix = JSON.parse(readFileSync(dir + 'index.json', 'utf-8')) as BuildingIndex;
    let n = 0, cat = 0;
    for (const [k, c] of Object.entries(ix.cells)) {
      const b = gunzipSync(readFileSync(`${dir}${k}.bin`)), cell = decodeCell(k, ix.cell, b.buffer.slice(b.byteOffset, b.byteOffset + b.length) as ArrayBuffer);
      expect(cell.n).toBe(c); n += cell.n;
      for (let i = 0; i < cell.n; i++) if (!(cell.height[i] >= 2.5 && cell.height[i] <= 125)) throw new Error(`altura ${cell.height[i]} em ${k}/${i}`);
      for (const [i, nm] of Object.entries(ix.names[k] ?? {})) if (/Catedral Metropolitana/.test(nm)) cat = cell.height[+i];
    }
    expect(n).toBe(ix.total); expect(n).toBeGreaterThan(150000); expect(cat).toBe(114);
  });
});

describe.skipIf(!existsSync('public/data/lotes/index.json'))('lotes', () => {
  it('assados: mesmo formato, área plausível e achados por ponto', async () => {
    const ix = JSON.parse(readFileSync('public/data/lotes/index.json', 'utf8')) as BuildingIndex;
    const s = new BuildingStore(async () => ix, async (k) => { const u = gunzipSync(readFileSync(`public/data/lotes/${k}.bin`)); return u.buffer.slice(u.byteOffset, u.byteOffset + u.byteLength) as ArrayBuffer; });
    await s.init(); s.request(['2_2']); await new Promise((r) => setTimeout(r, 50));
    const c = s.cells.get('2_2')!; expect(c.n).toBe(ix.cells['2_2']);
    const areas = Array.from({ length: c.n }, (_, b) => ringArea(c, b)).sort((a, b) => a - b);
    expect(areas[c.n >> 1]).toBeGreaterThan(150); expect(areas[c.n >> 1]).toBeLessThan(1500);
    expect(s.areaAt(1e7, 1e7)).toBeNull();
  });
});
