import type { BakedCity } from '../geo/types.ts';
import { RoadGraph } from '../geo/road-graph.ts';
import { buildPopulation, scaleJobs } from '../populacao/places.ts';
import { EXPECTED_WORKER_SHARE } from '../populacao/demografia.ts';
import { Engine } from '../core/engine.ts';
import { TrafficSystem } from '../trafego/traffic-system.ts';
import { TransitSystem } from '../transporte-publico/transit-system.ts';
import { AgentSystem } from '../agentes/agent-system.ts';
import { EconomySystem } from '../economia/economy-system.ts';
import { ServicesSystem } from '../servicos/services-system.ts';
import { MetricsSystem } from '../core/metrics-system.ts';
import { MandateSystem } from '../mandato/mandate-system.ts';
import type { World, SimConfig } from './world.ts';
import { makeRng } from '../geo/geom.ts';

export const DEFAULT_CONFIG: SimConfig = { scale: 6, seed: 42, startHour: 5.5 };

export interface Simulation { engine: Engine<World>; world: World }

/** Raiz de composição: monta o World e registra os subsistemas na ordem de execução. */
export function createSimulation(city: BakedCity, cfg: Partial<SimConfig> = {}): Simulation {
  const config = { ...DEFAULT_CONFIG, ...cfg };
  const F = city.facilities; city = { ...city, facilities: { x: [...F.x], y: [...F.y], type: [...F.type], cap: [...F.cap], name: [...F.name], source: [...F.source] } }; // o jogador acrescenta unidades: cada partida tem a sua cópia
  const graph = new RoadGraph(city.roads);
  const pop = buildPopulation(city, graph, makeRng(config.seed + 1));
  const urbanPop = city.sectors.pop.reduce((a, b, i) => a + (city.sectors.urban[i] ? b : 0), 0);
  scaleJobs(pop.places, urbanPop * EXPECTED_WORKER_SHARE * 1.02);
  const world = {
    config, city, graph, pop,
    traffic: new TrafficSystem(graph), transit: new TransitSystem({ scale: config.scale }), agents: new AgentSystem({ scale: config.scale }),
    econ: new EconomySystem(), services: new ServicesSystem(), metrics: new MetricsSystem(), mandate: new MandateSystem(config.scenario, config.seed),
  } as World;
  const engine = new Engine<World>(world, config.seed, config.startHour);
  world.clock = engine.clock;
  world.transit.bind(world);           // roteador necessário antes de construir as linhas
  world.transit.buildFromCity();
  world.agents.populate(world, engine.rng);
  engine
    .register(world.services)   // cobertura antes da economia
    .register(world.traffic)
    .register(world.transit)
    .register(world.agents)
    .register(world.econ)
    .register(world.metrics)
    .register(world.mandate);   // por último: lê o dia já fechado pelos outros
  engine.init();
  return { engine, world };
}
