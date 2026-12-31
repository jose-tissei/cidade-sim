import type { System, SimContext } from '../core/engine.ts';
import type { World } from '../sim/world.ts';
import { FISCAL } from './params.ts';
import { isRes, PK } from '../populacao/places.ts';
import { ROLE } from '../populacao/demografia.ts';
import { pointInPolygon } from '../geo/geom.ts';

/** Catedral, no centro da cidade (m) */
const CENTER = [2730, 1530];
const clamp = (v: number, a = -1, b = 1) => Math.max(a, Math.min(b, v));

/**
 * Subsistema ECONOMIA: demanda RCI simplificada (estilo Micropolis), atratividade por bairro, crescimento/declínio
 * populacional e orçamento da cidade (receita/despesa diária).
 *  - Demanda R: empregos/mão-de-obra + atratividade média; C: população por emprego comercial; I: desemprego.
 *  - Crescimento: ∝ demanda R × atratividade^3 por setor → novos agentes/domicílios (ou saída se atratividade baixa).
 * Eventos: escuta 'day', 'month', 'services:updated'; emite 'budget:day', 'population:changed'.
 */
export class EconomySystem implements System<World> {
  readonly name = 'economia';
  demand = { R: 0, C: 0, I: 0 };
  /** atratividade (0..1) por setor */
  attractiveness!: Float32Array;
  sectorCongestion!: Float32Array;
  private nodeSector!: Int32Array;
  budget = { balance: FISCAL.startBalance, revenueDay: 0, expenseDay: 0, oneOff: 0, history: [] as number[] };
  transferPerCapita = FISCAL.transferPerCapita;
  totals = { jobs: 0, labor: 0, dwellings: 0, pop: 0 };
  growth = { added: 0, removed: 0, accum: 0 };
  /** moradores por emprego no comércio no início da partida: demanda comercial zero */
  private comm0 = 0;
  private w!: World;

  init(ctx: SimContext<World>) {
    this.w = ctx.world;
    const n = this.w.city.sectors.id.length;
    this.attractiveness = new Float32Array(n).fill(0.5);
    this.sectorCongestion = new Float32Array(n);
    this.mapNodesToSectors();
    ctx.bus.on('day', () => this.onDay(ctx));
    ctx.bus.on('hour', () => this.updateAttractiveness());
    ctx.bus.on('services:updated', () => this.updateAttractiveness());
    this.updateAttractiveness();
    this.recount();
    this.computeDemand();
  }

  private mapNodesToSectors() {
    const { graph, city } = this.w, S = city.sectors;
    this.nodeSector = new Int32Array(graph.nN).fill(-1);
    const nS = S.id.length;
    const bbs: number[][] = [], rings: [Float32Array, Float32Array][] = [];
    for (let s = 0; s < nS; s++) {
      const a = S.ringOff[s], b = S.ringOff[s + 1];
      const xs = new Float32Array(b - a), ys = new Float32Array(b - a);
      let x0 = 1e9, y0 = 1e9, x1 = -1e9, y1 = -1e9;
      for (let i = a; i < b; i++) { xs[i - a] = S.ring[i * 2]; ys[i - a] = S.ring[i * 2 + 1]; x0 = Math.min(x0, xs[i - a]); x1 = Math.max(x1, xs[i - a]); y0 = Math.min(y0, ys[i - a]); y1 = Math.max(y1, ys[i - a]); }
      bbs.push([x0, y0, x1, y1]); rings.push([xs, ys]);
    }
    for (let n = 0; n < graph.nN; n++) {
      const x = graph.nodeX[n], y = graph.nodeY[n];
      for (let s = 0; s < nS; s++) {
        const bb = bbs[s];
        if (x < bb[0] || x > bb[2] || y < bb[1] || y > bb[3]) continue;
        if (pointInPolygon(x, y, rings[s][0], rings[s][1])) { this.nodeSector[n] = s; break; }
      }
    }
  }

  /** congestionamento médio por setor (aresta → setor do nó de origem) e atratividade */
  updateAttractiveness() {
    const { graph, traffic, services, city } = this.w;
    const nS = city.sectors.id.length;
    const sum = new Float64Array(nS), cnt = new Float64Array(nS);
    for (let e = 0; e < graph.nE; e++) {
      const s = this.nodeSector[graph.eFrom[e]];
      if (s < 0 || graph.eCls[e] > 4) continue;
      sum[s] += traffic.congestion[e] * graph.eLen[e]; cnt[s] += graph.eLen[e];
    }
    for (let s = 0; s < nS; s++) {
      this.sectorCongestion[s] = cnt[s] ? sum[s] / cnt[s] : 0;
      const cov = services.sectorCoverage;
      this.attractiveness[s] = clamp(0.3 * cov[0][s] + 0.3 * cov[1][s] + 0.15 * cov[2][s] + 0.25 * (1 - Math.min(1, this.sectorCongestion[s] * 2.2)), 0, 1);
    }
  }

  recount() {
    const { pop, agents } = this.w;
    const P = pop.places;
    let jobs = 0, dw = 0, comm = 0;
    for (let p = 0; p < P.n; p++) { jobs += P.jobs[p]; if (isRes(P.kind[p])) dw += P.dwell[p]; if (P.kind[p] === PK.COMERCIO) comm += P.jobs[p]; }
    let labor = 0;
    for (let a = 0; a < agents.n; a++) if (agents.alive[a] && agents.role[a] === ROLE.worker) labor += agents.scale;
    this.totals = { jobs, labor, dwellings: dw, pop: agents.population };
    return { comm };
  }

