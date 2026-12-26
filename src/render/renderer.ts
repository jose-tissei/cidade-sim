import type { World } from '../sim/world.ts';
import { Viewport } from './viewport.ts';
import { LOT_KINDS } from '../geo/types.ts';
import { ST } from '../agentes/agent-system.ts';
import type { BuildingStore } from '../predios/store.ts';

export type LayerId = 'trafego' | 'populacao' | 'cobertura' | 'atratividade';
export interface RenderState {
  layer: LayerId;
  coverageType: number;
  hoverLink: number; selectedLink: number;
  /** pontos da linha de ônibus em criação */
  draftStops: [number, number][];
  ghost: { x: number; y: number; type: number } | null;
  showAgents: boolean; showLots: boolean;
}

const LOT_COLOR = ['#8d99ae', '#a7b4d4', '#f0a24b', '#b07bd6', '#4da3ff', '#ff5d6c', '#c9c27a', '#555'];
/** cor por uso (mesma ordem de USES em predios/store.ts) */
const BUSE = ['#8d99ae', '#a7b4d4', '#f0a24b', '#b07bd6', '#4da3ff', '#ff5d6c', '#c9c27a', '#6b7484'];
const BUCKET_COLOR = ['#3b4252', '#9ccf5b', '#f2d544', '#f28a2e', '#e63946', '#8b0a1a'];
const WIDTH = [3.2, 3.0, 2.6, 2.0, 1.6, 1.2, 1.0, 0.8];

export function ramp(t: number): string { // 0..1 → azul-escuro→amarelo→vermelho
  t = Math.max(0, Math.min(1, t));
  const r = Math.round(30 + 225 * Math.min(1, t * 1.6)), g = Math.round(40 + 190 * (t < 0.6 ? t / 0.6 : 1 - (t - 0.6) * 1.4)), b = Math.round(90 * (1 - t));
  return `rgb(${r},${Math.max(30, g)},${b})`;
}

/** Renderização 2D simples (canvas) — duas camadas: base (estática por vista) e dinâmica (vias + agentes). */
export class Renderer {
  private bctx: CanvasRenderingContext2D; private dctx: CanvasRenderingContext2D;
  private baseKey = ''; private lastRoadsT = 0;
  private roadsCache: HTMLCanvasElement; private rctx: CanvasRenderingContext2D;
  private roadBuckets: Int32Array[][] = [];
  private pt: [number, number] = [0, 0];

  constructor(private base: HTMLCanvasElement, private dyn: HTMLCanvasElement, readonly vp: Viewport, private w: World, private store: BuildingStore | null = null, private lots: BuildingStore | null = null) {
    this.bctx = base.getContext('2d')!; this.dctx = dyn.getContext('2d')!;
    this.roadsCache = document.createElement('canvas'); this.rctx = this.roadsCache.getContext('2d')!;
  }

  resize(w: number, h: number, dpr = 1) {
    for (const c of [this.base, this.dyn, this.roadsCache]) { c.width = Math.floor(w * dpr); c.height = Math.floor(h * dpr); }
    for (const c of [this.bctx, this.dctx, this.rctx]) c.setTransform(dpr, 0, 0, dpr, 0, 0);
    this.base.style.width = this.dyn.style.width = w + 'px'; this.base.style.height = this.dyn.style.height = h + 'px';
    this.vp.w = w; this.vp.h = h; this.baseKey = ''; this.lastRoadsT = 0;
  }

  frame(s: RenderState, lead = 0) {
    const key = `${this.vp.version}|${s.layer}|${s.coverageType}|${this.w.services.version}|${s.showLots}|${s.showLots && this.vp.k >= 0.3 ? this.store?.version : 0}|${s.showLots && this.vp.k >= 0.8 ? this.lots?.version : 0}|${Math.floor(this.w.clock.day / 5)}`;
    if (key !== this.baseKey) { this.baseKey = key; this.drawBase(s); this.lastRoadsT = 0; }
    this.drawDynamic(s, lead);
  }

