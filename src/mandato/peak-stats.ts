import type { World } from '../sim/world.ts';

/** pico medido: 7h às 9h em dia útil */
export const PEAK_H = [7, 9] as const;
const KEEP = 3;

/** Espera acumulada no pico da manhã, por aresta, nos últimos dias úteis. */
export class PeakStats {
  /** [0] = dia mais recente já fechado */
  days: { day: number; loss: Float32Array; flow: Float32Array }[] = [];
  private loss: Float32Array; private flow: Float32Array; private n = 0;
  constructor(private w: World) { this.loss = new Float32Array(w.graph.nE); this.flow = new Float32Array(w.graph.nE); }
  /** a cada minuto do pico */
  sample() { const { wait, inflow } = this.w.traffic; for (let e = 0; e < wait.length; e++) { this.loss[e] += wait[e] * inflow[e]; this.flow[e] += inflow[e]; } this.n++; }
  /** fecha o pico do dia; false se foi medido pela metade (jogo carregado no meio) */
  close(day: number): boolean {
    const ok = this.n >= 100; if (ok) { this.days.unshift({ day, loss: this.loss, flow: this.flow }); this.days.length = Math.min(this.days.length, KEEP); this.loss = new Float32Array(this.loss.length); this.flow = new Float32Array(this.flow.length); }
    else { this.loss.fill(0); this.flow.fill(0); }
    this.n = 0; return ok;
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
