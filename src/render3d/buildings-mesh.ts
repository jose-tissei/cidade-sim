import * as THREE from 'three';
import type { BuildingCell } from '../predios/store.ts';

export type ColorMode = 'realista' | 'uso' | 'origem' | 'altura';
/** tipos de fachada lidos pelo shader (parte inteira do atributo aFac) */
const F = { NONE: 0, HOUSE: 1, TOWER: 2, SHED: 3, SHOP: 4 };

const lin = (hex: string): [number, number, number] => { const c = new THREE.Color(hex); return [c.r, c.g, c.b]; };
const WALL = ['#e9e4d8', '#ddd3c0', '#f1eee6', '#d9c7a8', '#cfd3d2', '#e3cdb8', '#c9bda6', '#efe2c6'].map(lin);
const TOWER = ['#e6e4df', '#d6cfc3', '#c9ccd0', '#efece4', '#b9a48c', '#d8d9d6', '#a9b1b8'].map(lin);
const SHEDW = ['#c7c9c8', '#b7bcc0', '#d6d4cc', '#aab6bd'].map(lin);
const CLAY = ['#a5583a', '#b4674a', '#94492f', '#9c5b41', '#b87755'].map(lin);
const FIBRO = ['#9b9a94', '#8a8a86', '#aaa79e', '#b9b6ad'].map(lin);
const METAL = ['#c4c9cc', '#d3d6d6', '#a9b3b9', '#dcdcd6'].map(lin);
const SLAB = ['#a8a59d', '#b8b4aa', '#98968f'].map(lin);
export const USE_HEX = ['#e8c77a', '#5b8def', '#f08a3c', '#a06bd0', '#38b2ac', '#ef5b6a', '#d6d05a', '#8b93a1'];
export const ORIGIN_HEX = ['#3fbf7f', '#4da3ff', '#f2b544', '#e0566a'];
const USEC = USE_HEX.map(lin), ORIG = ORIGIN_HEX.map(lin);

const rnd = (a: number, b: number) => { let h = Math.imul(a + 1, 374761393) ^ Math.imul(b + 7, 668265263); h = Math.imul(h ^ (h >>> 13), 1274126177); return ((h ^ (h >>> 16)) >>> 0) / 4294967296; };

class Buf {
  pos: Float32Array; col: Uint8Array; nor: Int8Array; uv: Float32Array; fac: Float32Array; n = 0;
  constructor(cap: number) { this.pos = new Float32Array(cap * 3); this.col = new Uint8Array(cap * 3); this.nor = new Int8Array(cap * 3); this.uv = new Float32Array(cap * 2); this.fac = new Float32Array(cap); }
  v(x: number, y: number, z: number, nx: number, ny: number, nz: number, c: number[], u: number, w: number, f: number) {
    const i = this.n++;
    if (i >= this.fac.length) this.grow();
    this.pos[i * 3] = x; this.pos[i * 3 + 1] = z; this.pos[i * 3 + 2] = -y;
    this.nor[i * 3] = nx * 127; this.nor[i * 3 + 1] = nz * 127; this.nor[i * 3 + 2] = -ny * 127;
    this.col[i * 3] = c[0] * 255; this.col[i * 3 + 1] = c[1] * 255; this.col[i * 3 + 2] = c[2] * 255;
    this.uv[i * 2] = u; this.uv[i * 2 + 1] = w; this.fac[i] = f;
  }
  private grow() {
    const g = <T extends Float32Array | Uint8Array | Int8Array>(a: T): T => { const b = new (a.constructor as any)(a.length * 2); b.set(a); return b; };
    this.pos = g(this.pos); this.col = g(this.col); this.nor = g(this.nor); this.uv = g(this.uv); this.fac = g(this.fac);
  }
  geometry() {
    const g = new THREE.BufferGeometry(), n = this.n;
    g.setAttribute('position', new THREE.BufferAttribute(this.pos.slice(0, n * 3), 3));
    g.setAttribute('normal', new THREE.BufferAttribute(this.nor.slice(0, n * 3), 3, true));
    g.setAttribute('color', new THREE.BufferAttribute(this.col.slice(0, n * 3), 3, true));
    g.setAttribute('uv', new THREE.BufferAttribute(this.uv.slice(0, n * 2), 2));
    g.setAttribute('aFac', new THREE.BufferAttribute(this.fac.slice(0, n), 1));
    g.computeBoundingSphere();
    return g;
  }
}

