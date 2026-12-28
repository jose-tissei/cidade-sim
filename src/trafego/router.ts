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
 */
export class Router {
  private g: Float64Array; private came: Int32Array; private stamp: Uint32Array; private cur = 0;
  private heap = new MinHeap(4096);
  private closedStamp: Uint32Array;
  nodesExpanded = 0;
  constructor(readonly graph: RoadGraph, public cost: Float32Array) {
    this.g = new Float64Array(graph.nN); this.came = new Int32Array(graph.nN).fill(-1); this.stamp = new Uint32Array(graph.nN); this.closedStamp = new Uint32Array(graph.nN);
  }

  /** Preenche `out` com a sequência de arestas src→dst. Retorna tempo estimado (s) ou -1 se sem caminho. */
  route(src: number, dst: number, out: number[], seed = 0, noise = 0): number {
    out.length = 0;
    if (src === dst) return 0;
    const G = this.graph, cost = this.cost, g = this.g, came = this.came, stamp = this.stamp, heap = this.heap;
    const cur = ++this.cur;
    const X = G.nodeX, Y = G.nodeY, eTo = G.eTo, closed = this.closedStamp, dx = X[dst], dy = Y[dst];
    const invV = 1 / G.maxVf; // raiz direta: Math.hypot é várias vezes mais lento, e este laço é o mais quente da simulação
    g[src] = 0; stamp[src] = cur; came[src] = -1;
    heap.clear(); heap.push(Math.sqrt((X[src] - dx) ** 2 + (Y[src] - dy) ** 2) * invV, src);
    let expanded = 0;
    while (heap.n) {
      const u = heap.pop();
      if (closed[u] === cur) continue;
      closed[u] = cur;
      expanded++;
      if (u === dst) {
        for (let n = dst; came[n] >= 0; n = G.eFrom[came[n]]) out.push(came[n]);
        out.reverse();
        this.nodesExpanded = expanded;
        return g[dst];
      }
      const gu = g[u];
      for (let k = G.outStart[u], end = G.outStart[u + 1]; k < end; k++) {
        const e = G.outEdges[k];
        if (G.closed[e]) continue;
        const v = eTo[e]; if (closed[v] === cur) continue; // já fechado: o caminho até ele é o melhor
        const ng = gu + (noise ? cost[e] * (1 + noise * (Math.imul(e ^ seed, 0x9e3779b1) >>> 8) / 16777216) : cost[e]);
        if (stamp[v] !== cur || ng < g[v]) {
          stamp[v] = cur; g[v] = ng; came[v] = e;
          const hx = X[v] - dx, hy = Y[v] - dy; heap.push(ng + Math.sqrt(hx * hx + hy * hy) * invV, v);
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
