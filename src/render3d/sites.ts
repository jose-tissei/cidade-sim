import type { World } from '../sim/world.ts';
import { buildingAt, ringArea, type BuildingCell, type BuildingStore } from '../predios/store.ts';
import { FISCAL } from '../economia/params.ts';
import type { Site } from '../servicos/services-system.ts';
import { linkWidth } from './ground.ts';

export type { Site };
/** o ponto está no terreno (com folga m)? */
export const inSite = (s: Site, x: number, y: number, m = 0) => { const ex = x - s.x, ey = y - s.y, f = -(ex * s.nx + ey * s.ny), l = ex * -s.ny + ey * s.nx; return f > -m && f < s.d + m && Math.abs(l) < s.w / 2 + m; };
/** prédios da célula que ocupam o terreno */
export function inTheWay(s: Site, c: BuildingCell): number[] {
  const R = Math.hypot(s.w / 2, s.d), out: number[] = [], sx = s.x - c.cx, sy = s.y - c.cy; let hit: Set<number> | null = null;
  for (let b = 0; b < c.n; b++) {
    if (c.box[b * 4] > sx + R || c.box[b * 4 + 2] < sx - R || c.box[b * 4 + 1] > sy + R || c.box[b * 4 + 3] < sy - R) continue;
    let on = false; for (let i = c.off[b]; i < c.off[b + 1] && !on; i++) on = inSite(s, c.cx + c.ring[i * 2], c.cy + c.ring[i * 2 + 1]);
    if (!on) { // o terreno pode estar todo dentro de um prédio grande
      if (!hit) { hit = new Set(); for (let i = -2; i <= 2; i++) for (let j = 0; j <= 4; j++) { const l = (i / 4) * s.w, f = (j / 4) * s.d, k = buildingAt(c, s.x - s.ny * l - s.nx * f, s.y + s.nx * l - s.ny * f); if (k >= 0) hit.add(k); } }
      on = hit.has(b);
    }
    if (on) out.push(b);
  }
  return out;
}

/**
 * Procura, em volta do ponto escolhido, um terreno de frente para uma rua que não invada outra rua e tire o mínimo de prédios.
 * Reserva para quando não há lotes por perto (ou num jogo salvo antigo, sem terreno guardado).
 */
export function findSite(w: World, cells: BuildingCell[], named: (c: BuildingCell, b: number) => boolean, x: number, y: number, W: number, D: number, taken: Site[], raised: (l: number) => boolean, reach = 90): Site {
  const g = w.graph, d = g.data, P: number[] = [], near: [number, number, number][] = [], far = reach + Math.hypot(W, D);
  for (let l = 0; l < g.nL; l++) for (let i = d.geomOff[l] + 1; i < d.geomOff[l + 1]; i++) {
    const ax = d.geom[i * 2 - 2], ay = d.geom[i * 2 - 1], bx = d.geom[i * 2], by = d.geom[i * 2 + 1];
    if (Math.min(ax, bx) > x + far || Math.max(ax, bx) < x - far || Math.min(ay, by) > y + far || Math.max(ay, by) < y - far) continue;
    const L = Math.hypot(bx - ax, by - ay); if (L < 0.5) continue; const h = linkWidth(w, l) / 2, n = Math.max(1, Math.ceil(L / 4));
    for (let k = 0; k <= n; k++) near.push([ax + ((bx - ax) * k) / n, ay + ((by - ay) * k) / n, h]);
    if (L > 12 && d.cls[l] >= 1 && !raised(l)) for (let s = 6; s < L - 5; s += 6) for (const q of [-1, 1]) { const nx = ((by - ay) / L) * q, ny = (-(bx - ax) / L) * q; P.push(ax + ((bx - ax) * s) / L - nx * (h + 2.6), ay + ((by - ay) * s) / L - ny * (h + 2.6), nx, ny); }
  }
  let best: Site | null = null, bc = Infinity;
  const cand: [number, Site][] = []; for (let i = 0; i < P.length; i += 4) { const s: Site = { x: P[i], y: P[i + 1], nx: P[i + 2], ny: P[i + 3], w: W, d: D }, c = Math.hypot(s.x - s.nx * D * 0.5 - x, s.y - s.ny * D * 0.5 - y); if (c < reach) cand.push([c, s]); }
  cand.sort((a, b) => a[0] - b[0]);
  for (const [c0, s] of cand) {
    if (c0 >= bc) break; // o resto está mais longe do que o melhor custo
    if (near.some(([px, py, h]) => inSite(s, px, py, h + 1)) || taken.some((o) => Math.hypot(o.x - s.x, o.y - s.y) < 45)) continue;
    let c = c0; for (const q of cells) for (const b of inTheWay(s, q)) c += (ringArea(q, b) * q.height[b]) / 40 + (named(q, b) ? 400 : 0);
    if (c < bc) { bc = c; best = s; }
  }
  return best ?? { x, y: y - D / 2, nx: 0, ny: -1, w: W, d: D };
}

