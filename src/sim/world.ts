import type { BakedCity } from '../geo/types.ts';
import type { RoadGraph } from '../geo/road-graph.ts';
import type { PopulationBuild } from '../populacao/places.ts';
import type { TrafficSystem } from '../trafego/traffic-system.ts';
import type { AgentSystem } from '../agentes/agent-system.ts';
import type { TransitSystem } from '../transporte-publico/transit-system.ts';
import type { EconomySystem } from '../economia/economy-system.ts';
import type { ServicesSystem } from '../servicos/services-system.ts';
import type { MetricsSystem } from '../core/metrics-system.ts';
import type { MandateSystem } from '../mandato/mandate-system.ts';
import type { GameClock } from '../core/clock.ts';

export interface SimConfig { scale: number; seed: number; startHour: number; scenario?: string }

/** Estado global: composição dos subsistemas. Cada módulo lê os outros SÓ por esta interface (e eventos). */
export interface World {
  config: SimConfig;
  city: BakedCity;
  graph: RoadGraph;
  pop: PopulationBuild;
  clock: GameClock;
  traffic: TrafficSystem;
  agents: AgentSystem;
  transit: TransitSystem;
  econ: EconomySystem;
  services: ServicesSystem;
  metrics: MetricsSystem;
  mandate: MandateSystem;
}
