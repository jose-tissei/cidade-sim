import * as THREE from 'three';
import type { World } from '../sim/world.ts';
import { flatMat, LANE, linkWidth } from './ground.ts';

/**
 * Malha viária contínua. Cada quadra é uma fita que chega ao nó; no nó, um remendo preenche a esquina com raio de curva,
 * o lado de fora das curvas e a passagem entre larguras diferentes. Guia (meio-fio) desenhada antes de TODO o asfalto:
 * assim ela some sozinha dentro dos cruzamentos. A cor de cada ponta é a média das vias do nó: não há emenda visível.
 */
const CHUNK = 2000, CURB = 0.45, MAX_TRIM = 24;
const JAM = ['#5b5d61', '#8fbf4f', '#f2d544', '#f28a2e', '#e63946', '#8b0a1a', '#ff2d55'].map((h) => new THREE.Color(h));
const FLAG = { two: 1, mark: 2, sigA: 4, sigB: 8, stopA: 16, stopB: 32 };

interface Arm { l: number; end: 0 | 1; ang: number }
interface Pt { x: number; y: number; dx: number; dy: number }
interface Buf { pos: number[]; uv: number[]; road: number[]; along: number[]; link: number[]; node: number[]; t: number[] }
const buf = (): Buf => ({ pos: [], uv: [], road: [], along: [], link: [], node: [], t: [] });
interface Chunk { col: THREE.BufferAttribute; b: Buf; dirty: boolean }

export class RoadMesh {
  readonly group = new THREE.Group();
  /** distância (m) do nó até onde o trecho sai do cruzamento, por ponta: [link*2 + ponta] */
  readonly trim: Float32Array;
  private hw: Float32Array; private endHw: Float32Array; private chunks: Chunk[] = [];
  private level: Int8Array; private nodeCol: Float32Array; private arms: Arm[][]; private nodeDirty: Uint8Array;
  private linkAt: { c: Chunk; s: number; e: number }[][]; private nodeAt: ({ c: Chunk; s: number; e: number } | null)[];

