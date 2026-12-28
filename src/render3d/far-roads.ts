import * as THREE from 'three';
import type { World } from '../sim/world.ts';
import { linkWidth } from './ground.ts';
import { ROADS_K, type RoadMesh } from './roads-mesh.ts';

/** Ruas simplificadas para a vista de longe. `minor`: ruas de bairro, na largura real, no lugar da malha detalhada. Senão, vias principais: fita com largura mínima em PIXELS, na cor do trânsito, para o pico aparecer na vista da cidade toda. */
export class FarRoads {
  readonly mesh: THREE.Mesh; private links: { l: number; s: number; e: number }[] = []; private level: Int8Array; private uK = { value: 1 }; private col: THREE.BufferAttribute; private min: THREE.BufferAttribute;
  constructor(private w: World, roads: RoadMesh, private colors: THREE.Color[], private minor = false) {
    const g = w.graph, d = g.data, pos: number[] = [], nor: number[] = []; this.level = new Int8Array(g.nL).fill(-1);
    for (const l of Array.from({ length: g.nL }, (_, i) => i).filter((l) => (d.cls[l] > 4) === minor).sort((a, b) => d.cls[b] - d.cls[a])) {
      const s = pos.length / 3, hw = linkWidth(w, l) / 2, P: number[] = []; roads.ribbon(l, 2, P); // fita de 2 m: o lado é a direção para alargar
      for (let i = 0; i < P.length; i += 18) { // dois triângulos por pedaço: a0 b0 b1 | a0 b1 a1
        const v = (k: number) => [P[i + k * 3], P[i + k * 3 + 1], P[i + k * 3 + 2]], q = [v(0), v(1), v(2), v(3), v(4), v(5)], a = [(q[0][0] + q[5][0]) / 2, (q[0][2] + q[5][2]) / 2], b = [(q[1][0] + q[2][0]) / 2, (q[1][2] + q[2][2]) / 2];
        q.forEach((p, k) => { const c = k === 0 || k === 3 || k === 5 ? a : b; pos.push(c[0], p[1], c[1]); nor.push(p[0] - c[0], hw, p[2] - c[1]); });
      }
      this.links.push({ l, s, e: pos.length / 3 });
    }
    const G = new THREE.BufferGeometry(), n = pos.length / 3; G.setAttribute('position', new THREE.BufferAttribute(new Float32Array(pos), 3)); G.setAttribute('aSide', new THREE.BufferAttribute(new Float32Array(nor), 3));
    G.setAttribute('color', (this.col = new THREE.BufferAttribute(new Uint8Array(n * 4).fill(255), 4, true))); G.setAttribute('aMin', (this.min = new THREE.BufferAttribute(new Float32Array(n).fill(1), 1)));
    if (minor) { const N = new Float32Array(n * 3); for (let i = 0; i < n; i++) N[i * 3 + 1] = 1; G.setAttribute('normal', new THREE.BufferAttribute(N, 3)); }
    const m = minor ? new THREE.MeshLambertMaterial({ vertexColors: true, depthWrite: false }) : new THREE.MeshBasicMaterial({ vertexColors: true, depthWrite: false, fog: false });
    m.onBeforeCompile = (s) => { s.uniforms.uK = this.uK; s.vertexShader = 'attribute vec3 aSide;\nattribute float aMin;\nuniform float uK;\n' + s.vertexShader.replace('#include <begin_vertex>', 'vec3 transformed = position + vec3(aSide.x, 0.0, aSide.z) * max(aSide.y, aMin * 0.5 / uK);'); };
    this.mesh = new THREE.Mesh(G, m); this.mesh.renderOrder = minor ? -56 : -55; this.mesh.frustumCulled = false; this.mesh.visible = false;
  }
  update(k: number, traffic: boolean) {
    this.mesh.visible = k < (this.minor ? ROADS_K : 0.45); this.uK.value = k; if (!this.mesh.visible) return; const g = this.w.graph, C = this.w.traffic.congestion, A = this.col.array as Uint8Array, M = this.min.array as Float32Array; let dirty = false;
    for (const { l, s, e } of this.links) {
      const f = g.linkFwd[l], r = g.linkBwd[l], c = Math.max(C[f], r >= 0 ? C[r] : 0), v = g.closed[f] ? 6 : !traffic || c < 0.12 ? 0 : c < 0.25 ? 1 : c < 0.4 ? 2 : c < 0.6 ? 3 : c < 0.8 ? 4 : 5;
      if (v === this.level[l]) continue; this.level[l] = v; dirty = true; const q = this.colors[v], m = this.minor ? (v >= 3 ? 2 : 0.6) : v >= 3 ? 5 : g.data.cls[l] <= 3 ? 2.6 : 1.4; for (let i = s; i < e; i++) { A[i * 4] = q.r * 255; A[i * 4 + 1] = q.g * 255; A[i * 4 + 2] = q.b * 255; M[i] = m; }
    }
    if (dirty) this.col.needsUpdate = this.min.needsUpdate = true;
  }
  dispose() { this.mesh.geometry.dispose(); (this.mesh.material as THREE.Material).dispose(); }
}
