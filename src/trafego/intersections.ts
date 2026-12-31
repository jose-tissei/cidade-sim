import type { RoadGraph } from '../geo/road-graph.ts';

/** ciclo comum (s): necessário para coordenar cruzamentos vizinhos ("onda verde") */
export const CYCLE_S = 90;
export const YELLOW = 3, ALL_RED = 2, LOST = YELLOW + ALL_RED, MIN_GREEN = 15;
/** cruzamento com uma só aproximação viária (travessia de pedestres): fração do ciclo aberta aos carros */
const PED_GREEN = 0.7;
export const CLUSTER_M = 45;

/**
 * Controle dos cruzamentos.
 *  - Semáforos (nós do OSM): nós semaforizados vizinhos formam UM cruzamento com 2 fases (eixo principal × transversal);
 *    trechos internos ficam livres para o miolo esvaziar. Tempos ESTIMADOS (não há plano semafórico público): ciclo fixo,
 *    verde repartido pela demanda (Webster) e defasagem pela distância ao longo do eixo principal.
 *  - Sem semáforo: hierarquia (rotatória > classe da via); quem cede tem capacidade por aceitação de brechas.
 */
export class Intersections {
  /** semáforo que controla a chegada da aresta, ou -1 */
  sig!: Int32Array; phase!: Uint8Array;
  /** 1 = trecho interno de cruzamento semaforizado */
  inner!: Uint8Array;
  approaches: number[][] = [];
  /** nós de cada cruzamento semaforizado; nó → cruzamento (-1 = sem semáforo) */
  members: number[][] = []; at!: Int32Array;
  /** tempo de verde fixado pelo jogador (não é mais repartido pela demanda) */
  manual!: Uint8Array;
  /** muda quando semáforos são instalados ou removidos (o desenho se refaz) */
  version = 0;
  private nPh!: Uint8Array; private offset!: Float32Array; private g0!: Float32Array;
  // arestas que têm prioridade sobre e (CSR) com peso
  private cStart!: Int32Array; private cEdge!: Int32Array; private cW!: Float32Array;

  constructor(private g: RoadGraph) { this.rebuild(); }