  constructor(private w: World) {
    const g = w.graph, d = g.data, { nL, nN } = g;
    this.trim = new Float32Array(nL * 2); this.hw = new Float32Array(nL); this.endHw = new Float32Array(nL * 2);
    this.level = new Int8Array(nL).fill(-1); this.nodeCol = new Float32Array(nN * 3); this.nodeDirty = new Uint8Array(nN);
    this.linkAt = Array.from({ length: nL }, () => []); this.nodeAt = new Array(nN).fill(null);
    this.arms = Array.from({ length: nN }, () => []);
    for (let l = 0; l < nL; l++) {
      this.hw[l] = this.endHw[l * 2] = this.endHw[l * 2 + 1] = linkWidth(w, l) / 2;
      for (const end of [0, 1] as const) { const n = end ? d.b[l] : d.a[l], p = this.at(l, end, Math.min(9, g.linkPlen[l] * 0.5)); this.arms[n].push({ l, end, ang: Math.atan2(p.y - g.nodeY[n], p.x - g.nodeX[n]) }); }
    }
    for (const A of this.arms) {
      A.sort((a, b) => a.ang - b.ang);
      if (A.length === 2) { const m = (this.hw[A[0].l] + this.hw[A[1].l]) / 2; for (const a of A) this.endHw[a.l * 2 + a.end] = m; } // continuação: afunila até a largura média
    }
    for (let n = 0; n < nN; n++) if (this.arms[n].length > 2) this.patch(n, null, 0); // 1ª passada: só mede os recuos
    const curb = new Map<string, Buf>(), asph = new Map<string, Buf>();
    const get = (m: Map<string, Buf>, x: number, y: number) => { const k = `${Math.floor(x / CHUNK)}_${Math.floor(y / CHUNK)}`; let b = m.get(k); if (!b) m.set(k, (b = buf())); return b; };
    const nodeR: [number, Buf, number, number][] = [], linkR: [number, Buf, number, number][] = [];
    for (let n = 0; n < nN; n++) if (this.arms[n].length) {
      this.patch(n, get(curb, g.nodeX[n], g.nodeY[n]), CURB); const b = get(asph, g.nodeX[n], g.nodeY[n]), s = b.t.length; this.patch(n, b, 0); nodeR.push([n, b, s, b.t.length]);
    }
    // vias menores primeiro: avenidas ficam por cima
    for (const l of Array.from({ length: nL }, (_, i) => i).sort((a, b) => d.cls[b] - d.cls[a])) {
      const x = g.nodeX[d.a[l]], y = g.nodeY[d.a[l]]; this.strip(l, get(curb, x, y), CURB); const b = get(asph, x, y), s = b.t.length; this.strip(l, b, 0); linkR.push([l, b, s, b.t.length]);
    }
    const base = (b: Buf) => {
      const G = new THREE.BufferGeometry(), n = b.t.length, nor = new Float32Array(n * 3); for (let i = 0; i < n; i++) nor[i * 3 + 1] = 1;
      G.setAttribute('position', new THREE.BufferAttribute(new Float32Array(b.pos), 3)); G.setAttribute('normal', new THREE.BufferAttribute(nor, 3)); return G;
    };
    const add = (G: THREE.BufferGeometry, m: THREE.Material, order: number) => { const o = new THREE.Mesh(G, m); o.renderOrder = order; o.receiveShadow = true; this.group.add(o); };
    const cm = flatMat({ color: '#a39d90' }), am = asphaltMaterial(), of = new Map<Buf, Chunk>();
    for (const b of curb.values()) add(base(b), cm, -62);
    for (const b of asph.values()) {
      const G = base(b), col = new THREE.BufferAttribute(new Uint8Array(b.t.length * 4).fill(255), 4, true);
      G.setAttribute('color', col); G.setAttribute('aM', new THREE.BufferAttribute(new Float32Array(b.uv), 2)); G.setAttribute('aRoad', new THREE.BufferAttribute(new Float32Array(b.road), 2)); G.setAttribute('aT', new THREE.BufferAttribute(new Float32Array(b.along), 2));
      add(G, am, -60); const c = { col, b, dirty: true }; this.chunks.push(c); of.set(b, c); b.pos = b.uv = b.road = b.along = [];
    }
    for (const [n, b, s, e] of nodeR) this.nodeAt[n] = { c: of.get(b)!, s, e };
    for (const [l, b, s, e] of linkR) this.linkAt[l].push({ c: of.get(b)!, s, e });
  }

  /** ponto a `s` m da ponta `end`, com direção que se AFASTA do nó */
  private at(l: number, end: 0 | 1, s: number): Pt {
    const d = this.w.graph.data, a = d.geomOff[l], n = d.geomOff[l + 1] - a; let r = Math.max(0, s);
    for (let i = 0; i < n - 1; i++) {
      const p = a + (end ? n - 1 - i : i), q = end ? p - 1 : p + 1, x = d.geom[p * 2], y = d.geom[p * 2 + 1], ux = d.geom[q * 2] - x, uy = d.geom[q * 2 + 1] - y, L = Math.hypot(ux, uy);
      if (L > 1e-6 && (r <= L || i === n - 2)) { const f = Math.min(r, L) / L; return { x: x + ux * f, y: y + uy * f, dx: ux / L, dy: uy / L }; }
      r -= L;
    }
    return { x: d.geom[a * 2], y: d.geom[a * 2 + 1], dx: 1, dy: 0 };
  }
  private blend(l: number) { return Math.min(14, this.w.graph.linkPlen[l] * 0.35); }
  /** meia-largura a s m da ponta: afunila perto de nós que só emendam duas vias */
  private half(l: number, end: 0 | 1, s: number) { const f = Math.min(1, s / Math.max(0.1, this.blend(l))), k = f * f * (3 - 2 * f), e = this.endHw[l * 2 + end]; return e + (this.hw[l] - e) * k; }
  /** borda esquerda (+1) ou direita (−1) de quem sai do nó */
  private edge(a: Arm, s: number, side: 1 | -1, grow: number): [number, number] { const p = this.at(a.l, a.end, s), h = (this.half(a.l, a.end, s) + grow) * side; return [p.x - p.dy * h, p.y + p.dx * h]; }
  /** 0 = cor do nó (em todo o miolo do cruzamento), 1 = cor do trecho; s medido a partir da ponta `end` */
  private mix(l: number, end: 0 | 1, s: number) {
    const L = this.w.graph.linkPlen[l], free = L - this.trim[l * 2] - this.trim[l * 2 + 1];
    return free <= 0 ? 0 : Math.max(0, Math.min(1, (s - this.trim[l * 2 + end]) / Math.min(16, free * 0.45))) * Math.min(1, free / 20);
  }

