import type { World } from '../sim/world.ts';
import { makeRng } from '../geo/geom.ts';
import { CYCLE_S, gapCapacity } from './intersections.ts';
import { JAM_M, satOf } from './traffic-system.ts';

/** movimento da rede num instante: carros por hora e espera (s) por aresta */
export interface PeakSnap { inflow: Float32Array; wait: Float32Array; /** faixas naquele dia */ lanes: Uint8Array }
export interface PreviewCar { path: number[]; cum: number[]; /** m desde o começo do trajeto */ s: number; v: number; lane: number; id: number }
interface Approach { e: number; chain: number[]; len: number; lanes: number; Q: PreviewCar[][]; next: number; rate: number; outside: number; /** maior fila do ciclo passado e do atual */ was: number; now: number; /** até onde a fila de fora cresce */ most: number; free: number[]; exits: { path: number[]; w: number }[]; heat: Float32Array }

const DT = 0.5, REACH_M = 320, EXIT_M = 160, ACC = 3, BRAKE = 3, SLOW = 1.5;
/** trecho (m) de cada quadradinho do mapa de calor, e a memória dele (s) */
export const HEAT_M = 8; const HEAT_S = 75;

const head = (w: World, e: number) => { const g = w.graph; return Math.atan2(g.nodeY[g.eTo[e]] - g.nodeY[g.eFrom[e]], g.nodeX[g.eTo[e]] - g.nodeX[g.eFrom[e]]); };
/** arestas pela mesma via até `dist` m antes do fim de `e`, começando por ela */
export function upstream(w: World, e: number, dist: number): number[] {
  const g = w.graph, out: number[] = []; let c = e, d = 0;
  for (let q = 0; q < 14 && d < dist; q++) {
    out.push(c); d += g.eLen[c]; const from = g.eFrom[c], h = head(w, c); let best = -1, bs = 0.35;
    for (const l of g.linksAt(from)) for (const f of [g.linkFwd[l], g.linkBwd[l]]) if (f >= 0 && g.eTo[f] === from && l !== g.eLink[c] && !out.includes(f)) { const v = Math.cos(head(w, f) - h) + (g.data.nameIdx[l] === g.data.nameIdx[g.eLink[c]] ? 0.3 : -0.5); if (v > bs) { bs = v; best = f; } }
    if (best < 0) break; c = best;
  }
  return out;
}

/**
 * Replay de UM cruzamento: os carros chegam no ritmo gravado em `snap` (que o replay vai atualizando) e obedecem ao controle de AGORA (tempo do
 * sinal, faixas, preferência), então a fila reage na hora ao que o jogador muda. É só imagem: não mexe na simulação da cidade nem no resultado das 9h.
 */
