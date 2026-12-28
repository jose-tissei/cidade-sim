import type { World } from '../sim/world.ts';
import type { PeakSnap } from '../trafego/previa.ts';
import REF from './pico.json';

/** pico medido: 7h às 9h em dia útil */
export const PEAK_H = [7, 9] as const;
const KEEP = 3;

/** Espera acumulada no pico da manhã, por aresta, nos últimos dias úteis. */
export class PeakStats {
  /** [0] = dia mais recente já fechado */
  days: { day: number; loss: Float32Array; flow: Float32Array }[] = [];
  /** retratos do último pico e do que está em curso, um a cada 10 min */
  private snaps: PeakSnap[] = []; private cur: PeakSnap[] = [];
  private lanes0 = new Uint8Array(0);
  private loss: Float32Array; private flow: Float32Array; private n = 0;
  constructor(private w: World) { this.lanes0 = w.graph.eLanes.slice(); this.loss = new Float32Array(w.graph.nE); this.flow = new Float32Array(w.graph.nE); }
  /** a cada minuto do pico */
  sample() { const { wait, inflow } = this.w.traffic; for (let e = 0; e < wait.length; e++) { this.loss[e] += wait[e] * inflow[e]; this.flow[e] += inflow[e]; } if (this.n++ % 10 === 5) this.cur.push({ inflow: inflow.slice(), wait: wait.slice(), lanes: this.w.graph.eLanes.slice() }); }
  /** fecha o pico do dia; false se foi medido pela metade (jogo carregado no meio) */
  close(day: number): boolean {
    const ok = this.n >= 100; if (ok) { this.snaps = this.cur; this.days.unshift({ day, loss: this.loss, flow: this.flow }); this.days.length = Math.min(this.days.length, KEEP); this.loss = new Float32Array(this.loss.length); this.flow = new Float32Array(this.flow.length); }
    else { this.loss.fill(0); this.flow.fill(0); }
    this.n = 0; this.cur = []; return ok;
  }
  /** movimento no pior momento do último pico neste cruzamento; antes da primeira manhã, o de referência (só cruzamentos de chamado). null = sem medida */
  worst(nodes: number[]): PeakSnap | null {
    const E = this.w.traffic.nodes.entering(nodes), load = (s: PeakSnap) => E.reduce((a, e) => a + s.inflow[e] * s.wait[e], 0);
    if (this.snaps.length) return this.snaps.reduce((a, b) => (load(b) > load(a) ? b : a));
    const R = REF as unknown as Record<string, [number, number, number][]>, n = nodes.find((n) => R[n]); if (n === undefined) return null;
    const nE = this.w.graph.nE, s = { inflow: new Float32Array(nE), wait: new Float32Array(nE), lanes: this.lanes0 }; for (const [e, q, t] of R[n]) { s.inflow[e] = q; s.wait[e] = t; } return s;
  }
  /** espera média (s) por veículo no cruzamento, no k-ésimo dia mais recente. NaN = sem medida */
  wait(nodes: number[], k = 0): number { return this.waitOf(this.w.traffic.nodes.entering(nodes), k); }
  /** o mesmo, só para algumas chegadas */
  waitOf(edges: number[], k = 0): number {
    const d = this.days[k]; if (!d) return NaN;
    let a = 0, b = 0; for (const e of edges) { a += d.loss[e]; b += d.flow[e]; } return b > 0 ? a / b : 0;
  }
  /** horas de veículo perdidas no pico no cruzamento */
  lost(nodes: number[], k = 0): number { const d = this.days[k]; let a = 0; if (d) for (const e of this.w.traffic.nodes.entering(nodes)) a += d.loss[e]; return a / 60 / 3600; }
}
