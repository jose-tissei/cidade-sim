import type { RoadGraph } from '../geo/road-graph.ts';

/** altura (m) da pista sobre a via de baixo; inclinação média da rampa; inclinação máxima perto de quem passa por baixo */
export const DECK_H = 6.2;
const GRADE = 0.062, CAP_GRADE = 0.14;

export interface Crossing { up: number; low: number; x: number; y: number; su: number; sl: number }

/**
 * Perfil de altura das vias (o terreno é plano: só pontes e viadutos sobem). Onde uma via de camada maior cruza outra sem se ligar a ela,
 * a de cima fica a DECK_H e desce em rampa ao longo da REDE (ruas ligadas à rampa sobem junto, então nunca há degrau).
 * Dentro do cruzamento (recuos `trim`) a altura é constante: o miolo é plano. Pontes sobre córrego ou ferrovia, que não estão no grafo, ficam no chão.
 */
export class RoadLevels {
  readonly crossings: Crossing[] = [];
  readonly nodeH: Float32Array;
  private hi: Float64Array; private lo: Float64Array;
  private onUp = new Map<number, number[]>(); private onLow = new Map<number, number[]>();
  private raisedL: Uint8Array;

  constructor(private g: RoadGraph, private trim: Float32Array) {
    this.findCrossings();
    for (const c of this.crossings) { push(this.onUp, c.up, this.eff(c.up, c.su)); push(this.onLow, c.low, this.eff(c.low, c.sl)); }
    this.hi = this.spread(this.onUp, DECK_H / GRADE); this.lo = this.spread(this.onLow, DECK_H / CAP_GRADE);
    this.nodeH = Float32Array.from({ length: g.nN }, (_, n) => height(this.hi[n], this.lo[n]));
    this.raisedL = new Uint8Array(g.nL);
    for (let l = 0; l < g.nL; l++) if (this.onUp.has(l) || this.nodeH[g.data.a[l]] > 0 || this.nodeH[g.data.b[l]] > 0) this.raisedL[l] = 1;
  }

  /** alguma parte do trecho sai do chão */
  raised(l: number) { return this.raisedL[l] === 1; }
  /** altura (m) a `s` m do nó `a` do trecho */
  at(l: number, s: number): number {
    if (!this.raisedL[l]) return 0;
    const d = this.g.data, x = this.eff(l, s), rest = this.free(l) - x;
    let h = Math.min(this.hi[d.a[l]] + x, this.hi[d.b[l]] + rest), o = Math.min(this.lo[d.a[l]] + x, this.lo[d.b[l]] + rest);
    for (const c of this.onUp.get(l) ?? []) h = Math.min(h, Math.abs(x - c));
    for (const c of this.onLow.get(l) ?? []) o = Math.min(o, Math.abs(x - c));
    return height(h, o);
  }

  private free(l: number) { return Math.max(0, this.g.linkPlen[l] - this.trim[l * 2] - this.trim[l * 2 + 1]); }
  private eff(l: number, s: number) { return Math.max(0, Math.min(this.free(l), s - this.trim[l * 2])); }

  /** distância pela rede (sem contar o miolo dos cruzamentos) até o cruzamento em desnível mais próximo */
  private spread(src: Map<number, number[]>, max: number): Float64Array {
    const { g } = this, d = g.data, D = new Float64Array(g.nN).fill(1e9), inc: Map<number, number[]> = new Map(), Q: [number, number][] = [];
    for (let l = 0; l < g.nL; l++) { push(inc, d.a[l], l); push(inc, d.b[l], l); }
    const relax = (n: number, v: number) => { if (v < D[n] && v < max) { D[n] = v; Q.push([v, n]); } };
    for (const [l, xs] of src) for (const x of xs) { relax(d.a[l], x); relax(d.b[l], this.free(l) - x); }
    while (Q.length) {
      let k = 0; for (let i = 1; i < Q.length; i++) if (Q[i][0] < Q[k][0]) k = i;
      const [v, n] = Q[k]; Q[k] = Q[Q.length - 1]; Q.pop(); if (v > D[n]) continue;
      for (const l of inc.get(n)!) relax(d.a[l] === n ? d.b[l] : d.a[l], v + this.free(l));
    }
    return D;
  }

  private findCrossings() {
    const { g } = this, d = g.data, L = d.layer; if (!L) return;
    const box = (l: number) => { let x0 = 1e9, y0 = 1e9, x1 = -1e9, y1 = -1e9; for (let i = d.geomOff[l]; i < d.geomOff[l + 1]; i++) { const x = d.geom[i * 2], y = d.geom[i * 2 + 1]; x0 = Math.min(x0, x); x1 = Math.max(x1, x); y0 = Math.min(y0, y); y1 = Math.max(y1, y); } return [x0, y0, x1, y1]; };
    const B = Array.from({ length: g.nL }, (_, l) => box(l));
    for (let u = 0; u < g.nL; u++) if (L[u] > 0) for (let l = 0; l < g.nL; l++) {
      if (L[l] >= L[u] || B[l][0] > B[u][2] || B[l][2] < B[u][0] || B[l][1] > B[u][3] || B[l][3] < B[u][1]) continue;
      if (d.a[l] === d.a[u] || d.a[l] === d.b[u] || d.b[l] === d.a[u] || d.b[l] === d.b[u]) continue;
      let su = 0;
      for (let i = d.geomOff[u]; i + 1 < d.geomOff[u + 1]; i++) {
        const ax = d.geom[i * 2], ay = d.geom[i * 2 + 1], rx = d.geom[i * 2 + 2] - ax, ry = d.geom[i * 2 + 3] - ay, R = Math.hypot(rx, ry); let sl = 0;
        for (let j = d.geomOff[l]; j + 1 < d.geomOff[l + 1]; j++) {
          const bx = d.geom[j * 2], by = d.geom[j * 2 + 1], qx = d.geom[j * 2 + 2] - bx, qy = d.geom[j * 2 + 3] - by, S = Math.hypot(qx, qy), D = rx * qy - ry * qx;
          if (Math.abs(D) > 1e-6) {
            const t = ((bx - ax) * qy - (by - ay) * qx) / D, v = ((bx - ax) * ry - (by - ay) * rx) / D;
            if (t >= 0 && t <= 1 && v >= 0 && v <= 1) this.crossings.push({ up: u, low: l, x: ax + rx * t, y: ay + ry * t, su: su + R * t, sl: sl + S * v });
          }
          sl += S;
        }
        su += R;
      }
    }
  }
}
const push = (m: Map<number, number[]>, k: number, v: number) => { const a = m.get(k); if (a) a.push(v); else m.set(k, [v]); };
/** `hi` = distância até o viaduto, `lo` = distância até o ponto em que se passa por baixo de um */
function height(hi: number, lo: number) {
  const f = Math.max(0, Math.min(1, 1 - (hi * GRADE) / DECK_H)), c = Math.max(0, Math.min(1, (lo * CAP_GRADE) / DECK_H));
  return Math.min(f * f * (3 - 2 * f), c * c * (3 - 2 * c)) * DECK_H;
}