  private patch(n: number, b: Buf | null, grow: number) {
    const g = this.w.graph, A = this.arms[n], N = A.length, X = g.nodeX[n], Y = g.nodeY[n];
    const fan = (P: [number, number][], T: [number, number][]) => { // T: [link, mistura] por ponto
      if (b) for (let i = 0; i + 1 < P.length; i++) {
        if ((P[i][0] - X) * (P[i + 1][1] - Y) - (P[i][1] - Y) * (P[i + 1][0] - X) < 1e-3) continue;
        b.pos.push(X, 0, -Y, P[i][0], 0, -P[i][1], P[i + 1][0], 0, -P[i + 1][1]);
        b.link.push(T[i][0], T[i][0], T[i + 1][0]); b.t.push(0, T[i][1], T[i + 1][1]); b.node.push(n, n, n);
        for (let k = 0; k < 3; k++) { b.uv.push(0, 0); b.road.push(99, 0); b.along.push(-1, -1); }
      }
    };
    for (let k = 0; k < N; k++) {
      const i = A[k], j = A[(k + 1) % N], th = N === 1 ? Math.PI * 2 : (((j.ang - i.ang) % (Math.PI * 2)) + Math.PI * 2) % (Math.PI * 2) || Math.PI * 2;
      const wi = this.endHw[i.l * 2 + i.end] + grow, wj = this.endHw[j.l * 2 + j.end] + grow, li = g.linkPlen[i.l] * 0.5, lj = g.linkPlen[j.l] * 0.5;
      if (th < Math.PI * 0.92) { // esquina: interseção das bordas + raio de curva
        const sn = Math.sin(th), cs = Math.cos(th), di = (wj + wi * cs) / sn, dj = (wi + wj * cs) / sn;
        const big = Math.min(g.data.cls[i.l], g.data.cls[j.l]) <= 4 && Math.max(g.data.cls[i.l], g.data.cls[j.l]) <= 5, r = (big ? 8 : 5) - grow;
        const t = Math.min(10, r / Math.tan(th / 2), li - di, lj - dj);
        if (!b && N > 2) { this.grow(i, Math.min(li, di + Math.max(0, t))); this.grow(j, Math.min(lj, dj + Math.max(0, t))); }
        if (di < 0 || dj < 0 || t < 0.4) continue; // agudo demais ou trecho curto: as próprias fitas se cobrem
        const p = this.edge(i, di + t, 1, grow), q = this.edge(j, dj + t, -1, grow), c0 = this.edge(i, di, 1, grow), c1 = this.edge(j, dj, -1, grow), c = [(c0[0] + c1[0]) / 2, (c0[1] + c1[1]) / 2];
        const S = big ? 6 : 4, P: [number, number][] = [], T: [number, number][] = [], mi = this.mix(i.l, i.end, di + t), mj = this.mix(j.l, j.end, dj + t);
        for (let s = 0; s <= S; s++) { const u = s / S, v = 1 - u; P.push([v * v * p[0] + 2 * u * v * c[0] + u * u * q[0], v * v * p[1] + 2 * u * v * c[1] + u * u * q[1]]); T.push(u < 0.5 ? [i.l, mi * (1 - 2 * u)] : [j.l, mj * (2 * u - 1)]); }
        fan(P, T);
      } else if (th <= Math.PI * 1.08) { // quase reto: rampa entre larguras diferentes
        const s = Math.min(20, Math.abs(wi - wj) * 5, wi > wj ? lj : li);
        if (wi >= wj) fan([this.edge(i, 0, 1, grow), this.edge(j, s, -1, grow)], [[i.l, 0], [j.l, this.mix(j.l, j.end, s)]]); else fan([this.edge(i, s, 1, grow), this.edge(j, 0, -1, grow)], [[i.l, this.mix(i.l, i.end, s)], [j.l, 0]]);
      } else { // lado de fora da curva (ou fim de rua): arco
        const a0 = i.ang + Math.PI / 2, sw = th - Math.PI, S = Math.max(2, Math.ceil(sw / 0.4)), P: [number, number][] = [this.edge(i, 0, 1, grow)], T: [number, number][] = [[i.l, 0]];
        for (let s = 1; s < S; s++) { const u = s / S, a = a0 + sw * u, r = wi + (wj - wi) * u; P.push([X + Math.cos(a) * r, Y + Math.sin(a) * r]); T.push([i.l, 0]); }
        P.push(this.edge(j, 0, -1, grow)); T.push([j.l, 0]); fan(P, T);
      }
    }
  }
  private grow(a: Arm, d: number) { const k = a.l * 2 + a.end; this.trim[k] = Math.max(this.trim[k], Math.min(MAX_TRIM, d)); }