  /** refaz os cruzamentos a partir de `g.nodeSignal`; quem já existia mantém seus tempos */
  rebuild() {
    const { g } = this, { nN, nE } = g, old = this.at ? { at: this.at, g0: this.g0, manual: this.manual, nPh: this.nPh } : null;
    this.approaches = []; this.members = []; this.at = new Int32Array(nN).fill(-1); this.version++;
    this.sig = new Int32Array(nE).fill(-1); this.phase = new Uint8Array(nE); this.inner = new Uint8Array(nE);
    const inc: number[][] = Array.from({ length: nN }, () => []);
    for (let e = 0; e < nE; e++) inc[g.eTo[e]].push(e);
    const head = new Float32Array(nE), a: [number, number] = [0, 0], b: [number, number] = [0, 0];
    for (let e = 0; e < nE; e++) { g.pointAt(e, g.eLen[e], b); g.pointAt(e, Math.max(0, g.eLen[e] - 20), a); head[e] = Math.atan2(b[1] - a[1], b[0] - a[0]); }

    // --- agrupa nós semaforizados ligados por trechos curtos ---
    const par = Int32Array.from({ length: nN }, (_, i) => i);
    const find = (i: number): number => { while (par[i] !== i) i = par[i] = par[par[i]]; return i; };
    const on = Uint8Array.from(g.nodeSignal);
    // miolo de avenida dupla: nó sem etiqueta entre dois nós semaforizados próximos
    for (let n = 0; n < nN; n++) if (!on[n]) {
      const near = new Set<number>();
      for (const e of inc[n]) if (g.eLen[e] <= 30 && g.nodeSignal[g.eFrom[e]]) near.add(g.eFrom[e]);
      for (let k = g.outStart[n]; k < g.outStart[n + 1]; k++) { const e = g.outEdges[k]; if (g.eLen[e] <= 30 && g.nodeSignal[g.eTo[e]]) near.add(g.eTo[e]); }
      if (near.size >= 2) on[n] = 2;
    }
    for (let e = 0; e < nE; e++) if (g.eLen[e] <= CLUSTER_M && on[g.eFrom[e]] && on[g.eTo[e]]) par[find(g.eFrom[e])] = find(g.eTo[e]);
    const id = new Map<number, number>();
    for (let n = 0; n < nN; n++) if (on[n]) { const r = find(n); if (!id.has(r)) { id.set(r, this.approaches.length); this.approaches.push([]); this.members.push([]); } this.at[n] = id.get(r)!; this.members[this.at[n]].push(n); }
    for (let e = 0; e < nE; e++) {
      if (!on[g.eTo[e]]) continue;
      if (on[g.eFrom[e]] && g.eLen[e] <= CLUSTER_M * 1.5 && find(g.eFrom[e]) === find(g.eTo[e])) { this.inner[e] = 1; continue; }
      const s = id.get(find(g.eTo[e]))!; this.sig[e] = s; this.approaches[s].push(e);
    }
    const nS = this.approaches.length;
    this.nPh = new Uint8Array(nS); this.offset = new Float32Array(nS); this.g0 = new Float32Array(nS); this.manual = new Uint8Array(nS);
    for (let s = 0; s < nS; s++) {
      const A = this.approaches[s]; if (!A.length) { this.nPh[s] = 1; continue; }
      const main = A.reduce((m, e) => (g.eCls[e] < g.eCls[m] || (g.eCls[e] === g.eCls[m] && (g.baseLanes[e] - g.baseLanes[m] || m - e) > 0) ? e : m), A[0]); // pelas faixas de origem: a via principal não muda quando o jogador alarga a outra
      let two = 0;
      for (const e of A) { const cross = Math.abs(Math.sin(head[e] - head[main])) > Math.SQRT1_2; this.phase[e] = cross ? 1 : 0; if (cross) two = 1; }
      this.nPh[s] = 1 + two;
      // onda verde: num sentido do eixo principal, à velocidade da via
      let h = head[main]; if (Math.cos(h) < -1e-3 || (Math.abs(Math.cos(h)) <= 1e-3 && Math.sin(h) < 0)) h += Math.PI;
      const n = g.eTo[main], d = (g.nodeX[n] * Math.cos(h) + g.nodeY[n] * Math.sin(h)) / Math.max(5, g.eVf[main]);
      this.offset[s] = ((d % CYCLE_S) + CYCLE_S) % CYCLE_S;
      this.g0[s] = two ? (CYCLE_S - 2 * LOST) * 0.5 : CYCLE_S * PED_GREEN;
      const was = old ? this.members[s].map((m) => old.at[m]).find((o) => o >= 0 && old.nPh[o] === this.nPh[s]) ?? -1 : -1;
      if (was >= 0) { this.g0[s] = old!.g0[was]; this.manual[s] = old!.manual[was]; }
    }

    // --- prioridade nos cruzamentos sem semáforo ---
    const rank = (e: number) => (g.eRound[e] ? -1 : Math.min(5, g.eCls[e]));
    const cs = [0], ce: number[] = [], cw: number[] = [];
    for (let e = 0; e < nE; e++) {
      const n = g.eTo[e];
      if (!on[n] && (inc[n].length > 2 || g.outStart[n + 1] - g.outStart[n] !== inc[n].length || inc[n].length > 1)) for (const f of inc[n]) {
        if (f === e || g.eLink[f] === g.eLink[e]) continue;
        const d = rank(f) - rank(e);
        if (d > 0 || (d === 0 && Math.cos(head[f] - head[e]) < -0.7)) continue; // cede a e, ou vem de frente
        ce.push(f); cw.push(d < 0 ? 1 : 0.5);
      }
      cs.push(ce.length);
    }
    this.cStart = Int32Array.from(cs); this.cEdge = Int32Array.from(ce); this.cW = Float32Array.from(cw);
  }

  get count() { return this.approaches.length; }

