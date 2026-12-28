import type { World } from '../sim/world.ts';
import { buildingAt, ringArea, type BuildingCell } from '../predios/store.ts';
import { linkWidth } from './ground.ts';

/** Terreno de uma unidade construída: meio da frente do lote (x, y), direção da rua (nx, ny) e tamanho. */
export interface Site { x: number; y: number; nx: number; ny: number; w: number; d: number }
/** o ponto está no terreno (com folga m)? */
export const inSite = (s: Site, x: number, y: number, m = 0) => { const ex = x - s.x, ey = y - s.y, f = -(ex * s.nx + ey * s.ny), l = ex * -s.ny + ey * s.nx; return f > -m && f < s.d + m && Math.abs(l) < s.w / 2 + m; };
/** prédios da célula que ocupam o terreno */
export function inTheWay(s: Site, c: BuildingCell): number[] {
  const R = Math.hypot(s.w / 2, s.d), out: number[] = [], sx = s.x - c.cx, sy = s.y - c.cy; let hit: Set<number> | null = null;
  for (let b = 0; b < c.n; b++) {
    if (c.box[b * 4] > sx + R || c.box[b * 4 + 2] < sx - R || c.box[b * 4 + 1] > sy + R || c.box[b * 4 + 3] < sy - R) continue;
    let on = false; for (let i = c.off[b]; i < c.off[b + 1] && !on; i++) on = inSite(s, c.cx + c.ring[i * 2], c.cy + c.ring[i * 2 + 1]);
    if (!on) { // o terreno pode estar todo dentro de um prédio grande
      if (!hit) { hit = new Set(); for (let i = -2; i <= 2; i++) for (let j = 0; j <= 4; j++) { const l = (i / 4) * s.w, f = (j / 4) * s.d, k = buildingAt(c, s.x - s.ny * l - s.nx * f, s.y + s.nx * l - s.ny * f); if (k >= 0) hit.add(k); } }
      on = hit.has(b);
    }
    if (on) out.push(b);
  }
  return out;
}

/**
 * Procura, em volta do ponto escolhido, um terreno de frente para uma rua que não invada outra rua e tire o mínimo de prédios.
 * Só muda o DESENHO: a simulação continua usando o ponto escolhido.
 */
export function findSite(w: World, cells: BuildingCell[], named: (c: BuildingCell, b: number) => boolean, x: number, y: number, W: number, D: number, taken: Site[], raised: (l: number) => boolean, reach = 90): Site {
  const g = w.graph, d = g.data, P: number[] = [], near: [number, number, number][] = [], far = reach + Math.hypot(W, D);
  for (let l = 0; l < g.nL; l++) for (let i = d.geomOff[l] + 1; i < d.geomOff[l + 1]; i++) {
    const ax = d.geom[i * 2 - 2], ay = d.geom[i * 2 - 1], bx = d.geom[i * 2], by = d.geom[i * 2 + 1];
    if (Math.min(ax, bx) > x + far || Math.max(ax, bx) < x - far || Math.min(ay, by) > y + far || Math.max(ay, by) < y - far) continue;
    const L = Math.hypot(bx - ax, by - ay); if (L < 0.5) continue; const h = linkWidth(w, l) / 2, n = Math.max(1, Math.ceil(L / 4));
    for (let k = 0; k <= n; k++) near.push([ax + ((bx - ax) * k) / n, ay + ((by - ay) * k) / n, h]);
    if (L > 12 && d.cls[l] >= 1 && !raised(l)) for (let s = 6; s < L - 5; s += 6) for (const q of [-1, 1]) { const nx = ((by - ay) / L) * q, ny = (-(bx - ax) / L) * q; P.push(ax + ((bx - ax) * s) / L - nx * (h + 2.6), ay + ((by - ay) * s) / L - ny * (h + 2.6), nx, ny); }
  }
  let best: Site | null = null, bc = Infinity;
  const cand: [number, Site][] = []; for (let i = 0; i < P.length; i += 4) { const s: Site = { x: P[i], y: P[i + 1], nx: P[i + 2], ny: P[i + 3], w: W, d: D }, c = Math.hypot(s.x - s.nx * D * 0.5 - x, s.y - s.ny * D * 0.5 - y); if (c < reach) cand.push([c, s]); }
  cand.sort((a, b) => a[0] - b[0]);
  for (const [c0, s] of cand) {
    if (c0 >= bc) break; // o resto está mais longe do que o melhor custo
    if (near.some(([px, py, h]) => inSite(s, px, py, h + 1)) || taken.some((o) => Math.hypot(o.x - s.x, o.y - s.y) < 45)) continue;
    let c = c0; for (const q of cells) for (const b of inTheWay(s, q)) c += (ringArea(q, b) * q.height[b]) / 40 + (named(q, b) ? 400 : 0);
    if (c < bc) { bc = c; best = s; }
  }
  return best ?? { x, y: y - D / 2, nx: 0, ny: -1, w: W, d: D };
}
