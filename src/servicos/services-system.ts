import type { System, SimContext } from '../core/engine.ts';
import type { World } from '../sim/world.ts';
import { Router } from '../trafego/router.ts';
import { isRes, addFacilityPlace } from '../populacao/places.ts';
import { FACILITY_TYPES } from '../geo/types.ts';

/** tempo máximo (s, a ~velocidade livre) para considerar "coberto" por tipo de serviço */
export const COVER_S = [8 * 60, 10 * 60, 8 * 60, 8 * 60];
export const FACILITY_CAP: Record<number, number> = { 0: 700, 1: 400, 2: 1, 3: 1 };
export const SERVICE_LABEL = ['Escola', 'Saúde', 'Segurança', 'Terminal'];

/**
 * Subsistema SERVIÇOS: cobertura de escola / saúde / segurança por TEMPO DE VIAGEM (Dijkstra multi-fonte no grafo,
 * respeitando vias fechadas) até a unidade mais próxima, agregada por setor censitário (pessoas cobertas / pessoas).
 * Cobertura alimenta a atratividade dos bairros (economia). Recalcula quando a malha ou as unidades mudam.
 * Eventos: escuta 'road:changed', 'facility:added'; emite 'services:updated'.
 */
export class ServicesSystem implements System<World> {
  readonly name = 'servicos';
  /** tempo até o serviço mais próximo (s) por nó, por tipo */
  dist: Float32Array[] = [];
  /** cobertura (0..1) por tipo × setor, e global por tipo */
  sectorCoverage: Float32Array[] = [];
  cityCoverage = [0, 0, 0, 0];
  private dirty = true;
  private w!: World;
  private ff!: Float32Array;
  private resPlaces: number[] = [];
  version = 0;

  init(ctx: SimContext<World>) {
    this.w = ctx.world;
    const { graph, city } = this.w;
    this.ff = new Float32Array(graph.nE);
    this.dist = FACILITY_TYPES.map(() => new Float32Array(graph.nN));
    this.sectorCoverage = FACILITY_TYPES.map(() => new Float32Array(city.sectors.id.length));
    const { places } = this.w.pop;
    for (let p = 0; p < places.n; p++) if (isRes(places.kind[p]) && places.residents[p] > 0) this.resPlaces.push(p);
    ctx.bus.on('road:changed', () => { this.dirty = true; });
    ctx.bus.on('facility:added', () => { this.dirty = true; });
    this.recompute(ctx);
  }

  update(_dt: number, ctx: SimContext<World>) { if (this.dirty) this.recompute(ctx); }

  recompute(ctx?: SimContext<World>) {
    this.dirty = false;
    const { graph, city, pop } = this.w;
    for (let e = 0; e < graph.nE; e++) this.ff[e] = graph.eLen[e] / graph.eVf[e] + (graph.nodeSignal[graph.eTo[e]] ? 6 : 0);
    const fac = city.facilities;
    const nSec = city.sectors.id.length;
    for (let t = 0; t < FACILITY_TYPES.length; t++) {
      const src: number[] = [];
      for (let f = 0; f < fac.x.length; f++) if (fac.type[f] === t) { const n = graph.nearestNode(fac.x[f], fac.y[f]); if (n >= 0) src.push(n); }
      Router.multiSource(graph, src, this.ff, COVER_S[t] * 2, this.dist[t]);
      const cov = new Float64Array(nSec), tot = new Float64Array(nSec);
      let c = 0, a = 0;
      for (const p of this.resPlaces) {
        const s = pop.places.sector[p], r = pop.places.residents[p], n = pop.places.node[p];
        tot[s] += r; a += r;
        if (this.dist[t][n] <= COVER_S[t]) { cov[s] += r; c += r; }
      }
      for (let s = 0; s < nSec; s++) this.sectorCoverage[t][s] = tot[s] ? cov[s] / tot[s] : 0;
      this.cityCoverage[t] = a ? c / a : 0;
    }
    this.version++;
    ctx?.bus.emit('services:updated', { coverage: [...this.cityCoverage] });
  }

  /** instala nova unidade (ação do jogador). Retorna índice da unidade. */
  addFacility(type: number, x: number, y: number, ctx: SimContext<World>, name = 'Novo(a) ' + SERVICE_LABEL[type]): number {
    const { city, pop, graph } = this.w;
    const f = city.facilities;
    const cap = FACILITY_CAP[type] ?? 1;
    f.x.push(x); f.y.push(y); f.type.push(type); f.cap.push(cap); f.name.push(name); f.source.push('player');
    const id = f.x.length - 1;
    const p = addFacilityPlace(pop.places, x, y, type, cap, id);
    pop.places.node[p] = graph.nearestNode(x, y);
    pop.facilityPlace.push(p);
    ctx.bus.emit('facility:added', { id, type, x, y });
    this.recompute(ctx);
    return id;
  }
}
