/** Utilidades geométricas puras (planares, em metros). */

export function polygonArea(xs: ArrayLike<number>, ys: ArrayLike<number>): number {
  let a = 0;
  for (let i = 0, j = xs.length - 1; i < xs.length; j = i++) a += xs[j] * ys[i] - xs[i] * ys[j];
  return Math.abs(a) / 2;
}

export function polygonCentroid(xs: ArrayLike<number>, ys: ArrayLike<number>): [number, number] {
  let sx = 0, sy = 0;
  const n = xs.length;
  for (let i = 0; i < n; i++) { sx += xs[i]; sy += ys[i]; }
  return [sx / n, sy / n];
}

export function pointInPolygon(px: number, py: number, xs: ArrayLike<number>, ys: ArrayLike<number>): boolean {
  let inside = false;
  for (let i = 0, j = xs.length - 1; i < xs.length; j = i++) {
    const yi = ys[i], yj = ys[j];
    if ((yi > py) !== (yj > py) && px < ((xs[j] - xs[i]) * (py - yi)) / (yj - yi) + xs[i]) inside = !inside;
  }
  return inside;
}

/** Douglas–Peucker em polilinha [x0,y0,x1,y1,...]; tolerância em metros. */
export function simplifyLine(pts: number[], tol: number): number[] {
  const n = pts.length / 2;
  if (n <= 2) return pts.slice();
  const keep = new Uint8Array(n);
  keep[0] = keep[n - 1] = 1;
  const stack: [number, number][] = [[0, n - 1]];
  const t2 = tol * tol;
  while (stack.length) {
    const [s, e] = stack.pop()!;
    let maxD = 0, idx = -1;
    const ax = pts[s * 2], ay = pts[s * 2 + 1], bx = pts[e * 2], by = pts[e * 2 + 1];
    const dx = bx - ax, dy = by - ay;
    const L2 = dx * dx + dy * dy;
    for (let i = s + 1; i < e; i++) {
      const px = pts[i * 2], py = pts[i * 2 + 1];
      let t = L2 ? ((px - ax) * dx + (py - ay) * dy) / L2 : 0;
      t = Math.max(0, Math.min(1, t));
      const ex = ax + t * dx - px, ey = ay + t * dy - py;
      const d = ex * ex + ey * ey;
      if (d > maxD) { maxD = d; idx = i; }
    }
    if (maxD > t2 && idx > 0) { keep[idx] = 1; stack.push([s, idx], [idx, e]); }
  }
  const out: number[] = [];
  for (let i = 0; i < n; i++) if (keep[i]) out.push(pts[i * 2], pts[i * 2 + 1]);
  return out;
}

/** Índice espacial em grade uniforme para pontos. */
export class PointGrid {
  private cells = new Map<number, number[]>();
  constructor(private xs: ArrayLike<number>, private ys: ArrayLike<number>, readonly cell = 200) {
    for (let i = 0; i < xs.length; i++) {
      const k = this.key(Math.floor(xs[i] / cell), Math.floor(ys[i] / cell));
      let c = this.cells.get(k);
      if (!c) this.cells.set(k, (c = []));
      c.push(i);
    }
  }
  private key(cx: number, cy: number) { return (cx + 100000) * 200003 + (cy + 100000); }
  /** Índice do ponto mais próximo (ou -1) dentro de maxDist. */
  nearest(x: number, y: number, maxDist = 1e9): number {
    const cx = Math.floor(x / this.cell), cy = Math.floor(y / this.cell);
    let best = -1, bd = maxDist * maxDist;
    const maxR = Math.ceil(maxDist / this.cell);
    for (let r = 0; r <= maxR; r++) {
      if (best >= 0 && (r - 1) * this.cell > Math.sqrt(bd)) break;
      for (let ix = cx - r; ix <= cx + r; ix++) for (let iy = cy - r; iy <= cy + r; iy++) {
        if (Math.max(Math.abs(ix - cx), Math.abs(iy - cy)) !== r) continue;
        const c = this.cells.get(this.key(ix, iy));
        if (!c) continue;
        for (const i of c) {
          const dx = this.xs[i] - x, dy = this.ys[i] - y, d = dx * dx + dy * dy;
          if (d < bd) { bd = d; best = i; }
        }
      }
    }
    return best;
  }
  /** Índices dentro de um raio. */
  within(x: number, y: number, r: number, out: number[] = []): number[] {
    const x0 = Math.floor((x - r) / this.cell), x1 = Math.floor((x + r) / this.cell);
    const y0 = Math.floor((y - r) / this.cell), y1 = Math.floor((y + r) / this.cell);
    const r2 = r * r;
    for (let ix = x0; ix <= x1; ix++) for (let iy = y0; iy <= y1; iy++) {
      const c = this.cells.get(this.key(ix, iy));
      if (!c) continue;
      for (const i of c) { const dx = this.xs[i] - x, dy = this.ys[i] - y; if (dx * dx + dy * dy <= r2) out.push(i); }
    }
    return out;
  }
}

/** Mulberry32 — PRNG determinístico. */
export function makeRng(seed: number) {
  let a = seed >>> 0;
  const next = () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
  return {
    next,
    int: (n: number) => Math.floor(next() * n),
    normal: (mean = 0, sd = 1) => {
      const u = 1 - next(), v = next();
      return mean + sd * Math.sqrt(-2 * Math.log(u)) * Math.cos(2 * Math.PI * v);
    },
    get state() { return a; },
    set state(v: number) { a = v >>> 0; },
  };
}
export type Rng = ReturnType<typeof makeRng>;
