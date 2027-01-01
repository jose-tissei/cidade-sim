import type { RoadGraph } from '../geo/road-graph.ts';

/** Heap binário mínimo (chave Float32, valor Int32) com inserção preguiçosa (decrease-key por duplicata). */
class MinHeap {
  keys: Float64Array; vals: Int32Array; n = 0;
  constructor(cap: number) { this.keys = new Float64Array(cap); this.vals = new Int32Array(cap); }
  clear() { this.n = 0; }
  push(k: number, v: number) {
    if (this.n === this.keys.length) { const nk = new Float64Array(this.n * 2), nv = new Int32Array(this.n * 2); nk.set(this.keys); nv.set(this.vals); this.keys = nk; this.vals = nv; }
    let i = this.n++;
    while (i > 0) { const p = (i - 1) >> 1; if (this.keys[p] <= k) break; this.keys[i] = this.keys[p]; this.vals[i] = this.vals[p]; i = p; }
    this.keys[i] = k; this.vals[i] = v;
  }
  /** remove o menor; retorna valor, chave em lastKey */
  lastKey = 0;
  pop(): number {
    const v0 = this.vals[0]; this.lastKey = this.keys[0];
    const k = this.keys[--this.n], v = this.vals[this.n];
    let i = 0;
    for (;;) {
      let c = 2 * i + 1; if (c >= this.n) break;
      if (c + 1 < this.n && this.keys[c + 1] < this.keys[c]) c++;
      if (this.keys[c] >= k) break;
      this.keys[i] = this.keys[c]; this.vals[i] = this.vals[c]; i = c;
    }
    if (this.n > 0) { this.keys[i] = k; this.vals[i] = v; }
    return v0;
  }
}

/**
 * Roteador A* sobre RoadGraph. `cost[e]` = segundos para atravessar a aresta (tempo + congestionamento + semáforo),
 * mantido pelo subsistema de tráfego. Arestas fechadas são ignoradas. Sem alocação por consulta.
 * Com `setFloor`, a estimativa do que falta vem de marcos (ALT): tempos mínimos, já calculados, entre alguns pontos da borda da cidade e
 * todos os nós. Eles supõem via livre e espera zero, o que nunca acontece no caminho todo; por isso valem ×GREED. Medido no pico: metade dos nós
 * que ×1, rota 0,05% mais longa em média (o sorteio de cada motorista já varia 25%).
 */
const MARKS = 16, USED = 3, GREED = 1.3;
export class Router {
  private g: Float64Array; private came: Int32Array; private stamp: Uint32Array; private cur = 0;
  private heap = new MinHeap(4096);
  /** destino de cada posição de `outEdges`, para não saltar pela memória */
  private outTo: Int32Array;
  nodesExpanded = 0;
  /** tempo mínimo de cada marco ao nó e do nó a cada marco, intercalados: [nó × 2·MARKS + 2·marco + sentido] */
  private marks: Float32Array | null = null; private floored: Float32Array | null = null; private h: Float64Array;
  constructor(readonly graph: RoadGraph, public cost: Float32Array) {
    this.h = new Float64Array(graph.nN);
    this.g = new Float64Array(graph.nN); this.came = new Int32Array(graph.nN).fill(-1); this.stamp = new Uint32Array(graph.nN); this.outTo = Int32Array.from(graph.outEdges, (e) => graph.eTo[e]);
  }

