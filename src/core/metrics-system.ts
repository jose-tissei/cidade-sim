import type { System, SimContext } from './engine.ts';
import type { World } from '../sim/world.ts';

const BINS = 96; // 15 min

export interface Intervention { label: string; simTime: number }

/**
 * Métricas ao vivo: população, viagens, tempo médio de viagem, índice de congestionamento, ranking de vias,
 * séries por faixa de 15 min do dia atual e do dia anterior (para ver o efeito de intervenções).
 */
export class MetricsSystem implements System<World> {
  readonly name = 'metricas';
  /** índice de congestionamento: 1 - Σ(v/vf)/N dos carros em movimento (0 = livre) */
  delaySeries = { today: new Float32Array(BINS).fill(NaN), yesterday: new Float32Array(BINS).fill(NaN) };
  tripSeries = { today: new Float32Array(BINS).fill(NaN), yesterday: new Float32Array(BINS).fill(NaN) };
  interventions: Intervention[] = [];
  avgTripMin = 0; avgCarMin = 0; delayIndex = 0;
  tripsToday = 0; private tripsAtDayStart = 0;
  /** extensão (km) de vias arteriais/coletoras com velocidade < 60% da livre e fluxo relevante */
  congestedKm = 0; arterialKm = 0;
  private binDelay = { sum: 0, n: 0 }; private binTrip = { n: 0, min: 0 };
  private w!: World;

  init(ctx: SimContext<World>) {
    this.w = ctx.world;
    ctx.bus.on('minute', ({ minuteOfDay }) => this.onMinute(minuteOfDay));
    ctx.bus.on('day', () => {
      this.delaySeries.yesterday.set(this.delaySeries.today); this.delaySeries.today.fill(NaN);
      this.tripSeries.yesterday.set(this.tripSeries.today); this.tripSeries.today.fill(NaN);
      this.tripsAtDayStart = this.w.agents.stats.tripsStarted;
      this.interventions = this.interventions.filter((i) => ctx.clock.t - i.simTime < 3 * 86400);
    });
    ctx.bus.on('trip:end', (e) => { if (e.mode === 'car') { this.binTrip.n++; this.binTrip.min += e.minutes; } });
    ctx.bus.on('intervention', (e) => this.interventions.push({ label: e.label, simTime: e.simTime }));
    ctx.bus.on('intervention:undone', (e) => { const i = this.interventions.map((x) => x.label).lastIndexOf(e.label); if (i >= 0) this.interventions.splice(i, 1); });
  }

  private onMinute(m: number) {
    const tr = this.w.traffic;
    this.binDelay.sum += tr.delayRatio; this.binDelay.n++;
    this.delayIndex += (tr.delayRatio - this.delayIndex) * 0.15;
    this.tripsToday = this.w.agents.stats.tripsStarted - this.tripsAtDayStart;
    if (m % 5 === 0) this.measureCongestedKm();
    const a = this.w.agents.recent;
    if (a.n > 20) { this.avgTripMin = a.minutes / a.n; this.avgCarMin = a.nCar ? a.minCar / a.nCar : this.avgCarMin; a.n = a.n * 0.5; a.minutes *= 0.5; a.nCar *= 0.5; a.minCar *= 0.5; }
    if ((m + 1) % 15 === 0) {
      const b = Math.floor(m / 15);
      this.delaySeries.today[b] = this.binDelay.n ? this.binDelay.sum / this.binDelay.n : 0;
      this.tripSeries.today[b] = this.binTrip.n ? this.binTrip.min / this.binTrip.n : NaN;
      this.binDelay = { sum: 0, n: 0 }; this.binTrip = { n: 0, min: 0 };
    }
  }

  private measureCongestedKm() {
    const { graph: g, traffic: t } = this.w;
    let c = 0, a = 0;
    for (let e = 0; e < g.nE; e++) {
      if (g.eCls[e] > 4) continue;
      a += g.eLen[e];
      if (t.vNow[e] < 0.6 * g.eVf[e] && t.inflow[e] > 40) c += g.eLen[e];
    }
    this.congestedKm = c / 1000; this.arterialKm = a / 1000;
  }

  /** média das últimas 4 faixas de 15 min concluídas vs mesmas faixas de ontem */
  vsYesterday(minuteOfDay: number) {
    const cur = Math.floor(minuteOfDay / 15), avg = (arr: Float32Array) => { let s = 0, n = 0; for (let b = Math.max(0, cur - 4); b < cur; b++) if (!Number.isNaN(arr[b])) { s += arr[b]; n++; } return n ? s / n : NaN; };
    return { delayNow: avg(this.delaySeries.today), delayY: avg(this.delaySeries.yesterday), tripNow: avg(this.tripSeries.today), tripY: avg(this.tripSeries.yesterday) };
  }

  /** ruas mais congestionadas: agrega arestas com fluxo relevante por nome */
  /** vias mais lentas agora; `link` é o pior trecho de cada uma */
  topCongested(n = 8): { name: string; ratio: number; kmh: number; flow: number; link: number }[] {
    const { graph: g, traffic: t } = this.w;
    const agg = new Map<string, { score: number; len: number; v: number; vf: number; flow: number; link: number; worst: number }>();
    for (let e = 0; e < g.nE; e++) {
      if (g.eCls[e] > 5 || g.eLen[e] < 40) continue;
      const cap = t.capRate[e] * 3600, flow = t.inflow[e];
      if (flow < 0.12 * cap || flow < 60) continue;
      const ratio = t.vNow[e] / g.eVf[e];
      if (ratio > 0.8) continue;
      const nm = g.name(g.eLink[e]);
      const a = agg.get(nm) ?? { score: 0, len: 0, v: 0, vf: 0, flow: 0, link: -1, worst: 0 };
      a.score += (1 - ratio) * g.eLen[e]; a.len += g.eLen[e]; a.v += t.vNow[e] * g.eLen[e]; a.vf += g.eVf[e] * g.eLen[e]; a.flow = Math.max(a.flow, flow); { const q = (1 - ratio) * g.eLen[e]; if (q > a.worst) { a.worst = q; a.link = g.eLink[e]; } }
      agg.set(nm, a);
    }
    return [...agg.entries()].sort((x, y) => y[1].score - x[1].score).slice(0, n).map(([name, a]) => ({ name, ratio: a.v / a.vf, kmh: (a.v / a.len) * 3.6, flow: a.flow, link: a.link }));
  }

  snapshot() {
    const { agents, traffic, transit, econ, services } = this.w;
    const s = agents.stats;
    const done = Math.max(1, s.tripsDone);
    return {
      population: agents.population, agents: agents.n, tripsToday: this.tripsToday, tripsDone: s.tripsDone, avgTripMin: this.avgTripMin, avgCarMin: this.avgCarMin,
      delayIndex: this.delayIndex, carsMoving: Math.round(traffic.carsMoving * 1), modeShare: { car: s.doneCar / done, bus: s.doneBus / done, walk: s.doneWalk / done },
      busesRunning: transit.busesRunning, waitingBus: transit.waitingPeople(), demand: econ.demand, balance: econ.budget.balance, revenueDay: econ.budget.revenueDay, expenseDay: econ.budget.expenseDay,
      coverage: [...services.cityCoverage], stranded: s.stranded,
    };
  }
}
