import type { World } from '../sim/world.ts';
import type { PlacesData } from '../geo/types.ts';

/** projeção do mapa: devolve false se o ponto está atrás da câmera. out = [x, y, escala relativa ao centro da tela] */
export type Project = (x: number, y: number, z: number, out: Float64Array) => boolean;
interface Chain { name: string; cls: number; len: number; /** x, y, distância acumulada */ p: Float64Array; box: [number, number, number, number] }
/** nome de um ponto conhecido (losango embaixo) ou de um bairro (centrado) */
interface Tag { text: string; x: number; y: number; mark: boolean; /** ordem de escolha, menor primeiro */ rank: number; /** lado (m) do bairro */ size: number; id: number }
interface Pin { t: Tag; img: HTMLCanvasElement; born: number }
/** bolinhas e linhas sobre o mapa: casas dos alunos, por exemplo. p = x, y alternados */
export interface Dots { p: number[]; color: string; r: number; /** liga cada ponto a este lugar */ to?: [number, number] }
interface Spot { c: Chain; s: number; half: number; w: number; img: HTMLCanvasElement; born: number; key: string; flip: boolean }

const SHORT: [RegExp, string][] = [[/^Avenida /, 'Av. '], [/^Rua /, 'R. '], [/^Praça /, 'Pç. '], [/^Rodovia /, 'Rod. '], [/^Travessa /, 'Tv. '], [/^Rotatória /, 'Rot. ']], TITLE: [RegExp, string][] = [[/Doutor /, 'Dr. '], [/Professora /, 'Profa. '], [/Professor /, 'Prof. '], [/Presidente /, 'Pres. '], [/Governador /, 'Gov. '], [/Prefeito /, 'Pref. '], [/Engenheiro /, 'Eng. '], [/Advogado /, 'Adv. ']];
export const shortName = (n: string) => { for (const L of [SHORT, TITLE]) for (const [a, b] of L) if (a.test(n)) { n = n.replace(a, b); break; } return n; };
const CELL = 8, PAD = 8, MARK = '#ffc72c';

const boxOf = new WeakMap<PlacesData, Float64Array>();
/** o ponto está no bairro `b`? */
export function inBairro(P: PlacesData, b: number, x: number, y: number): boolean {
  let B = boxOf.get(P); if (!B) { B = new Float64Array(P.name.length * 4).map((_, i) => (i % 4 < 2 ? 1e9 : -1e9)); P.of.forEach((o, r) => { for (let i = P.off[r]; i < P.off[r + 1]; i++) for (const k of [0, 1]) { const v = P.ring[i * 2 + k]; B![o * 4 + k] = Math.min(B![o * 4 + k], v); B![o * 4 + 2 + k] = Math.max(B![o * 4 + 2 + k], v); } }); boxOf.set(P, B); }
  if (x < B[b * 4] || y < B[b * 4 + 1] || x > B[b * 4 + 2] || y > B[b * 4 + 3]) return false; let c = false;
  for (let r = P.of.indexOf(b); r >= 0 && P.of[r] === b; r++) for (let i = P.off[r], j = P.off[r + 1] - 1; i < P.off[r + 1]; j = i++) { const yi = P.ring[i * 2 + 1], yj = P.ring[j * 2 + 1]; if (yi > y !== yj > y && x < ((P.ring[j * 2] - P.ring[i * 2]) * (y - yi)) / (yj - yi) + P.ring[i * 2]) c = !c; }
  return c;
}
/** o menor bairro que contém o ponto, ou -1 */
export function bairroAt(P: PlacesData, x: number, y: number): number { let best = -1; P.name.forEach((_, b) => { if ((best < 0 || P.km2[b] < P.km2[best]) && inBairro(P, b, x, y)) best = b; }); return best; }