  // ---------------- base ----------------
  private drawBase(s: RenderState) {
    const c = this.bctx, vp = this.vp, w = this.w, city = w.city;
    c.fillStyle = '#10141b'; c.fillRect(0, 0, vp.w, vp.h);
    const [bx0, by0, bx1, by1] = vp.bounds(40);
    // uso do solo
    const L = city.landuse;
    for (let i = 0; i < L.kind.length; i++) {
      const kind = L.kind[i];
      const col = /park|grass|forest|wood|meadow|recreation|cemetery|farmland|orchard/.test(kind) ? '#16301f' : /water|reservoir/.test(kind) ? '#12304a' : /industrial/.test(kind) ? '#2a2233' : /commercial|retail/.test(kind) ? '#2e2a1c' : null;
      if (!col) continue;
      this.poly(c, L.ring, L.off[i], L.off[i + 1], col, null, bx0, by0, bx1, by1);
    }
    // setores (coropleto conforme a camada)
    const S = city.sectors;
    for (let i = 0; i < S.id.length; i++) {
      if (!S.urban[i]) continue;
      let fill: string | null = null;
      if (s.layer === 'populacao') { const dens = S.pop[i] / Math.max(0.0005, S.areaKm2[i] * 100); fill = ramp(Math.log10(1 + dens) / 2.6); }
      else if (s.layer === 'cobertura') fill = ramp(1 - w.services.sectorCoverage[s.coverageType][i]);
      else if (s.layer === 'atratividade') fill = ramp(1 - w.econ.attractiveness[i]);
      this.poly(c, S.ring, S.ringOff[i], S.ringOff[i + 1], fill, 'rgba(120,140,170,0.18)', bx0, by0, bx1, by1, fill ? 0.85 : 0);
    }
    // prédios OSM e lotes CNEFE
    if (s.showLots) this.drawLots(c, s);
    // vias estáticas em camadas não-tráfego
    if (s.layer !== 'trafego') this.drawRoads(c, null, 0.55);
    // serviços
    const F = city.facilities;
    for (let i = 0; i < F.x.length; i++) {
      const x = vp.toScreenX(F.x[i]), y = vp.toScreenY(F.y[i]);
      if (x < -10 || y < -10 || x > vp.w + 10 || y > vp.h + 10) continue;
      if (s.layer === 'cobertura' && F.type[i] !== s.coverageType) continue;
      if (s.layer !== 'cobertura' && vp.k < 0.1 && F.type[i] !== 1) continue;
      c.fillStyle = ['#4da3ff', '#ff5d6c', '#7dd87d', '#ffd166'][F.type[i]];
      c.strokeStyle = '#0b0d12'; c.lineWidth = 1;
      const r = F.source[i] === 'player' ? 6 : vp.k > 0.15 ? 4 : 2.5;
      c.beginPath(); c.arc(x, y, r, 0, 6.3); c.fill(); if (r > 3) c.stroke();
    }
  }

  private poly(c: CanvasRenderingContext2D, ring: number[], a: number, b: number, fill: string | null, stroke: string | null, bx0: number, by0: number, bx1: number, by1: number, alpha = 1) {
    let x0 = 1e9, y0 = 1e9, x1 = -1e9, y1 = -1e9;
    for (let i = a; i < b; i++) { const x = ring[i * 2], y = ring[i * 2 + 1]; if (x < x0) x0 = x; if (x > x1) x1 = x; if (y < y0) y0 = y; if (y > y1) y1 = y; }
    if (x1 < bx0 || x0 > bx1 || y1 < by0 || y0 > by1) return;
    c.beginPath();
    for (let i = a; i < b; i++) { const X = this.vp.toScreenX(ring[i * 2]), Y = this.vp.toScreenY(ring[i * 2 + 1]); if (i === a) c.moveTo(X, Y); else c.lineTo(X, Y); }
    c.closePath();
    if (fill) { c.globalAlpha = alpha; c.fillStyle = fill; c.fill(); c.globalAlpha = 1; }
    if (stroke) { c.strokeStyle = stroke; c.lineWidth = 1; c.stroke(); }
  }

