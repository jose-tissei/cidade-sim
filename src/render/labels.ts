import type { World } from '../sim/world.ts';

/** projeção do mapa: devolve false se o ponto está atrás da câmera. out = [x, y, escala relativa ao centro da tela] */
export type Project = (x: number, y: number, z: number, out: Float64Array) => boolean;
interface Chain { name: string; cls: number; len: number; /** x, y, distância acumulada */ p: Float64Array; box: [number, number, number, number] }
interface Spot { c: Chain; s: number; half: number; w: number; img: HTMLCanvasElement; born: number; key: string; flip: boolean }

const SHORT: [RegExp, string][] = [[/^Avenida /, 'Av. '], [/^Rua /, 'R. '], [/^Praça /, 'Pç. '], [/^Rodovia /, 'Rod. '], [/^Travessa /, 'Tv. '], [/^Rotatória /, 'Rot. ']], TITLE: [RegExp, string][] = [[/Doutor /, 'Dr. '], [/Professora /, 'Profa. '], [/Professor /, 'Prof. '], [/Presidente /, 'Pres. '], [/Governador /, 'Gov. '], [/Prefeito /, 'Pref. '], [/Engenheiro /, 'Eng. '], [/Advogado /, 'Adv. ']];
export const shortName = (n: string) => { for (const L of [SHORT, TITLE]) for (const [a, b] of L) if (a.test(n)) { n = n.replace(a, b); break; } return n; };
const CELL = 8, PAD = 8;

/** Nomes das ruas: texto 2D por cima do 3D, girado no ângulo da via na tela e nunca de cabeça para baixo. A escolha é refeita 5 vezes por segundo; a posição, a cada quadro. */
export class StreetLabels {
  private chains: Chain[] = []; private spots: Spot[] = []; private pics = new Map<string, HTMLCanvasElement>(); private c: CanvasRenderingContext2D;
  private last = 0; private key = ''; private dpr = 1; private W = 0; private H = 0; private a = new Float64Array(3); private b = new Float64Array(3); private m = new Float64Array(3);
  constructor(private cv: HTMLCanvasElement) { this.c = cv.getContext('2d')!; void document.fonts?.ready.then(() => { this.pics.clear(); this.last = 0; this.spots = []; }); }

  resize(w: number, h: number, dpr: number) { this.W = w; this.H = h; this.dpr = dpr; this.cv.width = Math.round(w * dpr); this.cv.height = Math.round(h * dpr); this.cv.style.width = w + 'px'; this.cv.style.height = h + 'px'; this.pics.clear(); this.spots = []; this.last = 0; }

  /** emenda os trechos de mesmo nome que seguem quase em linha reta */
  bind(w: World) {
    const g = w.graph, d = g.data, used = new Uint8Array(g.nL); this.chains = []; this.spots = []; this.last = 0;
    const pts = (l: number, rev: boolean) => { const P: [number, number][] = []; for (let i = d.geomOff[l]; i < d.geomOff[l + 1]; i++) P.push([d.geom[i * 2], d.geom[i * 2 + 1]]); return rev ? P.reverse() : P; };
    const dir = (P: [number, number][], end: boolean) => { const [p, q] = end ? [P[P.length - 2], P[P.length - 1]] : [P[0], P[1]]; return Math.atan2(q[1] - p[1], q[0] - p[0]); };
    const grow = (n: number, P: [number, number][], name: number) => {
      for (;;) {
        let best = -1, bs = Math.cos((35 * Math.PI) / 180), bp: [number, number][] = []; const h = dir(P, true);
        for (const l of g.linksAt(n)) if (!used[l] && d.nameIdx[l] === name) { const Q = pts(l, d.b[l] === n && d.a[l] !== n); if (Q.length < 2) continue; const v = Math.cos(dir(Q, false) - h); if (v > bs) { bs = v; best = l; bp = Q; } }
        if (best < 0) return; used[best] = 1; P.push(...bp.slice(1)); n = d.a[best] === n ? d.b[best] : d.a[best];
      }
    };
    for (const l of Array.from({ length: g.nL }, (_, i) => i).sort((a, b) => d.cls[a] - d.cls[b])) {
      if (used[l] || d.nameIdx[l] < 0) continue; used[l] = 1; const P = pts(l, false); if (P.length < 2) continue; grow(d.b[l], P, d.nameIdx[l]); P.reverse(); grow(d.a[l], P, d.nameIdx[l]);
      const A = new Float64Array(P.length * 3); let s = 0, x0 = 1e9, y0 = 1e9, x1 = -1e9, y1 = -1e9;
      P.forEach(([x, y], i) => { if (i) s += Math.hypot(x - P[i - 1][0], y - P[i - 1][1]); A[i * 3] = x; A[i * 3 + 1] = y; A[i * 3 + 2] = s; x0 = Math.min(x0, x); x1 = Math.max(x1, x); y0 = Math.min(y0, y); y1 = Math.max(y1, y); });
      if (s > 40) this.chains.push({ name: shortName(g.name(l)), cls: d.cls[l], len: s, p: A, box: [x0, y0, x1, y1] });
    }
  }
  get count() { return this.spots.length; }

