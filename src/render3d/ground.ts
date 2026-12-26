import * as THREE from 'three';
import type { World } from '../sim/world.ts';

/** Peças planas ficam em y=0, sem escrever profundidade: a ordem é dada por renderOrder (evita z-fighting). */
export const flatMat = (o: THREE.MeshLambertMaterialParameters = {}) => new THREE.MeshLambertMaterial({ depthWrite: false, ...o });

export function polysGeometry(ring: ArrayLike<number>, off: ArrayLike<number>, ids: number[], color: (i: number) => THREE.Color): THREE.BufferGeometry {
  const pos: number[] = [], col: number[] = [];
  for (const i of ids) {
    const pts: THREE.Vector2[] = [];
    for (let k = off[i]; k < off[i + 1]; k++) pts.push(new THREE.Vector2(ring[k * 2], ring[k * 2 + 1]));
    if (pts.length > 3 && pts[0].equals(pts[pts.length - 1])) pts.pop();
    if (pts.length < 3) continue;
    if (THREE.ShapeUtils.isClockWise(pts)) pts.reverse();
    const c = color(i);
    for (const t of THREE.ShapeUtils.triangulateShape(pts, [])) for (const v of t) { pos.push(pts[v].x, 0, -pts[v].y); col.push(c.r, c.g, c.b); }
  }
  return finish(pos, col);
}
function finish(pos: number[] | Float32Array, col: number[] | Float32Array) {
  const g = new THREE.BufferGeometry(), n = pos.length / 3, nor = new Float32Array(pos.length); for (let i = 0; i < n; i++) nor[i * 3 + 1] = 1;
  g.setAttribute('position', new THREE.BufferAttribute(pos instanceof Float32Array ? pos : new Float32Array(pos), 3));
  g.setAttribute('normal', new THREE.BufferAttribute(nor, 3));
  g.setAttribute('color', new THREE.BufferAttribute(col instanceof Float32Array ? col : new Float32Array(col), 3));
  return g;
}

export const LANE = 3.3;
export function linkWidth(w: World, l: number): number {
  const g = w.graph, dirs = g.linkBwd[l] >= 0 ? 2 : 1;
  return Math.max(g.data.lanes[l] * dirs * LANE + 1.4, g.data.cls[l] <= 2 ? 10 : 8);
}

/** fita ao longo de um link; devolve posições (2 triângulos por segmento) e uv (ao longo, transversal em m) */
export function ribbon(w: World, l: number, width: number, pos: number[], uv?: number[], ext = width * 0.3) {
  const d = w.graph.data, a = d.geomOff[l], n = d.geomOff[l + 1] - a; if (n < 2) return 0;
  const X = (i: number) => d.geom[(a + i) * 2], Y = (i: number) => d.geom[(a + i) * 2 + 1], hw = width / 2;
  const L: number[] = [], R: number[] = [], S: number[] = []; let s = 0;
  for (let i = 0; i < n; i++) {
    let ax = 0, ay = 0, bx = 0, by = 0;
    if (i > 0) { const q = Math.hypot(X(i) - X(i - 1), Y(i) - Y(i - 1)) || 1; ax = (X(i) - X(i - 1)) / q; ay = (Y(i) - Y(i - 1)) / q; s += q; }
    if (i < n - 1) { const q = Math.hypot(X(i + 1) - X(i), Y(i + 1) - Y(i)) || 1; bx = (X(i + 1) - X(i)) / q; by = (Y(i + 1) - Y(i)) / q; }
    let tx = ax + bx, ty = ay + by; const q = Math.hypot(tx, ty) || 1; tx /= q; ty /= q;
    const m = i > 0 && i < n - 1 ? Math.min(1.6, 1 / Math.max(0.3, tx * bx + ty * by)) : 1, o = i === 0 ? -ext : i === n - 1 ? ext : 0;
    const x = X(i) + tx * o, y = Y(i) + ty * o;
    L.push(x - ty * hw * m, y + tx * hw * m); R.push(x + ty * hw * m, y - tx * hw * m); S.push(s + o);
  }
  for (let i = 0; i < n - 1; i++) {
    const j = i + 1, P = (A: number[], k: number) => pos.push(A[k * 2], 0, -A[k * 2 + 1]);
    P(R, i); P(R, j); P(L, j); P(R, i); P(L, j); P(L, i);
    uv?.push(S[i], -hw, S[j], -hw, S[j], hw, S[i], -hw, S[j], hw, S[i], hw);
  }
  return (n - 1) * 6;
}