/** retângulo mínimo alinhado a uma aresta: centro, eixo maior, meias-medidas */
function minRect(R: Float32Array, a: number, b: number) {
  let best = 1e18, o = { cx: 0, cy: 0, ux: 1, uy: 0, hl: 0, hw: 0, area: 1 };
  for (let i = a, j = b - 1; i < b; j = i++) {
    let dx = R[i * 2] - R[j * 2], dy = R[i * 2 + 1] - R[j * 2 + 1]; const L = Math.hypot(dx, dy); if (L < 0.5) continue; dx /= L; dy /= L;
    let u0 = 1e9, u1 = -1e9, v0 = 1e9, v1 = -1e9;
    for (let k = a; k < b; k++) { const u = R[k * 2] * dx + R[k * 2 + 1] * dy, v = -R[k * 2] * dy + R[k * 2 + 1] * dx; if (u < u0) u0 = u; if (u > u1) u1 = u; if (v < v0) v0 = v; if (v > v1) v1 = v; }
    const A = (u1 - u0) * (v1 - v0);
    if (A < best) { best = A; const cu = (u0 + u1) / 2, cv = (v0 + v1) / 2, l = (u1 - u0) / 2, w = (v1 - v0) / 2; const sw = w > l; o = { cx: cu * dx - cv * dy, cy: cu * dy + cv * dx, ux: sw ? -dy : dx, uy: sw ? dx : dy, hl: Math.max(l, w), hw: Math.min(l, w), area: A }; }
  }
  return o;
}