  private drawLots(c: CanvasRenderingContext2D, s: RenderState) {
    const vp = this.vp, lots = this.w.city.lots, k = vp.k;
    if (k < 0.1) return;
    const [bx0, by0, bx1, by1] = vp.bounds(20);
    const real = !!this.store?.index;
    void s;
    if (real && k >= 0.3) { this.drawBuildings(c, bx0, by0, bx1, by1); return; }
    if (k < 0.45) {
      const sz = k < 0.2 ? 1.5 : 2.2;
      for (let i = 0; i < lots.x.length; i++) {
        const x = lots.x[i], y = lots.y[i];
        if (x < bx0 || x > bx1 || y < by0 || y > by1) continue;
        c.fillStyle = LOT_COLOR[lots.kind[i]];
        c.fillRect(vp.toScreenX(x) - sz / 2, vp.toScreenY(y) - sz / 2, sz, sz);
      }
      return;
    }
    // extrusão simples: parede (retângulo) + telhado deslocado
    const idx: number[] = [];
    for (let i = 0; i < lots.x.length; i++) { const x = lots.x[i], y = lots.y[i]; if (x >= bx0 && x <= bx1 && y >= by0 && y <= by1) idx.push(i); }
    idx.sort((a, b) => lots.y[b] - lots.y[a]); // de trás para frente (norte → sul)
    for (const i of idx) {
      const kind = lots.kind[i], n = lots.n[i];
      const foot = kind === 1 ? 16 : kind === 3 ? 26 : kind === 2 ? 14 : 10;
      const h = kind === 1 ? Math.min(60, 3 * Math.max(2, n / 3)) : kind === 3 ? 9 : kind === 2 ? 5 + Math.min(10, n) : kind === 0 ? 4.5 : 7;
      const px = vp.toScreenX(lots.x[i]), py = vp.toScreenY(lots.y[i]), sz = foot * k, hz = h * k * 0.55;
      c.fillStyle = shade(LOT_COLOR[kind], 0.6);
      c.fillRect(px - sz / 2, py - sz / 2 - hz, sz, sz + hz);
      c.fillStyle = LOT_COLOR[kind];
      c.fillRect(px - sz / 2, py - sz / 2 - hz, sz, sz * 0.8);
    }
  }

  /** contornos reais (Overture), com pseudo-altura: parede escura + telhado deslocado */
  private drawBuildings(c: CanvasRenderingContext2D, bx0: number, by0: number, bx1: number, by1: number) {
    const vp = this.vp, st = this.store!, k = vp.k, r = Math.hypot(bx1 - bx0, by1 - by0) / 2;
    const path = (cl: { cx: number; cy: number; ring: Float32Array; off: Uint32Array }, b: number, up: number) => {
      for (let i = cl.off[b]; i < cl.off[b + 1]; i++) { const X = vp.toScreenX(cl.cx + cl.ring[i * 2]), Y = vp.toScreenY(cl.cy + cl.ring[i * 2 + 1]) - up; if (i === cl.off[b]) c.moveTo(X, Y); else c.lineTo(X, Y); }
      c.closePath();
    };
    if (this.lots && k >= 0.8) { // divisas dos lotes (prefeitura)
      c.strokeStyle = 'rgba(150,165,190,.28)'; c.lineWidth = 1; c.beginPath();
      for (const cl of this.lots.request(this.lots.keysNear(vp.cx, vp.cy, r))) for (let b = 0; b < cl.n; b++) {
        if (cl.cx + cl.box[b * 4 + 2] < bx0 || cl.cx + cl.box[b * 4] > bx1 || cl.cy + cl.box[b * 4 + 3] < by0 || cl.cy + cl.box[b * 4 + 1] > by1) continue;
        path(cl, b, 0);
      }
      c.stroke();
    }
    const cells = st.request(st.keysNear(vp.cx, vp.cy, r)).sort((a, b) => b.cy - a.cy);
    for (const cl of cells) {
      const by: number[][] = BUSE.map(() => []); // por uso: um só fill para os baixos
      const tall: number[] = [];
      for (let b = 0; b < cl.n; b++) {
        const x0 = cl.cx + cl.box[b * 4], y0 = cl.cy + cl.box[b * 4 + 1], x1 = cl.cx + cl.box[b * 4 + 2], y1 = cl.cy + cl.box[b * 4 + 3];
        if (x1 < bx0 || x0 > bx1 || y1 < by0 || y0 > by1) continue;
        if (cl.height[b] >= 10) tall.push(b); else by[cl.use[b]].push(b);
      }
      by.forEach((l, u) => { if (!l.length) return; c.fillStyle = shade(BUSE[u], 0.75); c.beginPath(); for (const b of l) path(cl, b, 0); c.fill(); });
      tall.sort((a, b) => cl.box[b * 4 + 1] - cl.box[a * 4 + 1]);
      for (const b of tall) {
        const up = cl.height[b] * k * 0.4, col = BUSE[cl.use[b]];
        c.fillStyle = shade(col, 0.5); c.beginPath(); for (let u = 0; u < up; u += Math.max(1, up / 12)) path(cl, b, u); c.fill('nonzero');
        c.fillStyle = col; c.beginPath(); path(cl, b, up); c.fill();
      }
    }
  }

