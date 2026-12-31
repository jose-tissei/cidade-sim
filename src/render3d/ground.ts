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
/** largura do asfalto com as faixas de AGORA. Mão única de uma faixa fica estreita de propósito: antes todas tinham 8 m e pareciam ter duas. */
export function linkWidth(w: World, l: number): number {
  const g = w.graph, dirs = g.linkBwd[l] >= 0 ? 2 : 1;
  return Math.max(g.eLanes[g.linkFwd[l]] * dirs * LANE + 1.4, dirs > 1 ? 8 : 5.5);
}