/** Monta uma célula num único mesh. `skip` = prédios com modelo próprio (marcos). `paint` = cor da parede de escolas, postos e afins. `lite` = visto de longe: casas viram só telhado, prédios perdem os detalhes do topo e os anexos pequenos somem. */
export function buildCellGeometry(c: BuildingCell, mode: ColorMode, skip: Set<number>, lite = false, paint?: Map<number, number[]>): THREE.BufferGeometry {
  const B = new Buf(Math.max(600, c.n * (lite ? 24 : 60))), R = c.ring;
  const seedCell = (c.cx * 7 + c.cy * 13) | 0;
  for (let b = 0; b < c.n; b++) {
    if (skip.has(b)) continue;
    const a = c.off[b], e = c.off[b + 1], h = c.height[b], use = c.use[b], r1 = rnd(seedCell, b), r2 = rnd(b, seedCell);
    let area = 0; for (let i = a, j = e - 1; i < e; j = i++) area += R[j * 2] * R[i * 2 + 1] - R[i * 2] * R[j * 2 + 1]; area = Math.abs(area) / 2; if (lite && area < 22) continue;
    const tower = h >= 12, shed = !tower && (use === 3 || area > 700), shop = !tower && !shed && use === 2;
    const facade = tower ? F.TOWER : shed ? F.SHED : shop ? F.SHOP : F.HOUSE;
    const pickc = (p: number[][], r: number) => p[Math.floor(r * p.length)];
    let wall = tower ? pickc(TOWER, r1) : shed ? pickc(SHEDW, r1) : pickc(WALL, r1);
    const mr = minRect(R, a, e);
    const pitched = !tower && !shed && area > 18 && area < 420 && h < 9 && area / mr.area > 0.8 && mr.hw > 1.5;
    let roof = tower ? pickc(SLAB, r2) : shed ? pickc(METAL, r2) : pitched ? (r2 < 0.68 ? pickc(CLAY, r1) : pickc(FIBRO, r1)) : pickc(r2 < 0.35 ? CLAY : FIBRO, r1);
    if (mode !== 'realista') {
      const k = mode === 'uso' ? USEC[use] : mode === 'origem' ? ORIG[c.heightSrc[b]] : null;
      const t = Math.min(1, Math.log2(Math.max(1, h / 3)) / 4.6);
      const col = k ?? [0.03 + 0.95 * t, 0.12 + 0.55 * Math.sin(Math.PI * Math.min(1, t * 1.15)), 0.35 * (1 - t) + 0.05];
      wall = col; roof = col.map((v) => Math.min(1, v * 1.15));
    }
    if (mode === 'realista') wall = paint?.get(b) ?? wall;
    const fac = facade + r1 * 0.98, eave = pitched ? Math.max(2.4, h - Math.min(1.8, mr.hw * 0.4)) : h;
    // paredes
    let u = 0;
    if (!lite || h >= 8) for (let i = a; i < e; i++) {
      const j = i + 1 === e ? a : i + 1, x0 = R[i * 2], y0 = R[i * 2 + 1], x1 = R[j * 2], y1 = R[j * 2 + 1], L = Math.hypot(x1 - x0, y1 - y0); if (L < 0.05) continue;
      const nx = (y1 - y0) / L, ny = -(x1 - x0) / L, f = L < 1.6 ? 0 : fac, u1 = u + L;
      B.v(x0, y0, 0, nx, ny, 0, wall, u, 0, f); B.v(x1, y1, 0, nx, ny, 0, wall, u1, 0, f); B.v(x1, y1, eave, nx, ny, 0, wall, u1, eave, f);
      B.v(x0, y0, 0, nx, ny, 0, wall, u, 0, f); B.v(x1, y1, eave, nx, ny, 0, wall, u1, eave, f); B.v(x0, y0, eave, nx, ny, 0, wall, u, eave, f);
      u = u1;
    }
    if (pitched) { // telhado de quatro águas sobre o retângulo mínimo, com beiral
      const ov = 0.45, hl = mr.hl + ov, hw = mr.hw + ov, top = h + 0.2, rl = Math.max(0, hl - hw), vx = -mr.uy, vy = mr.ux;
      const P = (l: number, w: number): [number, number] => [mr.cx + mr.ux * l + vx * w, mr.cy + mr.uy * l + vy * w];
      const c0 = P(-hl, -hw), c1 = P(hl, -hw), c2 = P(hl, hw), c3 = P(-hl, hw), r0 = P(-rl, 0), r3 = P(rl, 0);
      const s = Math.hypot(top - eave, hw), up = hw / s, out = (top - eave) / s, ev = eave - 0.1;
      const T = (p: number[], q: number[], o: number[], zq: number, zo: number, nx: number, ny: number) => { B.v(p[0], p[1], ev, nx * out, ny * out, up, roof, 0, 0, 0); B.v(q[0], q[1], zq, nx * out, ny * out, up, roof, 0, 0, 0); B.v(o[0], o[1], zo, nx * out, ny * out, up, roof, 0, 0, 0); };
      T(c0, c1, r3, ev, top, -vx, -vy); T(c0, r3, r0, top, top, -vx, -vy);
      T(c2, c3, r0, ev, top, vx, vy); T(c2, r0, r3, top, top, vx, vy);
      T(c1, c2, r3, ev, top, mr.ux, mr.uy); T(c3, c0, r0, ev, top, -mr.ux, -mr.uy);
    } else if (lite && h < 8 && area / mr.area > 0.75) { // telhado plano: um retângulo
      const vx = -mr.uy, vy = mr.ux; for (const [l, t] of [[-1, -1], [1, -1], [1, 1], [-1, -1], [1, 1], [-1, 1]]) B.v(mr.cx + mr.ux * mr.hl * l + vx * mr.hw * t, mr.cy + mr.uy * mr.hl * l + vy * mr.hw * t, h, 0, 0, 1, roof, 0, 0, 0);
    } else {
      const pts: THREE.Vector2[] = []; for (let i = a; i < e; i++) pts.push(new THREE.Vector2(R[i * 2], R[i * 2 + 1]));
      for (const t of THREE.ShapeUtils.triangulateShape(pts, [])) for (const i of t) B.v(pts[i].x, pts[i].y, h, 0, 0, 1, roof, 0, 0, 0);
      if (!lite && tower && area > 90) { // casa de máquinas / caixa d'água
        const l = mr.hl * 0.28, w = mr.hw * 0.4, z = h + 3.2, vx = -mr.uy, vy = mr.ux;
        const q = [[-l, -w], [l, -w], [l, w], [-l, w]].map(([s, t]) => [mr.cx + mr.ux * s + vx * t, mr.cy + mr.uy * s + vy * t]);
        for (let i = 0; i < 4; i++) { const p = q[i], o = q[(i + 1) % 4], L = Math.hypot(o[0] - p[0], o[1] - p[1]) || 1, nx = (o[1] - p[1]) / L, ny = -(o[0] - p[0]) / L;
          for (const [g, zz] of [[p, h], [o, h], [o, z], [p, h], [o, z], [p, z]] as [number[], number][]) B.v(g[0], g[1], zz, nx, ny, 0, wall, 0, 0, 0); }
        for (const i of [0, 1, 2, 0, 2, 3]) B.v(q[i][0], q[i][1], z, 0, 0, 1, roof, 0, 0, 0);
      }
    }
  }
  return B.geometry();
}

export interface FacadeUniforms { uNight: { value: number }; uLit: { value: number } }