  // ---------------- vias ----------------
  private drawRoads(c: CanvasRenderingContext2D, congestion: Float32Array | null, alpha: number) {
    const vp = this.vp, g = this.w.graph, d = g.data;
    const [bx0, by0, bx1, by1] = vp.bounds(30);
    const NB = congestion ? 6 : 1;
    const buckets: number[][][] = Array.from({ length: 3 }, () => Array.from({ length: NB }, () => []));
    const classMin = vp.k < 0.05 ? 3 : vp.k < 0.09 ? 5 : 7;
    for (let l = 0; l < g.nL; l++) {
      const cls = d.cls[l];
      if (cls > classMin) continue;
      const a = d.a[l], b = d.b[l];
      const ax = g.nodeX[a], ay = g.nodeY[a], bx = g.nodeX[b], by = g.nodeY[b];
      if ((ax < bx0 && bx < bx0) || (ax > bx1 && bx > bx1) || (ay < by0 && by < by0) || (ay > by1 && by > by1)) continue;
      let bk = 0;
      if (congestion) {
        const f = g.linkFwd[l], r = g.linkBwd[l];
        const cg = Math.max(congestion[f], r >= 0 ? congestion[r] : 0);
        bk = cg < 0.12 ? 0 : cg < 0.25 ? 1 : cg < 0.4 ? 2 : cg < 0.6 ? 3 : cg < 0.8 ? 4 : 5;
        if (g.closed[f]) bk = 0;
      }
      buckets[cls <= 2 ? 0 : cls <= 4 ? 1 : 2][bk].push(l);
    }
    c.lineCap = 'round'; c.lineJoin = 'round';
    c.globalAlpha = alpha;
    const zoomW = Math.max(0.6, Math.min(3, vp.k * 14));
    for (let gi = 2; gi >= 0; gi--) {
      for (let bk = 0; bk < NB; bk++) {
        const list = buckets[gi][bk];
        if (!list.length) continue;
        c.strokeStyle = congestion ? BUCKET_COLOR[bk] : '#566074';
        const wmul = congestion ? [0.8, 1.1, 1.45, 1.9, 2.5, 3.0][bk] : 1;
        if (congestion && bk >= 3) { // brilho (halo) nas vias em congestionamento
          c.globalAlpha = alpha * 0.28; c.strokeStyle = BUCKET_COLOR[bk];
          c.lineWidth = [WIDTH[2], WIDTH[3], WIDTH[6]][gi] * zoomW * wmul * 2.6;
          this.pathOf(c, list); c.stroke(); c.globalAlpha = alpha;
          c.strokeStyle = BUCKET_COLOR[bk];
        }
        c.lineWidth = [WIDTH[2], WIDTH[3], WIDTH[6]][gi] * zoomW * wmul;
        this.pathOf(c, list); c.stroke();
      }
    }
    c.globalAlpha = 1;
  }

  private pathOf(c: CanvasRenderingContext2D, list: number[]) {
    const vp = this.vp, d = this.w.graph.data;
    c.beginPath();
    for (const l of list) {
      const s = d.geomOff[l], e = d.geomOff[l + 1];
      for (let i = s; i < e; i++) { const X = vp.toScreenX(d.geom[i * 2]), Y = vp.toScreenY(d.geom[i * 2 + 1]); if (i === s) c.moveTo(X, Y); else c.lineTo(X, Y); }
    }
  }

  private strokeLink(c: CanvasRenderingContext2D, l: number, color: string, width: number, dash: number[] = []) {
    const d = this.w.graph.data, vp = this.vp;
    c.strokeStyle = color; c.lineWidth = width; c.setLineDash(dash);
    c.beginPath();
    for (let i = d.geomOff[l]; i < d.geomOff[l + 1]; i++) { const X = vp.toScreenX(d.geom[i * 2]), Y = vp.toScreenY(d.geom[i * 2 + 1]); if (i === d.geomOff[l]) c.moveTo(X, Y); else c.lineTo(X, Y); }
    c.stroke(); c.setLineDash([]);
  }