/** Nomes das ruas, dos bairros e dos pontos conhecidos: texto 2D por cima do 3D, girado no ângulo da via na tela e nunca de cabeça para baixo. A escolha é refeita 5 vezes por segundo; a posição, a cada quadro. */
export class StreetLabels {
  private chains: Chain[] = []; private spots: Spot[] = []; private pics = new Map<string, HTMLCanvasElement>(); private c: CanvasRenderingContext2D;
  private places: PlacesData | null = null; private tags: Tag[] = []; private pins: Pin[] = []; private boxes: number[] = [];
  /** contornos e nomes dos bairros; o escolhido; marcações da vez. Quem muda `dots` troca `dotsKey`. */
  bairros = false; bairro = -1; dots: Dots[] = []; dotsKey = '';
  private last = 0; private key = ''; private dpr = 1; private W = 0; private H = 0; private a = new Float64Array(3); private b = new Float64Array(3); private m = new Float64Array(3);
  constructor(private cv: HTMLCanvasElement) { this.c = cv.getContext('2d')!; void document.fonts?.ready.then(() => { this.pics.clear(); this.last = 0; this.spots = []; this.pins = []; }); }

  resize(w: number, h: number, dpr: number) { this.W = w; this.H = h; this.dpr = dpr; this.cv.width = Math.round(w * dpr); this.cv.height = Math.round(h * dpr); this.cv.style.width = w + 'px'; this.cv.style.height = h + 'px'; this.pics.clear(); this.spots = []; this.pins = []; this.last = 0; }