  private strip(l: number, b: Buf, grow: number) {
    const g = this.w.graph, d = g.data, o = d.geomOff[l], n = d.geomOff[l + 1] - o, L = g.linkPlen[l]; if (n < 2 || L < 0.2) return;
    const N = this.w.traffic.nodes, f = g.linkFwd[l], r = g.linkBwd[l], B = this.blend(l);
    let flags = (r >= 0 ? FLAG.two : 0) + (d.cls[l] <= 4 ? FLAG.mark : 0);
    if (this.arms[d.b[l]].length > 2) { if (N.sig[f] >= 0) flags += FLAG.sigB; else if (N.yields(f) && !N.inner[f]) flags += FLAG.stopB; }
    if (r >= 0 && this.arms[d.a[l]].length > 2) { if (N.sig[r] >= 0) flags += FLAG.sigA; else if (N.yields(r) && !N.inner[r]) flags += FLAG.stopA; }
    // estações: vértices da via + pontos da transição de largura e cor
    const st: { s: number; v: number }[] = []; let s = 0;
    for (let i = 0; i < n; i++) { if (i) s += Math.hypot(d.geom[(o + i) * 2] - d.geom[(o + i - 1) * 2], d.geom[(o + i) * 2 + 1] - d.geom[(o + i - 1) * 2 + 1]); st.push({ s: Math.min(s, L), v: i }); }
    const taper = this.endHw[l * 2] !== this.hw[l] || this.endHw[l * 2 + 1] !== this.hw[l];
    const ta = this.trim[l * 2], tb = this.trim[l * 2 + 1], free = L - ta - tb, cb = Math.min(16, free * 0.45);
    const cuts = free > 0 && !grow ? [ta, ta + cb, L - tb - cb, L - tb] : []; if (taper) cuts.push(B / 3, (2 * B) / 3, B, L - B, L - (2 * B) / 3, L - B / 3);
    for (const q of cuts) if (q > 0.3 && q < L - 0.3 && !st.some((x) => Math.abs(x.s - q) < 0.3)) st.push({ s: q, v: -1 });
    st.sort((a, c) => a.s - c.s);
    const R: number[] = [], Q: number[] = [], H: number[] = [], M: number[] = [];
    for (const { s, v } of st) {
      const h = (s < L / 2 ? this.half(l, 0, s) : this.half(l, 1, L - s)) + grow, p = this.at(l, 0, s); let nx = -p.dy, ny = p.dx, m = 1;
      if (v > 0 && v < n - 1) { // mitra no vértice
        const x = d.geom[(o + v) * 2], y = d.geom[(o + v) * 2 + 1], ax = x - d.geom[(o + v - 1) * 2], ay = y - d.geom[(o + v - 1) * 2 + 1], bx = d.geom[(o + v + 1) * 2] - x, by = d.geom[(o + v + 1) * 2 + 1] - y, la = Math.hypot(ax, ay) || 1, lb = Math.hypot(bx, by) || 1;
        let tx = ax / la + bx / lb, ty = ay / la + by / lb; const q = Math.hypot(tx, ty) || 1; tx /= q; ty /= q; m = Math.min(1.6, 1 / Math.max(0.3, (tx * bx + ty * by) / lb)); nx = -ty; ny = tx; p.x = x; p.y = y;
      }
      R.push(p.x - nx * h * m, p.y - ny * h * m); Q.push(p.x + nx * h * m, p.y + ny * h * m); H.push(h); M.push(Math.min(this.mix(l, 0, s), this.mix(l, 1, L - s)));
    }
    for (let i = 0; i + 1 < st.length; i++) for (const [k, side] of [[i, -1], [i + 1, -1], [i + 1, 1], [i, -1], [i + 1, 1], [i, 1]]) {
      const E = side < 0 ? R : Q, s = st[k].s; b.pos.push(E[k * 2], 0, -E[k * 2 + 1]); b.link.push(l); b.t.push(M[k]); b.node.push(s < L / 2 ? d.a[l] : d.b[l]);
      if (!grow) { b.uv.push(s, H[k] * side); b.road.push(H[k], flags); b.along.push(s - ta, L - tb - s); }
    }
  }