  /** `floor[e]` ≤ `cost[e]` sempre, enquanto `cost` for o vetor de agora */
  setFloor(floor: Float32Array) {
    const G = this.graph, n = G.nN, S = MARKS * 2, M = new Float32Array(n * S), d = new Float64Array(n), near = new Float64Array(n).fill(Infinity);
    const inStart = new Int32Array(n + 1); for (let e = 0; e < G.nE; e++) inStart[G.eTo[e] + 1]++; for (let i = 0; i < n; i++) inStart[i + 1] += inStart[i];
    const inEdges = new Int32Array(G.nE), at = inStart.slice(0, n); for (let e = 0; e < G.nE; e++) inEdges[at[G.eTo[e]]++] = e;
    const h = this.heap, flood = (s: number, back: boolean) => {
      const A = back ? inStart : G.outStart, E = back ? inEdges : G.outEdges, to = back ? G.eFrom : G.eTo; d.fill(Infinity); d[s] = 0; h.clear(); h.push(0, s);
      while (h.n) { const u = h.pop(), du = h.lastKey; if (du > d[u]) continue; for (let k = A[u]; k < A[u + 1]; k++) { const e = E[k], v = to[e], x = du + floor[e]; if (x < d[v]) { d[v] = x; h.push(x, v); } } }
    };
    // cada marco é o ponto mais longe dos anteriores; o primeiro, o mais longe do centro da rede
    let s = 0; for (let i = 0, b = -1, cx = G.nodeX.reduce((a, x) => a + x, 0) / n, cy = G.nodeY.reduce((a, y) => a + y, 0) / n; i < n; i++) { const r = (G.nodeX[i] - cx) ** 2 + (G.nodeY[i] - cy) ** 2; if (r > b) { b = r; s = i; } }
    for (let m = 0; m < MARKS; m++) {
      flood(s, true); for (let i = 0; i < n; i++) M[i * S + m * 2 + 1] = d[i] * GREED;
      flood(s, false); let b = -1, next = s; for (let i = 0; i < n; i++) { M[i * S + m * 2] = d[i] * GREED; if (d[i] < near[i]) near[i] = d[i]; if (near[i] < Infinity && near[i] > b) { b = near[i]; next = i; } } s = next;
    }
    this.marks = M; this.floored = this.cost;
  }
  private pick = new Int32Array(USED); private got = new Float64Array(USED);
  /** Preenche `out` com a sequência de arestas src→dst. Retorna tempo estimado (s) ou -1 se sem caminho. */
  route(src: number, dst: number, out: number[], seed = 0, noise = 0): number {
    out.length = 0;
    if (src === dst) return 0;
    const G = this.graph, cost = this.cost, g = this.g, came = this.came, stamp = this.stamp, heap = this.heap;
    const cur = (this.cur += 2), shut = cur + 1; // visto; visto e fechado
    const X = G.nodeX, Y = G.nodeY, outTo = this.outTo, outEdges = G.outEdges, blocked = G.closed, dx = X[dst], dy = Y[dst];
    const invV = 1 / G.maxVf; // raiz direta: Math.hypot é várias vezes mais lento, e este laço é o mais quente da simulação
    g[src] = 0; stamp[src] = cur; came[src] = -1;
    // os marcos que mais ajudam nesta viagem
    const M = this.cost === this.floored ? this.marks : null, S = MARKS * 2, D = dst * S, H = this.h, pick = this.pick;
    // um nó que o marco não alcança dá ∞ − ∞ ou −∞, e a comparação o descarta; +∞ só sai quando não há mesmo caminho
    if (M) { const got = this.got; got.fill(0); pick.fill(0); for (let m = 0; m < S; m += 2) { let x = Math.max(M[D + m] - M[src * S + m], M[src * S + m + 1] - M[D + m + 1]), p = m; for (let i = 0; i < USED; i++) if (x > got[i]) { const a = got[i], b = pick[i]; got[i] = x; pick[i] = p; x = a; p = b; } } }
    const p0 = pick[0], p1 = pick[1], p2 = pick[2], a0 = M ? M[D + p0] : 0, b0 = M ? M[D + p0 + 1] : 0, a1 = M ? M[D + p1] : 0, b1 = M ? M[D + p1 + 1] : 0, a2 = M ? M[D + p2] : 0, b2 = M ? M[D + p2 + 1] : 0;
    heap.clear(); heap.push(Math.sqrt((X[src] - dx) ** 2 + (Y[src] - dy) ** 2) * invV, src);
    let expanded = 0;
    while (heap.n) {
      const u = heap.pop();
      if (stamp[u] === shut) continue;
      stamp[u] = shut;
      expanded++;
      if (u === dst) {
        for (let n = dst; came[n] >= 0; n = G.eFrom[came[n]]) out.push(came[n]);
        out.reverse();
        this.nodesExpanded = expanded;
        return g[dst];
      }
      const gu = g[u];
      for (let k = G.outStart[u], end = G.outStart[u + 1]; k < end; k++) {
        const v = outTo[k], was = stamp[v]; if (was === shut) continue;
        const e = outEdges[k]; if (blocked[e]) continue;
        const ng = gu + (noise ? cost[e] * (1 + noise * (Math.imul(e ^ seed, 0x9e3779b1) >>> 8) / 16777216) : cost[e]);
        if (was !== cur || ng < g[v]) {
          if (was !== cur) {
            let b = 0; if (!M) { const hx = X[v] - dx, hy = Y[v] - dy; b = Math.sqrt(hx * hx + hy * hy) * invV; }
            else {
              const q = v * S; let x = a0 - M[q + p0]; if (x > b) b = x; x = M[q + p0 + 1] - b0; if (x > b) b = x;
              x = a1 - M[q + p1]; if (x > b) b = x; x = M[q + p1 + 1] - b1; if (x > b) b = x; x = a2 - M[q + p2]; if (x > b) b = x; x = M[q + p2 + 1] - b2; if (x > b) b = x;
            }
            H[v] = b;
          }
          stamp[v] = cur; g[v] = ng; came[v] = e; heap.push(ng + H[v], v);
        }
      }
    }
    this.nodesExpanded = expanded;
    return -1;
  }

  /**
   * Dijkstra multi-fonte A PÉ: distância (m) pela rua até a fonte mais próxima, sem mão de direção e passando por via fechada a carros.
   * Resultado em `dist` (Float32, Infinity = além de `maxM`).
   */
  static walkFrom(graph: RoadGraph, sources: number[], maxM: number, dist: Float32Array) {
    dist.fill(Infinity);
    const h = new MinHeap(1024);
    for (const s of sources) { dist[s] = 0; h.push(0, s); }
    while (h.n) {
      const u = h.pop(); const du = h.lastKey;
      if (du > dist[u]) continue;
      if (du > maxM) break;
      for (const l of graph.linksAt(u)) {
        const v = graph.data.a[l] === u ? graph.data.b[l] : graph.data.a[l], nd = Math.fround(du + graph.data.len[l]); // mesma precisão de `dist`, senão caminhos válidos são descartados
        if (nd < dist[v]) { dist[v] = nd; h.push(nd, v); }
      }
    }
  }
}
