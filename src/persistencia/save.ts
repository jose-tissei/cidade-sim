import type { Simulation } from '../sim/create.ts';
import { AgentSystem } from '../agentes/agent-system.ts';
import type { SimConfig } from '../sim/world.ts';
import type { MandateState } from '../mandato/mandate-system.ts';
import type { Project, Site } from '../servicos/services-system.ts';
import { Interventions } from '../sim/interventions.ts';
import { DEFAULT_HEADWAY } from '../transporte-publico/transit-system.ts';

/**
 * Persistência: salva/carrega o estado da simulação em JSON.
 * Estratégia: a cidade-base é determinística (mesmos dados + seed). O save guarda só o que muda: relógio, intervenções do jogador,
 * agentes (identidade/localização), deltas de população por lugar, economia e métricas acumuladas.
 * Limitação (POC): veículos em trânsito NÃO são salvos — quem estava viajando é reposicionado no destino.
 */
export interface SaveFile {
  version: 1; savedAt: string; config: SimConfig;
  clockT: number; rngState: number;
  interventions: {
    closed: number[]; speeds: [number, number][]; lanes: [number, number][];
    /** nós com semáforo diferente do OSM [nó, 0|1]; verdes fixados [nó, s] */
    signals?: [number, number][]; greens?: [number, number][];
    /** trechos com faixa de ônibus */
    busLanes?: number[];
    busLines: { ref: string; name: string; stops: [number, number][]; headway: number }[];
    facilities: { type: number; x: number; y: number; site?: Site }[];
    /** obras em andamento */
    works?: Project[];
    /** linhas do OSM alteradas: [id, intervalo no pico, ativa] */
    lineEdits?: [number, number, number][];
  };
  placesDelta: [number, number, number][]; // [placeId, residents, dwell]
  agents: { n: number } & Record<string, number[]>;
  econ: { budget: any; growth: any; demand: any };
  stats: any;
  mandate?: MandateState;
}

export function serialize(sim: Simulation, baseline: { residents: Float32Array; dwell: Float32Array }, baseFacilities: number, baseLines: number): SaveFile {
  const { world, engine } = sim;
  const g = world.graph, P = world.pop.places;
  const closed: number[] = [], speeds: [number, number][] = [], lanes: [number, number][] = [], busLanes: number[] = [];
  for (let l = 0; l < g.nL; l++) {
    const e = g.linkFwd[l];
    if (g.closed[e]) closed.push(l);
    if (g.busLane[e]) busLanes.push(l);
    if (g.eVf[e] !== g.baseVf[e]) speeds.push([l, Math.round((g.eVf[e] / 0.85) * 3.6)]);
    if (g.eLanes[e] !== g.baseLanes[e]) lanes.push([l, g.eLanes[e]]);
  }
  const N = world.traffic.nodes, signals: [number, number][] = [], greens: [number, number][] = [];
  for (let n = 0; n < g.nN; n++) if (g.nodeSignal[n] !== g.data.nodeSignal[n]) signals.push([n, g.nodeSignal[n]]);
  N.members.forEach((M, s) => { if (N.manual[s]) greens.push([M[0], N.mainGreen(s)]); });
  const f = world.city.facilities;
  const facilities = [];
  for (let i = baseFacilities; i < f.x.length; i++) facilities.push({ type: f.type[i], x: f.x[i], y: f.y[i], site: world.services.sites.get(i) });
  const lineEdits: [number, number, number][] = []; world.transit.lines.slice(0, baseLines).forEach((l) => { if (l.headwayPeak !== DEFAULT_HEADWAY || !l.active) lineEdits.push([l.id, l.headwayPeak, l.active ? 1 : 0]); });
  const busLines = world.transit.lines.slice(baseLines).filter((l) => l.custom && !l.back && l.active).map((l) => ({ ref: l.ref, name: l.name, stops: l.stopX.map((x, i) => [x, l.stopY[i]] as [number, number]), headway: l.headwayPeak }));
  const placesDelta: [number, number, number][] = [];
  for (let p = 0; p < Math.min(P.n, baseline.residents.length); p++) if (P.residents[p] !== baseline.residents[p] || P.dwell[p] !== baseline.dwell[p]) placesDelta.push([p, P.residents[p], P.dwell[p]]);
  const A = world.agents;
  const agents: any = { n: A.n };
  for (const k of AgentSystem.SAVED) agents[k] = Array.from((A as any)[k].subarray(0, A.n));
  return {
    version: 1, savedAt: new Date().toISOString(), config: world.config, clockT: engine.clock.t, rngState: engine.rng.state,
    interventions: { closed, speeds, lanes, busLanes, signals, greens, busLines, facilities, works: world.services.projects, lineEdits }, placesDelta, agents,
    econ: { budget: { ...world.econ.budget }, growth: { ...world.econ.growth }, demand: { ...world.econ.demand } }, stats: { ...A.stats }, mandate: world.mandate.serialize(),
  };
}

/** aplica um save sobre uma simulação recém-criada com a mesma config */
export function restore(sim: Simulation, save: SaveFile) {
  const { world, engine } = sim;
  const iv = new Interventions(engine, true);
  const P = world.pop.places;
  for (const [p, r, d] of save.placesDelta) { P.residents[p] = r; P.dwell[p] = d; }
  engine.clock.t = save.clockT; engine.rng.state = save.rngState;
  engine.resync();
  for (const f of save.interventions.facilities) iv.addFacility(f.type, f.x, f.y, f.site); // antes dos agentes: há alunos matriculados nelas
  world.services.restoreWorks(save.interventions.works ?? []);
  world.agents.restoreArrays(save.agents.n, save.agents);
  world.agents.planDay(engine.clock.weekday, engine.clock.minuteOfDay);
  for (const l of save.interventions.busLines) iv.addBusLine(l.stops, l.headway);
  for (const [id, h, on] of save.interventions.lineEdits ?? []) { world.transit.setHeadway(id, h); if (!on) world.transit.setActive(id, false, engine.ctx); }
  for (const l of save.interventions.closed) iv.toggleRoad(l);
  for (const [l, k] of save.interventions.speeds) iv.setSpeed(l, k);
  for (const [l, n] of save.interventions.lanes) iv.setLanes(l, n);
  if (save.interventions.busLanes?.length) world.traffic.setBusLane(save.interventions.busLanes, true);
  for (const on of [1, 0]) { const ns = (save.interventions.signals ?? []).filter((s) => s[1] === on).map((s) => s[0]); if (ns.length) world.traffic.setSignal(ns, on === 1); }
  { const N = world.traffic.nodes; N.members.forEach((M, s) => { if (N.manual[s]) world.traffic.setGreen(M[0], null); }); } // o cenário pode começar com um sinal fixo que o jogador já soltou
  for (const [n, v] of save.interventions.greens ?? []) world.traffic.setGreen(n, v);
  Object.assign(world.econ.budget, save.econ.budget); Object.assign(world.econ.growth, save.econ.growth); Object.assign(world.econ.demand, save.econ.demand);
  Object.assign(world.agents.stats, save.stats);
  if (save.mandate) world.mandate.restore(save.mandate);
  world.services.recompute(engine.ctx);
  engine.bus.emit('loaded', {});
}

export function baselineOf(sim: Simulation) {
  const P = sim.world.pop.places;
  return { residents: P.residents.slice(0, P.n), dwell: P.dwell.slice(0, P.n), facilities: sim.world.city.facilities.x.length, lines: sim.world.transit.lines.length };
}