  /** onde quem chega pela aresta `e` para (m antes do nó) */
  stopDist(e: number): number {
    const g = this.w.graph, l = g.eLink[e], t = this.trim[l * 2 + (g.eRev[e] ? 0 : 1)];
    return Math.min(g.linkPlen[l] * 0.6, t + (this.w.traffic.nodes.sig[e] >= 0 ? 5.4 : 1.2));
  }

  /** recolore só os trechos cujo nível mudou e as vias que encostam neles */
  update(showTraffic: boolean) {
    const g = this.w.graph, d = g.data, C = this.w.traffic.congestion, touched = new Set<number>(), nodes: number[] = [];
    for (let l = 0; l < g.nL; l++) {
      const f = g.linkFwd[l], r = g.linkBwd[l], c = Math.max(C[f], r >= 0 ? C[r] : 0);
      const v = g.closed[f] ? 6 : !showTraffic || c < 0.12 ? 0 : c < 0.25 ? 1 : c < 0.4 ? 2 : c < 0.6 ? 3 : c < 0.8 ? 4 : 5;
      if (v === this.level[l]) continue; this.level[l] = v;
      for (const n of [d.a[l], d.b[l]]) if (!this.nodeDirty[n]) { this.nodeDirty[n] = 1; nodes.push(n); }
    }
    if (!nodes.length) return;
    for (const n of nodes) {
      let R = 0, G = 0, B = 0, W = 0; this.nodeDirty[n] = 0;
      for (const a of this.arms[n]) { const c = JAM[this.level[a.l]], w = this.hw[a.l] ** 2; R += c.r * w; G += c.g * w; B += c.b * w; W += w; touched.add(a.l); }
      this.nodeCol[n * 3] = R / W; this.nodeCol[n * 3 + 1] = G / W; this.nodeCol[n * 3 + 2] = B / W;
    }
    for (const n of nodes) { const p = this.nodeAt[n]; if (p) this.paint(p); }
    for (const l of touched) for (const p of this.linkAt[l]) this.paint(p);
    for (const c of this.chunks) if (c.dirty) { c.dirty = false; c.col.needsUpdate = true; }
  }
  private paint({ c, s, e }: { c: Chunk; s: number; e: number }) {
    const A = c.col.array as Uint8Array, { t, link, node } = c.b, K = this.nodeCol; c.dirty = true;
    for (let i = s; i < e; i++) { const q = JAM[Math.max(0, this.level[link[i]])], f = t[i], n = node[i] * 3; A[i * 4] = (K[n] + (q.r - K[n]) * f) * 255 + 0.5; A[i * 4 + 1] = (K[n + 1] + (q.g - K[n + 1]) * f) * 255 + 0.5; A[i * 4 + 2] = (K[n + 2] + (q.b - K[n + 2]) * f) * 255 + 0.5; }
  }
  dispose() { for (const m of this.group.children as THREE.Mesh[]) m.geometry.dispose(); }
}