/** Um terreno à venda: o que há nele, quanto custa e quem ele atende. */
export interface Offer {
  site: Site; /** centro do terreno: é daqui que se mede quem chega a pé */ x: number; y: number;
  lots: number; /** prédios que saem */ gone: number; land: number; street: string;
  /** moradores que passam a chegar a pé; parcela atendida na área do pedido (NaN sem pedido) */
  gain: number; served: number;
  tag: string;
}
interface Shape { box: [number, number, number, number]; ring: number[]; area: number; keep: boolean; cost: number }
const has = (s: Shape, x: number, y: number) => { if (x < s.box[0] || y < s.box[1] || x > s.box[2] || y > s.box[3]) return false; let on = false; const R = s.ring; for (let i = 0, j = R.length - 2; i < R.length; j = i, i += 2) if ((R[i + 1] > y) !== (R[j + 1] > y) && x < ((R[j] - R[i]) * (y - R[i + 1])) / (R[j + 1] - R[i + 1]) + R[i]) on = !on; return on; };

/**
 * Procura terrenos à venda em volta de um ponto, nos lotes reais da prefeitura. Um ponto de partida por `step`, para não travar a tela.
 * Fora da busca: praças e áreas sem lote, prédios com nome, altos ou grandes. Preços são inventados (ver params.ts).
 */