  private at(c: Chain, s: number, project: Project, out: Float64Array) {
    const p = c.p; let a = 0, b = p.length / 3 - 1; while (b - a > 1) { const m = (a + b) >> 1; if (p[m * 3 + 2] <= s) a = m; else b = m; }
    const f = (s - p[a * 3 + 2]) / Math.max(1e-6, p[b * 3 + 2] - p[a * 3 + 2]); return project(p[a * 3] + (p[b * 3] - p[a * 3]) * f, p[a * 3 + 1] + (p[b * 3 + 1] - p[a * 3 + 1]) * f, 0, out);
  }
  private pic(text: string, size: number) {
    const k = size + text; let v = this.pics.get(k); if (v) return v; if (this.pics.size > 600) this.pics.clear();
    v = document.createElement('canvas'); const c = v.getContext('2d')!, f = `700 ${size * this.dpr}px Atkinson, sans-serif`; c.font = f; v.width = Math.ceil(c.measureText(text).width + 8 * this.dpr); v.height = Math.ceil((size + 8) * this.dpr);
    c.font = f; c.textBaseline = 'middle'; c.lineJoin = 'round'; c.lineWidth = 6 * this.dpr * 0.6; c.strokeStyle = '#1d0a30'; c.fillStyle = '#fff'; c.strokeText(text, 4 * this.dpr, v.height / 2); c.fillText(text, 4 * this.dpr, v.height / 2); this.pics.set(k, v); return v;
  }

  /** @param view chave da câmera (se não mudou, nada é redesenhado); @param covered retângulos da interface [x0, y0, x1, y1] */
  draw(view: string, k: number, cx: number, cy: number, project: Project, covered: () => number[][], max: number) {
    const now = performance.now(), moved = view !== this.key, due = now - this.last > 200; if (!moved && !due && !this.spots.some((s) => now - s.born < 220)) return; this.key = view;
    if (due) { this.last = now; this.choose(k, cx, cy, project, covered(), max, now); }
    const { c, dpr, a, b } = this; c.setTransform(1, 0, 0, 1, 0, 0); c.clearRect(0, 0, this.cv.width, this.cv.height);
    for (const s of this.spots) {
      if (!this.at(s.c, s.s - s.half, project, a) || !this.at(s.c, s.s + s.half, project, b)) continue;
      let t = Math.atan2(b[1] - a[1], b[0] - a[0]); const up = Math.cos(t); if (s.flip ? up > 0.14 : up < -0.14) s.flip = !s.flip; if (s.flip) t += Math.PI; // folga de 8°: não pisca perto da vertical
      const co = Math.cos(t), si = Math.sin(t); c.globalAlpha = Math.min(1, (now - s.born) / 180); c.setTransform(co, si, -si, co, ((a[0] + b[0]) / 2) * dpr, ((a[1] + b[1]) / 2) * dpr); c.drawImage(s.img, -s.img.width / 2, -s.img.height / 2);
    }
    c.globalAlpha = 1;
  }