/** faixas, linha de retenção e faixa de pedestres; tudo some de longe para não cintilar */
function asphaltMaterial() {
  const m = flatMat({ vertexColors: true });
  m.onBeforeCompile = (s) => {
    s.vertexShader = 'attribute vec2 aM;\nattribute vec2 aRoad;\nattribute vec2 aT;\nvarying vec2 vRoad;\nvarying vec2 vM;\nvarying vec2 vT;\n' + s.vertexShader.replace('#include <begin_vertex>', '#include <begin_vertex>\nvRoad = aRoad; vM = aM; vT = aT;');
    s.fragmentShader = `varying vec2 vRoad;\nvarying vec2 vM;\nvarying vec2 vT;
      float bit(float f, float b) { return step(0.5, mod(floor(f / b + 0.01), 2.0)); }
      float band(float x, float a, float b, float w) { return smoothstep(a - w, a + w, x) * (1.0 - smoothstep(b - w, b + w, x)); }\n` + s.fragmentShader.replace('#include <color_fragment>', `#include <color_fragment>
      { float f = floor(vRoad.y + 0.5), two = bit(f, 1.0), mk = bit(f, 2.0), sA = bit(f, 4.0), sB = bit(f, 8.0), pA = bit(f, 16.0), pB = bit(f, 32.0);
        float aw = max(fwidth(vM.y), 1e-4), al = max(fwidth(vM.x), 1e-4), lod = 1.0 - smoothstep(0.25, 0.7, max(aw, al * 0.6)), edge = vRoad.x - abs(vM.y);
        if (lod > 0.0 && vT.x > 0.0 && vT.y > 0.0) {
          float w = al * 0.5, in_ = smoothstep(0.25, 0.25 + aw, edge), paint = 0.0;
          // mão dupla: a retenção ocupa só a metade de quem chega (direita)
          float rB = two > 0.5 ? step(vM.y, 0.0) : 1.0, rA = step(0.0, vM.y);
          float zebra = smoothstep(0.25, 0.25 + aw, abs(fract(vM.y / 1.1) - 0.5) * 1.1) * smoothstep(0.5, 0.5 + aw, edge);
          paint = max(paint, sB * max(band(vT.y, 0.8, 3.6, w) * zebra, band(vT.y, 4.6, 5.0, w) * rB * in_));
          paint = max(paint, sA * max(band(vT.x, 0.8, 3.6, w) * zebra, band(vT.x, 4.6, 5.0, w) * rA * in_));
          paint = max(paint, pB * band(vT.y, 0.4, 0.8, w) * rB * in_);
          paint = max(paint, pA * band(vT.x, 0.4, 0.8, w) * rA * in_);
          diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.72), paint * lod * 0.85);
          float clear = step(sA > 0.5 ? 5.4 : 1.0, vT.x) * step(sB > 0.5 ? 5.4 : 1.0, vT.y);
          if (mk > 0.5 && clear > 0.5) {
            float dash = step(fract(vM.x / 9.0), 0.45), y = vM.y + (two > 0.5 ? 0.0 : vRoad.x - 0.7);
            float q = abs(fract(y / ${LANE.toFixed(1)} + 0.5) - 0.5) * ${LANE.toFixed(1)}, ln = (1.0 - smoothstep(0.07, 0.07 + aw, q)) * step(1.6, edge);
            float ctr = two > 0.5 ? 1.0 - step(1.0, abs(vM.y)) : 0.0;
            diffuseColor.rgb = mix(diffuseColor.rgb, mix(vec3(0.75), vec3(0.75, 0.5, 0.05), ctr), ln * max(dash, ctr) * lod * 0.8);
          }
        } }`);
  };
  return m;
}