  private computeDemand() {
    const { comm } = this.recount();
    const { jobs, labor, pop } = this.totals;
    const nS = this.w.city.sectors.id.length;
    let aSum = 0, aN = 0;
    for (let s = 0; s < nS; s++) if (this.w.city.sectors.urban[s]) { aSum += this.attractiveness[s] * this.w.city.sectors.pop[s]; aN += this.w.city.sectors.pop[s]; }
    const attr = aN ? aSum / aN : 0.5;
    this.demand.R = clamp(2.5 * (jobs / Math.max(1, labor) - 1) + 1.2 * (attr - 0.55));
    const c = pop / Math.max(1, comm); this.comm0 ||= c; this.demand.C = clamp(6 * (c / this.comm0 - 1)); // cresce com a população, já que o comércio não se expande sozinho
    this.demand.I = clamp(3 * (labor - jobs) / Math.max(1, labor));
  }

  private onDay(ctx: SimContext<World>) {
    this.computeDemand();
    this.growPopulation(ctx);
    this.closeBooks(ctx);
  }

  /** crescimento/declínio diário (sobre pessoas) */
  private growPopulation(ctx: SimContext<World>) {
    const { agents, pop, city } = this.w, P = pop.places;
    const R = this.demand.R;
    const perDay = (this.totals.pop * 0.02) / 365; // até ~2%/ano com demanda máxima
    const net = R >= 0 ? perDay * R : perDay * R * 0.8;
    this.growth.accum += net;
    const nSec = city.sectors.id.length;
    // pesos por setor
    const w = new Float64Array(nSec);
    let tw = 0;
    for (let s = 0; s < nSec; s++) { if (!city.sectors.urban[s] || !pop.sectorPlaces[s].length) continue; const a = this.attractiveness[s]; w[s] = net >= 0 ? Math.pow(a, 3) : Math.pow(1 - a, 3); tw += w[s]; }
    if (!tw) return;
    const pickSector = () => { let u = ctx.rng.next() * tw; for (let s = 0; s < nSec; s++) { if (u < w[s]) return s; u -= w[s]; } return -1; };
    while (Math.abs(this.growth.accum) >= agents.scale) {
      const s = pickSector();
      const res = s >= 0 ? pop.sectorPlaces[s].filter((p) => isRes(P.kind[p])) : [];
      if (!res.length) break;
      const p = res[ctx.rng.int(res.length)];
      if (this.growth.accum > 0) { agents.addAgents(p, 1); P.residents[p] += agents.scale; P.dwell[p] += agents.scale / 2.8; this.growth.accum -= agents.scale; this.growth.added += agents.scale; ctx.bus.emit('population:changed', { sector: s, delta: agents.scale }); }
      else { const r = agents.removeAgentsAt(p, 1); this.growth.accum += agents.scale; if (r) { P.residents[p] = Math.max(0, P.residents[p] - agents.scale); this.growth.removed += agents.scale; ctx.bus.emit('population:changed', { sector: s, delta: -agents.scale }); } }
    }
  }

  private closeBooks(ctx: SimContext<World>) {
    const { graph, agents, city, transit } = this.w;
    const t = this.totals;
    let road = 0;
    for (let l = 0; l < graph.nL; l++) road += (graph.data.len[l] / 1000) * (FISCAL.roadPerKm[graph.data.cls[l]] ?? 5000);
    let students = 0;
    for (let a = 0; a < agents.n; a++) if (agents.alive[a] && agents.school[a] >= 0) students += agents.scale;
    const f = city.facilities;
    let fac = 0;
    for (let i = 0; i < f.x.length; i++) fac += FISCAL.facilityOpex[f.type[i]] ?? 0;
    const shut = new Set<string | number>(); for (let l = 0; l < graph.nL; l++) if (graph.closed[graph.linkFwd[l]]) shut.add(graph.data.nameIdx[l] >= 0 ? graph.data.nameIdx[l] : `t${l}`);
    const revenue = (t.dwellings * FISCAL.iptuPerDwelling + t.jobs * FISCAL.issPerJob + t.pop * this.transferPerCapita) / 365;
    const busCost = transit.dailyBusKm() * FISCAL.busPerKm;
    const expense = (road + students * FISCAL.perStudent + t.pop * (FISCAL.healthPerCapita + FISCAL.securityPerCapita + FISCAL.adminPerCapita) + fac) / 365 + busCost + shut.size * FISCAL.closedPerDay;
    this.budget.revenueDay = revenue; this.budget.expenseDay = expense;
    this.budget.balance += revenue - expense;
    this.budget.history.push(this.budget.balance);
    if (this.budget.history.length > 365) this.budget.history.shift();
    ctx.bus.emit('budget:day', { revenue, expense, balance: this.budget.balance });
  }

  /** gasto pontual (obras) */
  /** preço do terreno (R$/m²): cai com a distância do centro */
  landPrice(x: number, y: number) { return FISCAL.landMin + FISCAL.landTop * Math.exp(-Math.hypot(x - CENTER[0], y - CENTER[1]) / FISCAL.landFallM); }
  /** terreno de tamanho padrão, sem nada em cima */
  /** em R$ 0,1 milhão, como aparece na tela: terreno mais obra dá a soma mostrada */
  lotCost(type: number, x: number, y: number) { const [w, d] = FISCAL.facilityLot[type]; return Math.round((w * d * this.landPrice(x, y)) / 1e5) * 1e5; }
  spend(amount: number) { this.budget.balance -= amount; this.budget.oneOff += amount; }
}