export class SiteSearch {
  private seeds: [number, number][] = [[0, 0]]; private found: Offer[] = []; private tries = 0; done = false;
  constructor(private w: World, readonly type: number, readonly x: number, readonly y: number, private r: number, private store: BuildingStore, private lots: BuildingStore, private taken: Site[], private raised: (l: number) => boolean, private zone?: { x: number; y: number; r: number }) {
    if (r > 150) for (const q of [0.36, 0.72]) for (let i = 0; i < 6; i++) { const a = ((i + q) * Math.PI) / 3; this.seeds.push([Math.cos(a) * r * q, Math.sin(a) * r * q]); }
  }
  step() {
    if (this.done) return; const s = this.seeds[0]; if (!s) { this.done = true; return; } const X = this.x + s[0], Y = this.y + s[1], kb = this.store.keysNear(X, Y, 160), kl = this.lots.keysNear(X, Y, 160), B = this.store.request(kb), L = this.lots.request(kl);
    if ((B.length < kb.length || L.length < kl.length) && this.tries++ < 600) return; // espera os dados do bairro
    this.tries = 0; this.seeds.shift(); const o = this.near(X, Y, B, L); if (o && !this.found.some((p) => Math.hypot(p.x - o.x, p.y - o.y) < 45)) this.found.push(o);
  }
  private shapes(cells: BuildingCell[], X: number, Y: number, f: (c: BuildingCell, b: number, area: number) => [boolean, number]): Shape[] {
    const out: Shape[] = []; for (const c of cells) for (let b = 0; b < c.n; b++) { const x0 = c.box[b * 4] + c.cx, y0 = c.box[b * 4 + 1] + c.cy, x1 = c.box[b * 4 + 2] + c.cx, y1 = c.box[b * 4 + 3] + c.cy; if (x0 > X + 150 || x1 < X - 150 || y0 > Y + 150 || y1 < Y - 150) continue; const ring: number[] = []; for (let i = c.off[b]; i < c.off[b + 1]; i++) ring.push(c.ring[i * 2] + c.cx, c.ring[i * 2 + 1] + c.cy); const area = ringArea(c, b), [keep, cost] = f(c, b, area); out.push({ box: [x0, y0, x1, y1], ring, area, keep, cost }); } return out;
  }
  /** o melhor terreno a até 100 m do ponto: barato e perto */
  private near(X: number, Y: number, B: BuildingCell[], L: BuildingCell[]): Offer | null {
    const { w } = this, g = w.graph, d = g.data, [W, D] = FISCAL.facilityLot[this.type], reach = 100, far = reach + Math.hypot(W, D), road: number[] = [], cand: [Site, number][] = [];
    for (let l = 0; l < g.nL; l++) for (let i = d.geomOff[l] + 1; i < d.geomOff[l + 1]; i++) {
      const ax = d.geom[i * 2 - 2], ay = d.geom[i * 2 - 1], bx = d.geom[i * 2], by = d.geom[i * 2 + 1]; if (Math.min(ax, bx) > X + far || Math.max(ax, bx) < X - far || Math.min(ay, by) > Y + far || Math.max(ay, by) < Y - far) continue;
      const S = Math.hypot(bx - ax, by - ay); if (S < 0.5) continue; const h = linkWidth(w, l) / 2, n = Math.max(1, Math.ceil(S / 4)); for (let k = 0; k <= n; k++) road.push(ax + ((bx - ax) * k) / n, ay + ((by - ay) * k) / n, h);
      if (S > 12 && d.cls[l] >= 2 && !this.raised(l)) for (let s = 6; s < S - 5; s += 6) for (const q of [-1, 1]) { const nx = ((by - ay) / S) * q, ny = (-(bx - ax) / S) * q, x = ax + ((bx - ax) * s) / S - nx * (h + 2.6), y = ay + ((by - ay) * s) / S - ny * (h + 2.6); if (Math.hypot(x - (nx * D) / 2 - X, y - (ny * D) / 2 - Y) < reach) cand.push([{ x, y, nx, ny, w: W, d: D }, l]); }
    }
    const homes = this.shapes(B, X, Y, (c, b, a) => [!!this.store.name(c, b) || c.height[b] > 9 || a > 450 || c.use[b] >= 4 && c.use[b] <= 6, a * Math.max(1, Math.round(c.height[b] / 3.2)) * FISCAL.buyoutM2]), lots = this.shapes(L, X, Y, () => [false, 0]);
    let best: Offer | null = null, bs = Infinity;
    for (const [s, l] of cand) {
      if (this.taken.some((o) => Math.hypot(o.x - s.x, o.y - s.y) < 45)) continue;
      let bad = false; for (let i = 0; i < road.length && !bad; i += 3) bad = inSite(s, road[i], road[i + 1], road[i + 2] + 1); if (bad) continue;
      const cx = s.x - (s.nx * D) / 2, cy = s.y - (s.ny * D) / 2, R = Math.hypot(W, D) / 2, P: [number, number][] = []; for (let i = -2; i <= 2; i++) for (let j = 0; j <= 4; j++) { const a = (i / 4.2) * W, f = ((j + 0.15) / 4.3) * D; P.push([s.x - s.ny * a - s.nx * f, s.y + s.nx * a - s.ny * f]); }
      const close = (o: Shape) => !(o.box[0] > cx + R || o.box[2] < cx - R || o.box[1] > cy + R || o.box[3] < cy - R), T = lots.filter(close), own = new Set<Shape>(); let ok = 0; for (const p of P) { const t = T.find((o) => has(o, p[0], p[1])); if (t) { ok++; own.add(t); } } if (ok < P.length * 0.84) continue; // praça, canteiro ou área sem lote
      let cost = 0, gone = 0; for (const h of homes) if (close(h) && (h.ring.some((_, i) => !(i & 1) && inSite(s, h.ring[i], h.ring[i + 1])) || P.some((p) => has(h, p[0], p[1])))) { if (h.keep) { bad = true; break; } if (h.area > 12) gone++; cost += h.cost; } if (bad) continue;
      const land = Math.round((W * D * w.econ.landPrice(cx, cy) * (d.cls[l] <= 4 ? FISCAL.landAvenue : 1) + cost) / 1e5) * 1e5, v = land / 1e4 + Math.hypot(cx - X, cy - Y) * 0.5; if (v < bs) { bs = v; best = { site: s, x: cx, y: cy, lots: own.size, gone, land, street: d.nameIdx[l] >= 0 ? g.name(l) : 'rua sem nome', gain: 0, served: NaN, tag: '' }; }
    }
    return best && Object.assign(best, w.services.whatIf(this.type, best.x, best.y, this.zone));
  }
  /** até `n` terrenos bem diferentes entre si; os que cumprem a meta vêm antes */
  offers(goal = 0, n = 3): Offer[] {
    const L = this.found.map((o) => ({ ...o, tag: '' })), ok = (o: Offer) => !(o.served < goal), out: Offer[] = [], apart = (o: Offer, m: number) => out.every((p) => Math.hypot(p.x - o.x, p.y - o.y) >= m), gap = Math.min(300, this.r * 0.6), add = (o: Offer | undefined, tag: string) => { if (o && out.length < n && !out.includes(o)) { o.tag = tag; out.push(o); } };
    L.sort((a, b) => +ok(b) - +ok(a) || a.land - b.land); const good = L.filter(ok); add(good[0], 'Mais barato'); add(good.filter((o) => apart(o, gap)).sort((a, b) => b.gain - a.gain)[0], 'Atende mais gente'); for (const m of [gap, gap / 2]) for (const o of L) if (apart(o, m)) add(o, ok(o) ? 'Outra opção' : 'Longe demais');
    if (out[1]?.tag === 'Atende mais gente' && out[1].gain <= Math.max(...out.filter((o) => o !== out[1]).map((o) => o.gain))) out[1].tag = 'Outra opção';
    if (!out.length) { const [W, D] = FISCAL.facilityLot[this.type], site = findSite(this.w, this.store.request(this.store.keysNear(this.x, this.y, 130)), (c, b) => !!this.store.name(c, b), this.x, this.y, W, D, this.taken, this.raised); out.push({ site, x: site.x - (site.nx * D) / 2, y: site.y - (site.ny * D) / 2, lots: 1, gone: 0, land: this.w.econ.lotCost(this.type, this.x, this.y), street: '', ...this.w.services.whatIf(this.type, this.x, this.y, this.zone), tag: 'No lugar pedido' }); }
    return out;
  }
}