  /** nós que formam o cruzamento em volta de `n`: o grupo semaforizado, ou as interseções a até 30 m uma da outra (avenida de pista dupla) */
  nodesAt(n: number): number[] {
    if (this.at[n] >= 0) return this.members[this.at[n]];
    const { g } = this, out = [n], { nodeX: X, nodeY: Y } = g;
    for (let i = 0; i < out.length; i++) for (const l of g.linksAt(out[i])) {
      const m = g.data.a[l] === out[i] ? g.data.b[l] : g.data.a[l];
      if (g.data.len[l] <= 30 && Math.hypot(X[m] - X[n], Y[m] - Y[n]) <= CLUSTER_M && this.at[m] < 0 && g.linksAt(m).length > 2 && !out.includes(m)) out.push(m);
    }
    return out;
  }
  /** aproximações (arestas que entram) de um conjunto de nós */
  entering(nodes: number[]): number[] {
    const { g } = this, S = new Set(nodes), out: number[] = [];
    for (const n of nodes) for (const l of g.linksAt(n)) for (const e of [g.linkFwd[l], g.linkBwd[l]]) if (e >= 0 && g.eTo[e] === n && !(S.has(g.eFrom[e]) && g.eLen[e] <= CLUSTER_M * 1.5)) out.push(e);
    return out;
  }
  /** "Avenida A × Rua B", das vias mais importantes que chegam */
  label(nodes: number[]): string {
    return this.streets(nodes).slice(0, 2).join(' × ') || 'cruzamento sem nome';
  }
  /** nomes das vias por onde se chega, da mais importante para a menos */
  streets(nodes: number[]): string[] {
    const { g } = this, W = new Map<string, number>();
    for (const e of this.entering(nodes)) { const l = g.eLink[e]; if (g.data.nameIdx[l] >= 0) W.set(g.name(l), Math.max(W.get(g.name(l)) ?? 0, 10 - g.eCls[e]) + 0.1); } // empate: a que chega por mais lados
    return [...W].sort((a, b) => b[1] - a[1]).map((x) => x[0]);
  }
  phases(s: number) { return this.nPh[s]; }
  /** verde do eixo principal */
  mainGreen(s: number) { return this.g0[s]; }
  greenRange(s: number): [number, number] { return this.nPh[s] < 2 ? [MIN_GREEN, CYCLE_S - LOST] : [MIN_GREEN, CYCLE_S - 2 * LOST - MIN_GREEN]; }
  /** fixa o verde do eixo principal (s); null = volta a repartir pela demanda */
  setGreen(s: number, green: number | null) {
    this.manual[s] = green === null ? 0 : 1;
    if (green !== null) { const [a, b] = this.greenRange(s); this.g0[s] = Math.max(a, Math.min(b, green)); } else if (this.nPh[s] < 2) this.g0[s] = CYCLE_S * PED_GREEN;
  }

  /** verde (s) por ciclo da aproximação */
  green(e: number): number { const s = this.sig[e]; return s < 0 ? CYCLE_S : this.phase[e] ? CYCLE_S - 2 * LOST - this.g0[s] : this.g0[s]; }
  private start(e: number) { const s = this.sig[e]; return this.offset[s] + (this.phase[e] ? this.g0[s] + LOST : 0); }

  /** segundos de verde da aresta no intervalo [t, t+dt), dt ≤ ciclo */
  greenIn(e: number, t: number, dt: number): number {
    if (this.sig[e] < 0) return dt;
    let a = (t - this.start(e)) % CYCLE_S; if (a < 0) a += CYCLE_S;
    const G = this.green(e), b = a + dt;
    return Math.max(0, Math.min(b, G) - a) + Math.max(0, Math.min(b, CYCLE_S + G) - CYCLE_S);
  }
  /** 0 vermelho, 1 amarelo, 2 verde */
  light(e: number, t: number): 0 | 1 | 2 {
    let a = (t - this.start(e)) % CYCLE_S; if (a < 0) a += CYCLE_S;
    const G = this.green(e); return a < G ? 2 : a < G + YELLOW ? 1 : 0;
  }

  /** reparte o verde pela demanda crítica de cada fase; `demand(e)` em veículos/s, `sat(e)` idem */
  retime(demand: (e: number) => number, sat: (e: number) => number, only = -1) {
    const T = CYCLE_S - 2 * LOST, max = only < 0 ? 6 : T; // cruzamento recém-criado já nasce ajustado
    for (let s = only < 0 ? 0 : only; s < (only < 0 ? this.count : only + 1); s++) {
      if (this.nPh[s] < 2 || this.manual[s]) continue;
      const y = [0.02, 0.02]; // piso: sem demanda, reparte igual
      for (const e of this.approaches[s]) y[this.phase[e]] = Math.max(y[this.phase[e]], demand(e) / sat(e));
      const want = Math.max(MIN_GREEN, Math.min(T - MIN_GREEN, (T * y[0]) / (y[0] + y[1])));
      this.g0[s] += Math.max(-max, Math.min(max, want - this.g0[s])); // muda aos poucos, como um plano que se ajusta
    }
  }

  /** fluxo com prioridade sobre e (veículos/h) */
  conflicting(e: number, inflow: Float32Array): number { let q = 0; for (let k = this.cStart[e]; k < this.cStart[e + 1]; k++) q += inflow[this.cEdge[k]] * this.cW[k]; return q; }
  yields(e: number) { return this.cStart[e + 1] > this.cStart[e]; }
}

/** capacidade (veículos/s por faixa) de quem cede a um fluxo q (veic/h): brecha crítica 6 s, intervalo de seguimento 3,3 s (forma do HCM) */
export function gapCapacity(q: number): number {
  const v = Math.max(1, q) / 3600;
  return Math.max(0.03, (v * Math.exp(-v * 6)) / (1 - Math.exp(-v * 3.3)));
}