  /** emenda os trechos de mesmo nome que seguem quase em linha reta */
  bind(w: World) {
    const g = w.graph, d = g.data, used = new Uint8Array(g.nL); this.chains = []; this.spots = []; this.pins = []; this.last = 0; this.bairro = -1; this.dots = []; this.dotsKey = '';
    const P0 = (this.places = w.city.places), M = P0?.marks; this.tags = []; this.boxes = [];
    M?.name.forEach((text, i) => this.tags.push({ text, x: M.x[i], y: M.y[i], mark: true, rank: M.rank[i], size: 0, id: i })); P0?.name.forEach((text, i) => this.tags.push({ text, x: P0.cx[i], y: P0.cy[i], mark: false, rank: 5 - Math.min(4, P0.km2[i]), size: Math.sqrt(P0.km2[i]) * 1000, id: i }));
    P0?.of.forEach((_, r) => { let x0 = 1e9, y0 = 1e9, x1 = -1e9, y1 = -1e9; for (let i = P0.off[r]; i < P0.off[r + 1]; i++) { x0 = Math.min(x0, P0.ring[i * 2]); x1 = Math.max(x1, P0.ring[i * 2]); y0 = Math.min(y0, P0.ring[i * 2 + 1]); y1 = Math.max(y1, P0.ring[i * 2 + 1]); } this.boxes.push(x0, y0, x1, y1); });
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
  private pic(text: string, size: number, ink = '#fff') {
    const k = ink + size + text; let v = this.pics.get(k); if (v) return v; if (this.pics.size > 600) this.pics.clear();
    v = document.createElement('canvas'); const c = v.getContext('2d')!, f = `700 ${size * this.dpr}px Atkinson, sans-serif`; c.font = f; v.width = Math.ceil(c.measureText(text).width + 8 * this.dpr); v.height = Math.ceil((size + 8) * this.dpr);
    c.font = f; c.textBaseline = 'middle'; c.lineJoin = 'round'; c.lineWidth = 6 * this.dpr * 0.6; c.strokeStyle = '#1d0a30'; c.fillStyle = ink; c.strokeText(text, 4 * this.dpr, v.height / 2); c.fillText(text, 4 * this.dpr, v.height / 2); this.pics.set(k, v); return v;
  }

  /** @param view chave da câmera (se não mudou, nada é redesenhado); @param covered retângulos da interface [x0, y0, x1, y1] */
  draw(view: string, k: number, cx: number, cy: number, project: Project, covered: () => number[][], max: number) {
    const now = performance.now(), moved = view !== this.key, due = now - this.last > 200; if (!moved && !due && ![...this.spots, ...this.pins].some((s) => now - s.born < 220)) return; this.key = view;
    if (due) { this.last = now; this.choose(k, cx, cy, project, covered(), max, now); }
    const { c, dpr, a, b } = this; c.setTransform(1, 0, 0, 1, 0, 0); c.clearRect(0, 0, this.cv.width, this.cv.height); if (this.bairros) this.outlines(k, cx, cy, project); this.marks(project);
    for (const s of this.spots) {
      if (!this.at(s.c, s.s - s.half, project, a) || !this.at(s.c, s.s + s.half, project, b)) continue;
      let t = Math.atan2(b[1] - a[1], b[0] - a[0]); const up = Math.cos(t); if (s.flip ? up > 0.14 : up < -0.14) s.flip = !s.flip; if (s.flip) t += Math.PI; // folga de 8°: não pisca perto da vertical
      const co = Math.cos(t), si = Math.sin(t); c.globalAlpha = Math.min(1, (now - s.born) / 180); c.setTransform(co, si, -si, co, ((a[0] + b[0]) / 2) * dpr, ((a[1] + b[1]) / 2) * dpr); c.drawImage(s.img, -s.img.width / 2, -s.img.height / 2);
    }
    c.setTransform(1, 0, 0, 1, 0, 0);
    for (const { t, img, born } of this.pins) {
      if (!project(t.x, t.y, 0, a)) continue; const x = a[0] * dpr, y = a[1] * dpr; c.globalAlpha = Math.min(1, (now - born) / 180); if (!t.mark) { c.drawImage(img, x - img.width / 2, y - img.height / 2); continue; }
      const r = 5 * dpr; c.beginPath(); c.moveTo(x, y - r); c.lineTo(x + r, y); c.lineTo(x, y + r); c.lineTo(x - r, y); c.closePath(); c.lineWidth = 3 * dpr; c.strokeStyle = '#1d0a30'; c.stroke(); c.fillStyle = MARK; c.fill(); c.drawImage(img, x - img.width / 2, y - img.height - 4 * dpr);
    }
    c.globalAlpha = 1;
  }
  /** contorno de cada bairro; o escolhido fica pintado */
  private outlines(k: number, cx: number, cy: number, project: Project) {
    const P = this.places; if (!P) return; const { c, dpr, a, boxes: B } = this, R = (Math.hypot(this.W, this.H) / k) * 1.1, all = new Path2D(), one = new Path2D(); let has = false;
    P.of.forEach((b, r) => {
      if (B[r * 4] > cx + R || B[r * 4 + 2] < cx - R || B[r * 4 + 1] > cy + R || B[r * 4 + 3] < cy - R) return; const sel = b === this.bairro, p = sel ? one : all; let pen = false; if (sel) has = true;
      for (let i = P.off[r]; i <= P.off[r + 1]; i++) { const j = i === P.off[r + 1] ? P.off[r] : i; if (!project(P.ring[j * 2], P.ring[j * 2 + 1], 0, a)) { pen = false; continue; } if (pen) p.lineTo(a[0] * dpr, a[1] * dpr); else p.moveTo(a[0] * dpr, a[1] * dpr); pen = true; }
    });
    c.lineJoin = 'round'; const thin = Math.max(1.2, Math.min(2.4, 1 + k * 4)) * dpr, draw = (p: Path2D, w: number, ink: string) => { c.lineWidth = w; c.strokeStyle = ink; c.stroke(p); };
    draw(all, thin * 2.2, 'rgba(29,10,48,.75)'); draw(all, thin, MARK); if (!has) return; c.fillStyle = 'rgba(255,199,44,.28)'; c.fill(one, 'evenodd'); draw(one, 8 * dpr, '#1d0a30'); draw(one, 4 * dpr, '#fff');
  }
  private marks(project: Project) {
    const { c, dpr, a, b } = this; for (const { p, color, r, to } of this.dots) {
      if (to && project(to[0], to[1], 0, b)) { c.beginPath(); for (let i = 0; i < p.length; i += 2) if (project(p[i], p[i + 1], 0, a)) { c.moveTo(a[0] * dpr, a[1] * dpr); c.lineTo(b[0] * dpr, b[1] * dpr); } c.lineWidth = 1.5 * dpr; c.globalAlpha = 0.6; c.strokeStyle = color; c.stroke(); c.globalAlpha = 1; }
      for (const [grow, ink] of [[1.5, '#1d0a30'], [0, color]] as const) { c.beginPath(); for (let i = 0; i < p.length; i += 2) if (project(p[i], p[i + 1], 0, a)) { const R = (r + grow) * dpr; c.moveTo(a[0] * dpr + R, a[1] * dpr); c.arc(a[0] * dpr, a[1] * dpr, R, 0, 6.3); } c.fillStyle = ink; c.fill(); }
    }
  }

  private choose(k: number, cx: number, cy: number, project: Project, covered: number[][], max: number, now: number) {
    const { W, H, dpr, a, b, m } = this, gw = Math.ceil(W / CELL), gh = Math.ceil(H / CELL), grid = new Uint8Array(gw * gh), top = k < 0.1 ? 2 : k < 0.45 ? 3 : k < 1.1 ? 5 : 7;
    for (const [x0, y0, x1, y1] of covered) for (let y = Math.max(0, Math.floor(y0 / CELL)); y <= Math.min(gh - 1, Math.floor(y1 / CELL)); y++) grid.fill(1, y * gw + Math.max(0, Math.floor(x0 / CELL)), y * gw + Math.max(0, Math.min(gw, Math.ceil(x1 / CELL))));
    // antes das ruas: pontos conhecidos e, na camada deles, os bairros
    const was = new Map(this.pins.map((p) => [p.t, p])), far = W < 700 ? 0.7 : 1, L: Tag[] = [], see = [0, 0, 0.14 * far, 0.4 * far]; this.pins = [];
    for (const t of this.tags) if (t.mark ? k >= see[t.rank] : this.bairros) if (project(t.x, t.y, 0, a) && a[0] > 10 && a[1] > 10 && a[0] < W - 10 && a[1] < H - 10 && a[2] > 0.5) L.push(t);
    L.sort((p, q) => (this.bairros ? +p.mark - +q.mark : 0) || p.rank - q.rank || p.id - q.id); let marks = 0;
    for (const t of L) {
      const sel = !t.mark && t.id === this.bairro, img = this.pic(t.text, t.mark ? (t.rank === 1 ? 14 : 13) : sel ? 16 : 13, t.mark || sel ? MARK : '#fff'), w = img.width / dpr, h = img.height / dpr; project(t.x, t.y, 0, a); if (!t.mark && !sel && t.size * k * a[2] < w * 0.75) continue; if (t.mark && ++marks > (W < 700 ? 12 : 30)) continue;
      const x0 = Math.floor((a[0] - w / 2 - 3) / CELL), x1 = Math.floor((a[0] + w / 2 + 3) / CELL), y0 = Math.floor((t.mark ? a[1] - h - 4 : a[1] - h / 2) / CELL), y1 = Math.floor((t.mark ? a[1] + 6 : a[1] + h / 2) / CELL); let ok = x0 >= 0 && y0 >= 0 && x1 < gw && y1 < gh;
      for (let y = y0; ok && y <= y1; y++) for (let x = x0; x <= x1; x++) if (grid[y * gw + x]) { ok = false; break; } if (!ok) continue; for (let y = y0; y <= y1; y++) grid.fill(1, y * gw + x0, y * gw + x1 + 1); this.pins.push({ t, img, born: was.get(t)?.born ?? now });
    }
    if (this.bairros && k < 0.45) max = Math.min(max, 6); // os nomes dos bairros é que importam aqui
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
