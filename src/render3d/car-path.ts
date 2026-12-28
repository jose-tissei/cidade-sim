import type { World } from '../sim/world.ts';
import { LANE } from './ground.ts';
import type { RoadMesh } from './roads-mesh.ts';

export interface CarPose { x: number; y: number; z: number; dx: number; dy: number; slope: number }
interface Side { x: number; y: number; dx: number; dy: number }

/**
 * Trajetória desenhada: posição do modelo (trajeto + distância) → ponto na faixa, com parada na linha de retenção e curva suave no cruzamento.
 * No modelo o cruzamento é um ponto; aqui o trecho do carro vai da retenção anterior até a próxima, então nada salta ao trocar de aresta.
 */
export class CarPath {
  private p: [number, number] = [0, 0]; private q: [number, number] = [0, 0];
  private A: Side = { x: 0, y: 0, dx: 0, dy: 0 }; private B: Side = { x: 0, y: 0, dx: 0, dy: 0 };
  constructor(private w: World, private roads: RoadMesh) {}

  private trimAt(e: number, end: 0 | 1) { const g = this.w.graph; return this.roads.trim[g.eLink[e] * 2 + (g.eRev[e] ? 1 - end : end)]; }
  /** quanto antes do fim (end=1) ou depois do começo (end=0) a curva atua */
  private zone(e: number, end: 0 | 1) { const L = this.w.graph.linkPlen[this.w.graph.eLink[e]]; return Math.min(L * 0.48, Math.max(5, this.trimAt(e, end))); }
  /** recuo de quem para no fim da aresta: linha de retenção + meio carro */
  private stop(e: number) { return Math.min(this.w.graph.linkPlen[this.w.graph.eLink[e]] * 0.7, this.roads.stopDist(e) + 2.4); }

  /** `k` escolhe a faixa; `right` = encosta à direita (ônibus); `extra` = afastamento lateral a mais (ponto de ônibus) */
  pose(P: number[], i: number, d: number, k: number, right: boolean, extra: number, out: CarPose) {
    const g = this.w.graph; let e = P[i], L = g.linkPlen[g.eLink[e]];
    // modelo [0, L] → desenho [-parada anterior, L - parada], sem mexer no espaçamento da fila
    const back = i ? this.stop(P[i - 1]) : -Math.min(L * 0.25, this.trimAt(e, 0)), T = L - this.stop(e) + back, keep = Math.min(L / 2, T * 0.7), m = (d / g.eLen[e]) * L;
    let s = (m > L - keep ? T - (L - m) : (m * (T - keep)) / (L - keep)) - back;
    if (s < 0 && i) { e = P[--i]; L = g.linkPlen[g.eLink[e]]; s = Math.max(0, s + L); }
    const z1 = this.zone(e, 1), z0 = this.zone(e, 0);
    if (i + 1 < P.length && s > L - z1) this.turn(e, L - z1, P[i + 1], this.zone(P[i + 1], 0), (s - L + z1) / (z1 + this.zone(P[i + 1], 0)), k, right, out);
    else if (i && s < z0) { const f = P[i - 1], zf = this.zone(f, 1); this.turn(f, g.linkPlen[g.eLink[f]] - zf, e, z0, (zf + s) / (zf + z0), k, right, out); }
    else { const a = this.A; this.side(e, s, k, right, a); out.x = a.x; out.y = a.y; out.dx = a.dx; out.dy = a.dy; }
    if (extra) { out.x += out.dy * extra; out.y -= out.dx * extra; }
    out.z = this.z(e, s); out.slope = out.z > 0.01 ? (this.z(e, Math.min(L, s + 1.5)) - this.z(e, Math.max(0, s - 1.5))) / 3 : 0;
  }
  z(e: number, s: number) { const g = this.w.graph, l = g.eLink[e]; return this.roads.levels.at(l, g.eRev[e] ? g.linkPlen[l] - s : s); }

  /** ponto na faixa e direção da via a s m do começo da aresta */
  private side(e: number, s: number, k: number, right: boolean, o: Side) {
    const g = this.w.graph, l = g.eLink[e], f = g.eLen[e] / g.linkPlen[l], L = g.linkPlen[l], h = Math.min(2, L / 2), c = Math.max(h, Math.min(L - h, s));
    g.pointAt(e, (c - h) * f, this.p); g.pointAt(e, (c + h) * f, this.q);
    const D = Math.hypot(this.q[0] - this.p[0], this.q[1] - this.p[1]) || 1; o.dx = (this.q[0] - this.p[0]) / D; o.dy = (this.q[1] - this.p[1]) / D;
    g.pointAt(e, s * f, this.p);
    const n = g.eLanes[e], lane = right ? n - 1 : k % g.carLanes(e), lat = g.linkBwd[l] >= 0 ? (lane + 0.5) * LANE : (lane + 0.5 - n / 2) * LANE; // trafega pela direita
    o.x = this.p[0] + o.dy * lat; o.y = this.p[1] - o.dx * lat;
  }
  /** curva de Hermite entre a saída de uma aresta e a entrada da outra; aproxima um arco de círculo */
  private turn(e: number, s0: number, f: number, s1: number, u: number, k: number, right: boolean, o: CarPose) {
    const { A, B } = this; this.side(e, s0, k, right, A); this.side(f, s1, k, right, B);
    const cos = Math.max(-1, Math.min(1, A.dx * B.dx + A.dy * B.dy)), m = (Math.hypot(B.x - A.x, B.y - A.y) * 2) / (1 + Math.sqrt((1 + cos) / 2)), u2 = u * u, u3 = u2 * u;
    const a = 2 * u3 - 3 * u2 + 1, b = (u3 - 2 * u2 + u) * m, c = 3 * u2 - 2 * u3, d = (u3 - u2) * m;
    o.x = a * A.x + b * A.dx + c * B.x + d * B.dx; o.y = a * A.y + b * A.dy + c * B.y + d * B.dy;
    const a1 = 6 * u2 - 6 * u, b1 = (3 * u2 - 4 * u + 1) * m, d1 = (3 * u2 - 2 * u) * m, x = a1 * (A.x - B.x) + b1 * A.dx + d1 * B.dx, y = a1 * (A.y - B.y) + b1 * A.dy + d1 * B.dy, q = Math.hypot(x, y);
    if (q > 1e-3) { o.dx = x / q; o.dy = y / q; } else { o.dx = A.dx; o.dy = A.dy; }
  }
}
