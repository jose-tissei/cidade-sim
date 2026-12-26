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

const ASPHALT = new THREE.Color('#5b5d61'), CLOSED = new THREE.Color('#ff2d55');
const JAM = ['', '#8fbf4f', '#f2d544', '#f28a2e', '#e63946', '#8b0a1a'].map((h) => (h ? new THREE.Color(h) : ASPHALT));

/** Malha de todas as vias; só reescreve a cor dos links cujo nível de congestionamento mudou. */
export class RoadMesh {
  readonly mesh: THREE.Mesh;
  private start: Uint32Array; private level: Int8Array; private col: THREE.BufferAttribute;
  constructor(private w: World) {
    const pos: number[] = [], uv: number[] = [], info: number[] = [], g = w.graph; this.start = new Uint32Array(g.nL + 1); this.level = new Int8Array(g.nL).fill(-1);
    // vias menores primeiro: avenidas ficam por cima nos cruzamentos. start[] segue a ordem de emissão.
    this.order = Array.from({ length: g.nL }, (_, i) => i).sort((a, b) => g.data.cls[b] - g.data.cls[a]);
    this.order.forEach((l, k) => {
      const wd = linkWidth(w, l), n = ribbon(w, l, wd, pos, uv), two = g.linkBwd[l] >= 0 ? 1 : 0, mark = g.data.cls[l] <= 4 ? 1 : 0;
      for (let i = 0; i < n; i++) info.push(wd / 2, two + mark * 2);
      this.start[k + 1] = this.start[k] + n;
    });
    const geo = finish(new Float32Array(pos), new Float32Array(pos.length).fill(0.1));
    geo.setAttribute('uv', new THREE.BufferAttribute(new Float32Array(uv), 2)); geo.setAttribute('aRoad', new THREE.BufferAttribute(new Float32Array(info), 2));
    this.col = geo.getAttribute('color') as THREE.BufferAttribute;
    const m = flatMat({ vertexColors: true });
    m.onBeforeCompile = (s) => { // faixas pintadas
      s.vertexShader = 'attribute vec2 aRoad;\nvarying vec2 vRoad;\nvarying vec2 vM;\n' + s.vertexShader.replace('#include <begin_vertex>', '#include <begin_vertex>\nvRoad = aRoad; vM = uv;');
      s.fragmentShader = 'varying vec2 vRoad;\nvarying vec2 vM;\n' + s.fragmentShader.replace('#include <color_fragment>', `#include <color_fragment>
        { float two = mod(vRoad.y, 2.0), mk = step(1.5, vRoad.y), aw = max(fwidth(vM.y), 1e-4), lod = 1.0 - smoothstep(0.25, 0.7, aw);
          float edge = vRoad.x - abs(vM.y);
          diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.42, 0.41, 0.38), (1.0 - smoothstep(0.35, 0.35 + aw, edge)) * lod);
          if (mk > 0.5 && lod > 0.0) {
            float dash = step(fract(vM.x / 9.0), 0.45), y = vM.y + (two > 0.5 ? 0.0 : vRoad.x - 0.7);
            float q = abs(fract(y / ${LANE.toFixed(1)} + 0.5) - 0.5) * ${LANE.toFixed(1)}, ln = (1.0 - smoothstep(0.07, 0.07 + aw, q)) * step(1.6, edge);
            float ctr = two > 0.5 ? 1.0 - step(1.0, abs(vM.y)) : 0.0;
            diffuseColor.rgb = mix(diffuseColor.rgb, mix(vec3(0.75), vec3(0.75, 0.5, 0.05), ctr), ln * max(dash, ctr) * lod * 0.8);
          } }`);
    };
    this.mesh = new THREE.Mesh(geo, m); this.mesh.renderOrder = -60; this.mesh.receiveShadow = true; this.mesh.frustumCulled = false;
  }
  private order: number[];
  update(showTraffic: boolean) {
    const g = this.w.graph, C = this.w.traffic.congestion, A = this.col.array as Float32Array;
    let lo = 1e9, hi = -1;
    for (let k = 0; k < g.nL; k++) {
      const l = this.order[k], f = g.linkFwd[l], r = g.linkBwd[l], c = Math.max(C[f], r >= 0 ? C[r] : 0);
      const b = g.closed[f] ? 6 : !showTraffic || c < 0.12 ? 0 : c < 0.25 ? 1 : c < 0.4 ? 2 : c < 0.6 ? 3 : c < 0.8 ? 4 : 5;
      if (b === this.level[k]) continue;
      this.level[k] = b; const q = b === 6 ? CLOSED : JAM[b], s = this.start[k], e = this.start[k + 1];
      for (let i = s; i < e; i++) { A[i * 3] = q.r; A[i * 3 + 1] = q.g; A[i * 3 + 2] = q.b; }
      if (s < lo) lo = s; if (e > hi) hi = e;
    }
    if (hi >= 0) { this.col.clearUpdateRanges(); this.col.addUpdateRange(lo * 3, (hi - lo) * 3); this.col.needsUpdate = true; }
  }
}
