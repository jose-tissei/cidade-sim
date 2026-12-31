import * as THREE from 'three';
import type { LanduseData, ZoningData } from '../geo/types.ts';
import { ZONE_COLOR } from '../render/state.ts';

/** Mapa limpo da vista de longe: chão claro, zoneamento oficial em cores chapadas, divisas e água. Fica entre o chão "real" e as ruas; `show` mistura os dois. */
export class ZoneMap {
  readonly group = new THREE.Group(); private mats: { m: THREE.MeshBasicMaterial | THREE.LineBasicMaterial; day: THREE.Color; night: THREE.Color }[] = []; private key = ''; private lines!: THREE.Object3D;
  constructor(Z: ZoningData, L: LanduseData) {
    const add = (g: THREE.BufferGeometry, order: number, day: string, night: string, line = false) => {
      const o = { blending: THREE.CustomBlending, depthWrite: false, /* mistura sem ser "transparent": esses são desenhados por último e cobririam as ruas */ fog: false, vertexColors: !!g.getAttribute('color') }, m = line ? new THREE.LineBasicMaterial(o) : new THREE.MeshBasicMaterial(o), x = line ? new THREE.LineSegments(g, m) : new THREE.Mesh(g, m); x.renderOrder = order; x.frustumCulled = false; this.group.add(x); this.mats.push({ m, day: new THREE.Color(day), night: new THREE.Color(night) });
    };
    const geo = (pos: number[], col?: number[]) => { const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.BufferAttribute(new Float32Array(pos), 3)); if (col) g.setAttribute('color', new THREE.BufferAttribute(new Float32Array(col), 3)); return g; };
    add(new THREE.PlaneGeometry(9e4, 9e4).rotateX(-Math.PI / 2), -79, '#f4f1ea', '#1b1430');
    const pos: number[] = [], col: number[] = [], seg: number[] = [], ringOf = (off: number[], ring: number[], r: number) => { const P: THREE.Vector2[] = []; for (let i = off[r]; i < off[r + 1]; i++) P.push(new THREE.Vector2(ring[i * 2], ring[i * 2 + 1])); return P; };
    let r = 0; Z.cls.forEach((k, p) => {
      const R = Array.from({ length: Z.rings[p] }, () => ringOf(Z.off, Z.ring, r++)), c = new THREE.Color(ZONE_COLOR[k]);
      R.forEach((q, i) => { if (THREE.ShapeUtils.isClockWise(q) !== i > 0) q.reverse(); q.forEach((a, j) => { const b = q[(j + 1) % q.length]; seg.push(a.x, 0, -a.y, b.x, 0, -b.y); }); });
      const V = R.flat(); for (const t of THREE.ShapeUtils.triangulateShape(R[0], R.slice(1))) for (const v of t) { pos.push(V[v].x, 0, -V[v].y); col.push(c.r, c.g, c.b); }
    });
    add(geo(pos, col), -78, '#ffffff', '#9a8f94'); add(geo(seg), -77, '#ffffff', '#1b1430', true); this.lines = this.group.children[this.group.children.length - 1];
    const w: number[] = []; L.kind.forEach((k, i) => { if (!/water|reservoir/.test(k)) return; const q = ringOf(L.off, L.ring, i); if (q.length > 3 && q[0].equals(q[q.length - 1])) q.pop(); if (q.length < 3) return; if (THREE.ShapeUtils.isClockWise(q)) q.reverse(); for (const t of THREE.ShapeUtils.triangulateShape(q, [])) for (const v of t) w.push(q[v].x, 0, -q[v].y); });
    add(geo(w), -76, '#2f86d6', '#1f4f8f');
  }
  /** a: 0 = some, 1 = cobre o chão */
  show(a: number, night: number, k: number) {
    this.group.visible = a > 0.01; this.lines.visible = k > 0.07; const key = `${a.toFixed(2)}|${night.toFixed(2)}`; if (key === this.key) return; this.key = key;
    for (const { m, day, night: n } of this.mats) { m.opacity = a; m.color.copy(day).lerp(n, night); }
  }
  dispose() { for (const o of this.group.children as THREE.Mesh[]) { o.geometry.dispose(); (o.material as THREE.Material).dispose(); } }
}