  private heatCv = document.createElement('canvas'); private heatCtx = this.heatCv.getContext('2d')!;
  /** densidade de carros (quente: azul→ciano→amarelo→laranja→branco) e pedestres (ciano translúcido), em grade de ~7 px */
  private drawHeat(c: CanvasRenderingContext2D, alpha: number) {
    const vp = this.vp, gw = Math.ceil(vp.w / HEAT_CELL), gh = Math.ceil(vp.h / HEAT_CELL);
    const cars = new Float32Array(gw * gh), walk = new Float32Array(gw * gh);
    this.w.agents.forEachMoving((x, y, mode) => {
      const gx = Math.floor(vp.toScreenX(x) / HEAT_CELL), gy = Math.floor(vp.toScreenY(y) / HEAT_CELL);
      if (gx < 0 || gy < 0 || gx >= gw || gy >= gh) return;
      if (mode === 0) cars[gy * gw + gx]++; else walk[gy * gw + gx]++;
    });
    if (this.heatCv.width !== gw || this.heatCv.height !== gh) { this.heatCv.width = gw; this.heatCv.height = gh; }
    const img = this.heatCtx.createImageData(gw, gh), px = img.data;
    // referência absoluta: células maiores (zoom baixo) acumulam mais carros → normaliza pela área real da célula
    const areaK = Math.max(0.5, Math.min(4, (HEAT_CELL / vp.k) / 40));
    for (let i = 0; i < gw * gh; i++) {
      const cn = cars[i], wn = walk[i];
      if (cn > 0) {
        const t = 1 - Math.exp(-cn / (1.6 * areaK));
        const [r, g, b] = heatColor(t);
        px[i * 4] = r; px[i * 4 + 1] = g; px[i * 4 + 2] = b; px[i * 4 + 3] = 70 + 185 * t;
      } else if (wn > 0) {
        const t = 1 - Math.exp(-wn / (3 * areaK));
        px[i * 4] = 94; px[i * 4 + 1] = 231; px[i * 4 + 2] = 255; px[i * 4 + 3] = 40 + 120 * t;
      }
    }
    this.heatCtx.putImageData(img, 0, 0);
    c.globalAlpha = alpha; c.imageSmoothingEnabled = true; c.imageSmoothingQuality = 'high';
    c.drawImage(this.heatCv, 0, 0, gw * HEAT_CELL, gh * HEAT_CELL);
    c.globalAlpha = 1;
  }