/** Lambert + janelas procedurais: a posição/altura do prédio é dado; janelas, cores e telhado são ilustrativos. */
export function buildingMaterial(u: FacadeUniforms): THREE.MeshLambertMaterial {
  const m = new THREE.MeshLambertMaterial({ vertexColors: true });
  m.onBeforeCompile = (s) => {
    Object.assign(s.uniforms, u);
    // uClean: na vista de longe com zoneamento, o que é baixo afunda no mapa e só os prédios altos ficam de pé, em branco
    s.vertexShader = 'attribute float aFac;\nuniform float uClean;\nvarying float vSunk;\nvarying float vFac;\nvarying vec2 vM;\n' + s.vertexShader.replace('#include <begin_vertex>', '#include <begin_vertex>\nvFac = aFac; vM = uv; { float tall = smoothstep(9.0, 15.0, position.y); vSunk = (1.0 - tall) * step(0.5, normal.y) * uClean; transformed.y *= mix(1.0, tall, uClean); }');
    s.fragmentShader = `varying float vFac;\nvarying vec2 vM;\nuniform float uNight;\nuniform float uLit;\nuniform float uClean;\nvarying float vSunk;\nvec3 gGlow = vec3(0.0);\n` + s.fragmentShader
      .replace('#include <color_fragment>', `#include <color_fragment>
      if (vSunk > 0.97) discard;
      { float ft = floor(vFac + 0.001), sd = fract(vFac);
        if (ft > 0.5) {
          vec2 sz, lo, hi;
          if (ft < 1.5) { sz = vec2(4.2, 3.0); lo = vec2(0.33, 0.36); hi = vec2(0.67, 0.72); }
          else if (ft < 2.5) { sz = vec2(2.9 + sd, 3.0); lo = vec2(0.16, 0.3); hi = vec2(0.84, 0.82); }
          else if (ft < 3.5) { sz = vec2(6.0, 40.0); lo = vec2(0.2, 0.0); hi = vec2(0.75, 0.085); }
          else { sz = vec2(4.0, 3.4); lo = vec2(0.07, 0.04); hi = vec2(0.93, 0.76); }
          vec2 g = vM / sz, id = floor(g), f = fract(g), fw = max(fwidth(g), vec2(1e-4));
          vec2 w = smoothstep(lo - fw, lo + fw, f) * (1.0 - smoothstep(hi - fw, hi + fw, f));
          float lod = 1.0 - smoothstep(0.3, 0.8, max(fw.x, fw.y)), avg = (hi.x - lo.x) * (hi.y - lo.y);
          float win = mix(avg, w.x * w.y, lod);
          float r = fract(sin(dot(id, vec2(12.9898, 78.233)) + sd * 431.7) * 43758.5453);
          vec3 glass = ft > 2.5 && ft < 3.5 ? vec3(0.16, 0.17, 0.19) : mix(vec3(0.05, 0.08, 0.12), vec3(0.16, 0.22, 0.28), r);
          diffuseColor.rgb = mix(diffuseColor.rgb, glass, win * 0.85);
          if (ft > 1.5 && ft < 2.5) diffuseColor.rgb *= 1.0 - 0.18 * lod * (1.0 - smoothstep(0.05, 0.05 + fw.y, f.y));
          gGlow = (1.0 - uClean) * vec3(1.0, 0.66, 0.3) * win * uNight * mix(uLit, step(r, uLit), lod) * (ft > 2.5 ? 0.35 : 0.9);
        } }
      diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.93, 0.91, 0.96), uClean);`)
      .replace('#include <emissivemap_fragment>', '#include <emissivemap_fragment>\ntotalEmissiveRadiance += gGlow;');
  };
  return m;
}

/** Marco: Catedral Basílica Menor Nossa Senhora da Glória — cone de 114 m, cruz de 10 m, base de ~50 m. */
export function cathedral(): THREE.Group {
  const g = new THREE.Group(), white = new THREE.MeshLambertMaterial({ color: '#e4e2dc' }), dark = new THREE.MeshLambertMaterial({ color: '#8f97a0' });
  const prof = [[25, 0], [21.5, 10], [17.2, 25], [12.6, 45], [8.6, 68], [4.8, 92], [1.6, 111], [0, 114]].map(([r, y]) => new THREE.Vector2(r, y));
  g.add(new THREE.Mesh(new THREE.LatheGeometry(prof, 48), white));
  for (let i = 0; i < 16; i++) { // nervuras/contrafortes
    const a = (i / 16) * Math.PI * 2, rib = new THREE.Mesh(new THREE.CylinderGeometry(0.35, 1.3, 46, 5), dark);
    rib.position.set(Math.cos(a) * 19.4, 22, Math.sin(a) * 19.4); rib.rotation.set(0, -a, 0); rib.rotateZ(0.26); g.add(rib);
  }
  const v = new THREE.Mesh(new THREE.BoxGeometry(0.7, 10, 0.7), dark), h = new THREE.Mesh(new THREE.BoxGeometry(5, 0.7, 0.7), dark);
  v.position.y = 119; h.position.y = 120.5; g.add(v, h);
  g.traverse((o) => { o.castShadow = true; });
  return g;
}