  private choose(k: number, cx: number, cy: number, project: Project, covered: number[][], max: number, now: number) {
    const { W, H, dpr, a, b, m } = this, gw = Math.ceil(W / CELL), gh = Math.ceil(H / CELL), grid = new Uint8Array(gw * gh), top = k < 0.1 ? 2 : k < 0.45 ? 3 : k < 1.1 ? 5 : 7;
    for (const [x0, y0, x1, y1] of covered) for (let y = Math.max(0, Math.floor(y0 / CELL)); y <= Math.min(gh - 1, Math.floor(y1 / CELL)); y++) grid.fill(1, y * gw + Math.max(0, Math.floor(x0 / CELL)), y * gw + Math.max(0, Math.min(gw, Math.ceil(x1 / CELL))));
    const R = (Math.hypot(W, H) / k) * 1.1, old = new Map(this.spots.map((s) => [s.key, s])), cand: { s: Spot; score: number; x: number; y: number; co: number; si: number }[] = [];
    const step = 2 ** Math.ceil(Math.log2((W < 700 ? 240 : 320) / k)); // potência de 2: ao aproximar, os nomes que já estão na tela ficam
    for (const c of this.chains) {
      if (c.cls > top || c.box[0] > cx + R || c.box[2] < cx - R || c.box[1] > cy + R || c.box[3] < cy - R) continue;
      const size = k >= 1.1 ? (c.cls <= 3 ? 15 : 13) : c.cls <= 3 && k >= 0.1 ? 13 : 12, img = this.pic(c.name, size), w = img.width / dpr; if (c.len * k * 1.6 < w) continue;
      const n = Math.max(1, Math.floor(c.len / step));
      for (let i = 0; i < n; i++) {
        const s = n === 1 ? c.len / 2 : (i + 0.5) * step; if (!this.at(c, s, project, m) || m[0] < 20 || m[1] < 20 || m[0] > W - 20 || m[1] > H - 20 || m[2] < 0.55) continue;
        const d = Math.min(10 / k, s, c.len - s); if (d <= 0 || !this.at(c, s - d, project, a) || !this.at(c, s + d, project, b)) continue; const ppm = Math.hypot(b[0] - a[0], b[1] - a[1]) / (2 * d), half = w / 2 / Math.max(1e-3, ppm);
        if (half > s || half > c.len - s || !this.at(c, s - half, project, a) || !this.at(c, s + half, project, b)) continue;
        const L = Math.hypot(b[0] - a[0], b[1] - a[1]); if (L < w * 0.8) continue; const co = (b[0] - a[0]) / L, si = (b[1] - a[1]) / L; if (Math.abs((m[0] - a[0]) * si - (m[1] - a[1]) * co) > 9) continue; // via curva demais para um texto reto
        const key = `${c.name}|${c.p[0]}|${size}|${s.toFixed(0)}`, was = old.get(key);
        cand.push({ s: { c, s, half, w, img, born: was?.born ?? now, key, flip: was?.flip ?? co < 0 }, score: c.cls * 1000 + Math.hypot(m[0] - W / 2, m[1] - H / 2) - (was ? 400 : 0), x: (a[0] + b[0]) / 2, y: (a[1] + b[1]) / 2, co, si });
      }
    }
    cand.sort((p, q) => p.score - q.score); this.spots = []; const put: { n: string; x: number; y: number }[] = [];
    for (const q of cand) {
      if (this.spots.length >= max) break; if (put.some((p) => p.n === q.s.c.name && Math.hypot(p.x - q.x, p.y - q.y) < 220)) continue; // pista dupla: um nome só
      const cells: number[] = [], hw = q.s.w / 2 + PAD; let ok = true;
      for (let u = -hw; ok && u <= hw; u += CELL * 0.7) for (let v = -11; v <= 11; v += CELL * 0.7) { const X = Math.floor((q.x + u * q.co - v * q.si) / CELL), Y = Math.floor((q.y + u * q.si + v * q.co) / CELL); if (X < 0 || Y < 0 || X >= gw || Y >= gh || grid[Y * gw + X]) { ok = false; break; } cells.push(Y * gw + X); }
      if (!ok) continue; for (const i of cells) grid[i] = 1; this.spots.push(q.s); put.push({ n: q.s.c.name, x: q.x, y: q.y });
    }
  }
}