export class JunctionPreview {
  t: number; readonly edges = new Set<number>(); private A: Approach[] = []; private rng = makeRng(7); private nextId = 0; private acc = 0; private sig = '';
  constructor(private w: World, readonly nodes: number[], readonly approaches: number[], private snap: PeakSnap, /** hora de começo (s do dia); os 8 min antes dela formam a fila */ start = 480) {
    this.t = Math.round((start - 480) / DT) * DT; this.build(); for (let i = 0; i < 480 / DT; i++) this.step();
  }
  /** o que muda o trajeto ou a largura; o tempo do sinal é lido a cada passo */
  private layout() { const g = this.w.graph; return this.approaches.map((e) => `${g.carLanes(e)}${g.closed[e]}`).join() + this.w.traffic.nodes.version; }
  private build() {
    const { w } = this, g = w.graph, old = this.A; this.sig = this.layout(); this.A = []; this.edges.clear();
    for (const e of this.approaches) {
      const lanes = Math.max(1, g.carLanes(e)), up = upstream(w, e, REACH_M); let n = 1; while (n < up.length && g.carLanes(up[n]) >= lanes) n++; // onde a via estreita, a fila sai da vista
      const chain = up.slice(0, n).reverse(), len = chain.reduce((a, x) => a + g.eLen[x], 0), q = this.snap.inflow[e] / 3600, was = old.find((a) => a.e === e), exits = this.exits(e);
      this.A.push({ e, chain, len, lanes, was: 0, now: 0, most: Math.max(5, Math.round(q * this.snap.wait[e])), Q: Array.from({ length: lanes }, () => []), next: this.t, rate: g.closed[e] ? 0 : q * (1 + this.snap.wait[e] / 600), outside: was ? Math.min(40, was.outside + was.Q.flat().filter((c) => c.s < was.len).length) : Math.round(q * this.snap.wait[e]), free: Array(lanes).fill(0), exits, heat: new Float32Array(Math.max(1, Math.floor(len / HEAT_M))) });
      for (const x of chain) this.edges.add(x); for (const o of exits) for (const x of o.path) this.edges.add(x);
    }
  }
  /** saídas possíveis: seguir em frente é o mais comum; ninguém volta por onde veio */
  private exits(e: number) {
    const { w } = this, g = w.graph, inside = new Set(this.nodes), out: { path: number[]; w: number }[] = [], h = head(w, e), seen = new Set([g.eTo[e]]), Q: number[][] = [[]];
    while (Q.length) {
      const p = Q.shift()!, n = p.length ? g.eTo[p[p.length - 1]] : g.eTo[e];
      for (let k = g.outStart[n]; k < g.outStart[n + 1]; k++) {
        const f = g.outEdges[k], last = p.length ? p[p.length - 1] : e; if (g.eLink[f] === g.eLink[last] || g.closed[f]) continue;
        if (inside.has(g.eTo[f])) { if (!seen.has(g.eTo[f])) { seen.add(g.eTo[f]); Q.push([...p, f]); } continue; }
        const c = Math.cos(head(w, f) - h); if (c > -0.7) out.push({ path: [...p, ...this.ahead(f)], w: c > 0.7 ? 6 : 1 });
      }
    }
    return out.length ? out : [{ path: [], w: 1 }];
  }
  private ahead(f: number) {
    const { w } = this, g = w.graph, out = [f]; let d = g.eLen[f];
    while (d < EXIT_M && out.length < 8) { const c = out[out.length - 1], n = g.eTo[c], h = head(w, c); let best = -1, bs = 0.5; for (let k = g.outStart[n]; k < g.outStart[n + 1]; k++) { const x = g.outEdges[k], v = Math.cos(head(w, x) - h); if (v > bs && g.eLink[x] !== g.eLink[c]) { bs = v; best = x; } } if (best < 0) break; out.push(best); d += g.eLen[best]; }
    return out;
  }

  /** o movimento em `snap` mudou */
  feed() { const { inflow, wait } = this.snap, g = this.w.graph; for (const a of this.A) { const q = inflow[a.e] / 3600; a.most = Math.max(5, Math.round(q * wait[a.e])); a.rate = g.closed[a.e] ? 0 : q * (1 + wait[a.e] / 600); if (a.next > this.t + 60) a.next = this.t; } }
  /** avança `s` segundos simulados */
  advance(s: number) { this.acc = Math.min(40, this.acc + s); while (this.acc >= DT) { this.acc -= DT; this.step(); } }
  /** s já passados desde o último passo: o desenho adianta os carros por este tanto */
  get lead() { return this.acc; }