  // ---------------- dinâmica ----------------
  private drawDynamic(s: RenderState, lead: number) {
    const c = this.dctx, vp = this.vp, w = this.w, g = w.graph;
    c.clearRect(0, 0, vp.w, vp.h);
    if (s.layer === 'trafego') {
      const now = performance.now();
      if (now - this.lastRoadsT > 350) {
        this.lastRoadsT = now;
        this.rctx.clearRect(0, 0, vp.w, vp.h);
        this.drawRoads(this.rctx, w.traffic.congestion, 0.95);
      }
      c.drawImage(this.roadsCache, 0, 0, vp.w, vp.h);
    }
    // vias fechadas
    for (let l = 0; l < g.nL; l++) if (g.closed[g.linkFwd[l]]) this.strokeLink(c, l, '#ff2d55', 4, [6, 4]);
    if (s.hoverLink >= 0) this.strokeLink(c, s.hoverLink, 'rgba(255,255,255,0.75)', 4);
    if (s.selectedLink >= 0) this.strokeLink(c, s.selectedLink, '#00e5ff', 5);
    if (vp.k >= 0.5 && s.showAgents) { // semáforos
      const N = w.traffic.nodes, p: [number, number] = [0, 0], r = Math.min(5, 1.5 + vp.k * 1.5);
      for (const A of N.approaches) for (const e of A) {
        const n = g.eTo[e], X0 = vp.toScreenX(g.nodeX[n]), Y0 = vp.toScreenY(g.nodeY[n]); if (X0 < -60 || Y0 < -60 || X0 > vp.w + 60 || Y0 > vp.h + 60) continue;
        g.pointAt(e, Math.max(g.eLen[e] * 0.5, g.eLen[e] - 10), p);
        c.fillStyle = ['#ff3b30', '#ffcc00', '#34e06a'][N.light(e, w.traffic.shownTime(w.clock.t, lead))]; c.beginPath(); c.arc(vp.toScreenX(p[0]), vp.toScreenY(p[1]), r, 0, 6.3); c.fill();
      }
    }
    // linhas de ônibus (custom sempre; OSM só no zoom alto ou camada)
    for (const l of w.transit.lines) {
      if (!l.custom) continue;
      c.strokeStyle = '#ff4fd8'; c.lineWidth = 3; c.beginPath();
      l.edges.forEach((e, i) => { const x0 = vp.toScreenX(g.nodeX[g.eFrom[e]]), y0 = vp.toScreenY(g.nodeY[g.eFrom[e]]); if (i === 0) c.moveTo(x0, y0); else c.lineTo(x0, y0); c.lineTo(vp.toScreenX(g.nodeX[g.eTo[e]]), vp.toScreenY(g.nodeY[g.eTo[e]])); });
      c.stroke();
      l.stopX.forEach((x, i) => { c.fillStyle = '#ff4fd8'; c.fillRect(vp.toScreenX(x) - 3, vp.toScreenY(l.stopY[i]) - 3, 6, 6); });
    }
    // agentes: mapa de calor com zoom baixo, pontos individuais ao aproximar
    if (s.showAgents) {
      const heatA = vp.k >= 0.4 ? 0 : vp.k <= 0.2 ? 1 : (0.4 - vp.k) / 0.2;
      const dotA = vp.k <= 0.12 ? 0 : vp.k >= 0.25 ? 1 : (vp.k - 0.12) / 0.13;
      if (heatA > 0) this.drawHeat(c, heatA);
      if (dotA > 0) {
        const big = vp.k > 0.5 ? 5 : vp.k > 0.25 ? 4 : 3;
        c.globalAlpha = dotA;
        w.agents.forEachMoving((x, y, mode) => {
          const X = vp.toScreenX(x), Y = vp.toScreenY(y);
          if (X < -4 || Y < -4 || X > vp.w + 4 || Y > vp.h + 4) return;
          c.fillStyle = mode === 0 ? '#ffffff' : mode === 3 ? '#ff9ff3' : '#5ee7ff';
          c.fillRect(X - big / 2, Y - big / 2, big, big);
        }, lead);
        c.globalAlpha = 1;
      }
      // ônibus: sempre visíveis (quadrado com contorno)
      c.fillStyle = '#ff4fd8'; c.strokeStyle = '#10141b'; c.lineWidth = 1;
      w.transit.forEachBus((x, y, load) => {
        const X = vp.toScreenX(x), Y = vp.toScreenY(y);
        if (X < -6 || Y < -6 || X > vp.w + 6 || Y > vp.h + 6) return;
        const r = vp.k > 0.25 ? 4 : vp.k > 0.12 ? 3 : 2; void load;
        c.fillRect(X - r, Y - r, r * 2, r * 2); if (r > 2) c.strokeRect(X - r, Y - r, r * 2, r * 2);
      }, lead);
    }
    // rascunho de linha / fantasma de serviço
    if (s.draftStops.length) {
      c.strokeStyle = '#ff4fd8'; c.lineWidth = 2; c.setLineDash([5, 4]); c.beginPath();
      s.draftStops.forEach(([x, y], i) => { const X = vp.toScreenX(x), Y = vp.toScreenY(y); if (i === 0) c.moveTo(X, Y); else c.lineTo(X, Y); });
      c.stroke(); c.setLineDash([]);
      s.draftStops.forEach(([x, y]) => { c.fillStyle = '#ff4fd8'; c.beginPath(); c.arc(vp.toScreenX(x), vp.toScreenY(y), 5, 0, 6.3); c.fill(); });
    }
    if (s.ghost) {
      c.strokeStyle = ['#4da3ff', '#ff5d6c', '#7dd87d', '#ffd166'][s.ghost.type]; c.lineWidth = 2;
      const X = vp.toScreenX(s.ghost.x), Y = vp.toScreenY(s.ghost.y);
      c.beginPath(); c.arc(X, Y, 8, 0, 6.3); c.stroke();
      const r = [480, 600, 480, 480][s.ghost.type] * 6.5 * vp.k * 0.35; // ≈ alcance de ~8–10 min (referência visual)
      c.setLineDash([4, 4]); c.beginPath(); c.arc(X, Y, r, 0, 6.3); c.stroke(); c.setLineDash([]);
    }
    void LOT_KINDS; void ST;
  }
}


const HEAT_CELL = 7;
const HEAT_STOPS: [number, number, number][] = [[20, 60, 160], [0, 190, 255], [255, 230, 60], [255, 110, 30], [255, 255, 255]];
function heatColor(t: number): [number, number, number] {
  const x = Math.max(0, Math.min(0.999, t)) * (HEAT_STOPS.length - 1), i = Math.floor(x), f = x - i;
  const a = HEAT_STOPS[i], b = HEAT_STOPS[i + 1];
  return [a[0] + (b[0] - a[0]) * f, a[1] + (b[1] - a[1]) * f, a[2] + (b[2] - a[2]) * f];
}

function shade(hex: string, f: number): string {
  const n = parseInt(hex.slice(1), 16);
  const r = Math.round(((n >> 16) & 255) * f), g = Math.round(((n >> 8) & 255) * f), b = Math.round((n & 255) * f);
  return `rgb(${r},${g},${b})`;
}