  private step() {
    if (this.layout() !== this.sig) this.build();
    const { w, t } = this, g = w.graph, N = w.traffic.nodes, k = DT / HEAT_S;
    for (const a of this.A) {
      const sig = N.sig[a.e] >= 0, sat = satOf(g.eCls[a.e]), give = !sig && !N.inner[a.e] && N.yields(a.e), open = !sig || N.light(a.e, t) === 2;
      // quem cede: a mesma capacidade por brechas do modelo; nos demais, o ritmo sai do próprio arranque da fila
      const S = this.snap, gap = give ? Math.min(sat, (gapCapacity(N.conflicting(a.e, S.inflow)) * Math.min(2, a.lanes)) / a.lanes) : sat;
      // sem semáforo e com espera longa, a saída já estava no limite (falta de brecha ou fila adiante): por faixa, não passa mais do que passou
      const use = (n: number) => (give ? Math.min(2, n) : n), limit = ((S.inflow[a.e] / 3600) * use(a.lanes)) / use(Math.max(1, S.lanes[a.e])) / a.lanes; // na brecha, a terceira faixa não ajuda
      const every = sig ? 0 : 1 / Math.max(0.02, S.wait[a.e] > 40 ? Math.min(gap, limit) : gap), T = 1 / sat - 0.85;
      while (a.rate > 0 && a.next <= t) { a.outside++; a.next += -Math.log(1 - this.rng.next() * 0.98) / a.rate; }
      a.outside = Math.min(a.most, a.outside);
      for (let i = 0; i < a.lanes && a.outside >= 1; i++) { // entra na faixa com menos gente
        const q = a.Q.reduce((m, x) => (x.length < m.length ? x : m)), back = q[q.length - 1]; if (back && back.s < JAM_M * 1.2) break;
        let r = this.rng.next() * a.exits.reduce((s, x) => s + x.w, 0), o = a.exits[0]; for (const x of a.exits) { o = x; if ((r -= x.w) <= 0) break; }
        const path = [...a.chain, ...o.path], cum = [0]; for (const e of path) cum.push(cum[cum.length - 1] + g.eLen[e]);
        q.push({ path, cum, s: 0, v: Math.min(g.eVf[path[0]], back ? Math.max(2, (back.s - JAM_M) / T) : 99), lane: a.Q.indexOf(q), id: this.nextId++ }); a.outside--;
      }
      const stopped = new Float32Array(a.heat.length); let held = a.outside;
      a.Q.forEach((q, lane) => {
        for (let i = 0; i < q.length; i++) {
          const c = q[i], lead = q[i - 1], before = c.s < a.len; let j = 0; while (j < c.path.length - 1 && c.s >= c.cum[j + 1]) j++;
          let v = Math.min(c.v + ACC * DT, g.eVf[c.path[j]]);
          if (lead) { const gap = Math.max(0, lead.s - c.s - JAM_M); v = Math.min(v, Math.max(gap / T, Math.min(1, gap / DT))); }
          if (before && (!open || t < a.free[lane])) { const gap = Math.max(0, a.len - 0.2 - c.s), brake = (c.v * c.v) / (2 * BRAKE); if (gap >= brake * 0.6 || c.v < 8) v = Math.min(v, Math.sqrt(2 * BRAKE * gap) * 0.9, gap / DT); } // perto demais no amarelo: passa
          c.v = v; c.s += v * DT; if (before && c.s >= a.len && every) a.free[lane] = t + every;
          if (before && v < SLOW) { held++; const h = Math.floor((a.len - c.s) / HEAT_M); if (h >= 0 && h < stopped.length) stopped[h] += 1 / a.lanes; }
        }
        while (q.length && q[0].s >= q[0].cum[q[0].cum.length - 1]) q.shift();
      });
      a.now = Math.max(a.now, held); if (Math.floor(t / CYCLE_S) !== Math.floor((t + DT) / CYCLE_S)) { a.was = a.now; a.now = 0; }
      for (let h = 0; h < stopped.length; h++) a.heat[h] += (Math.min(1, stopped[h]) - a.heat[h]) * k;
    }
    this.t += DT;
  }

  /** cada carro na tela: trajeto, trecho atual e distância nele */
  forEach(f: (path: number[], i: number, d: number, c: PreviewCar) => void) {
    for (const a of this.A) for (const q of a.Q) for (let n = 0; n < q.length; n++) {
      const c = q[n], end = c.cum[c.cum.length - 1]; let s = c.s + c.v * this.acc; if (c.s < a.len && c.v < SLOW) s = Math.min(s, a.len); if (s >= end) continue;
      let i = 0; while (i < c.path.length - 1 && s >= c.cum[i + 1]) i++; f(c.path, i, s - c.cum[i], c);
    }
  }
  /** calor de cada chegada: `heat[i]` = parcela do tempo com carro parado de i×8 m a (i+1)×8 m da faixa de retenção */
  get heat(): { e: number; chain: number[]; heat: Float32Array }[] { return this.A; }
  /** a maior fila nestas chegadas no último ciclo do semáforo, contando quem não cabe na vista: a fila de cada instante some a cada verde */
  queue(edges: number[]) { return this.A.reduce((n, a) => n + (edges.includes(a.e) ? Math.max(a.was, a.now) : 0), 0); }
  /** muda quando o desenho do calor precisa ser refeito */
  get shape() { return this.sig; }
}
