import type { System, SimContext } from '../core/engine.ts';
import type { World } from '../sim/world.ts';
import { Router } from '../trafego/router.ts';
import { isRes, addFacilityPlace } from '../populacao/places.ts';
import { FACILITY_TYPES } from '../geo/types.ts';

/** distância máxima a pé (m, pela rua) para considerar "coberto", por tipo de serviço */
export const COVER_M = [800, 1000, 1500, 1500];
export const FACILITY_CAP: Record<number, number> = { 0: 700, 1: 400, 2: 1, 3: 1 };
/** Terreno: meio da frente (x, y), direção da rua (nx, ny), frente e fundo (m). */
export interface Site { x: number; y: number; nx: number; ny: number; w: number; d: number }
/** unidade em construção: só atende depois de pronta */
export interface Project { id: number; type: number; x: number; y: number; site?: Site; start: number; ready: number }
export const SERVICE_LABEL = ['Escola', 'Saúde', 'Segurança', 'Terminal'];

/**
 * Subsistema SERVIÇOS: cobertura de escola / saúde / segurança por DISTÂNCIA A PÉ (Dijkstra multi-fonte no grafo,
 * sem mão de direção) até a unidade mais próxima, agregada por setor censitário (pessoas cobertas / pessoas).
 * Cobertura alimenta a atratividade dos bairros (economia). Recalcula quando as unidades mudam.
 * Obras do jogador (`projects`) viram unidade quando chega a hora.
 * Eventos: escuta 'facility:added'; emite 'services:updated', 'facility:ready'.
 */
export class ServicesSystem implements System<World> {
  readonly name = 'servicos';
  /** distância a pé até o serviço mais próximo (m) por nó, por tipo */
  dist: Float32Array[] = [];
  /** cobertura (0..1) por tipo × setor, e global por tipo */
  sectorCoverage: Float32Array[] = [];
  cityCoverage = [0, 0, 0, 0];
  private dirty = true;
  private w!: World;
  private resPlaces: number[] = [];
  version = 0;
  projects: Project[] = []; private nextWork = 1;
  /** terreno das unidades construídas pelo jogador, por índice da unidade */
  readonly sites = new Map<number, Site>();

  init(ctx: SimContext<World>) {
    this.w = ctx.world;
    const { graph, city } = this.w;
    this.dist = FACILITY_TYPES.map(() => new Float32Array(graph.nN));
    this.sectorCoverage = FACILITY_TYPES.map(() => new Float32Array(city.sectors.id.length));
    const { places } = this.w.pop;
    for (let p = 0; p < places.n; p++) if (isRes(places.kind[p]) && places.residents[p] > 0) this.resPlaces.push(p);
    ctx.bus.on('facility:added', () => { this.dirty = true; });
    this.recompute(ctx);
  }

  /** começa uma obra; `days` = dias até abrir */
  startWork(type: number, x: number, y: number, days: number, ctx: SimContext<World>, site?: Site): Project { const t = ctx.clock.t, p = { id: this.nextWork++, type, x, y, site, start: t, ready: t + days * 86400 }; this.projects.push(p); return p; }
  cancelWork(p: Project) { this.projects = this.projects.filter((o) => o !== p); }
  /** abre a unidade */
  finishWork(p: Project, ctx: SimContext<World>): number { this.cancelWork(p); const id = this.addFacility(p.type, p.x, p.y, ctx, p.site); ctx.bus.emit('facility:ready', { id, type: p.type }); return id; }
  restoreWorks(L: Project[]) { this.projects = L.map((p) => ({ ...p })); this.nextWork = Math.max(0, ...L.map((p) => p.id)) + 1; }
  update(_dt: number, ctx: SimContext<World>) { for (const p of this.projects.filter((p) => p.ready <= ctx.clock.t)) this.finishWork(p, ctx); if (this.dirty) this.recompute(ctx); }

  recompute(ctx?: SimContext<World>) {
    this.dirty = false;
    const { graph, city, pop } = this.w;
    const fac = city.facilities;
    const nSec = city.sectors.id.length;
    for (let t = 0; t < FACILITY_TYPES.length; t++) {
      const src: number[] = [];
      for (let f = 0; f < fac.x.length; f++) if (fac.type[f] === t) { const n = graph.nearestNode(fac.x[f], fac.y[f]); if (n >= 0) src.push(n); }
      Router.walkFrom(graph, src, COVER_M[t] * 6, this.dist[t]);
      const cov = new Float64Array(nSec), tot = new Float64Array(nSec);
      let c = 0, a = 0;
      for (const p of this.resPlaces) {
        const s = pop.places.sector[p], r = pop.places.residents[p], n = pop.places.node[p];
        tot[s] += r; a += r;
        if (this.dist[t][n] <= COVER_M[t]) { cov[s] += r; c += r; }
      }
      for (let s = 0; s < nSec; s++) this.sectorCoverage[t][s] = tot[s] ? cov[s] / tot[s] : 0;
      this.cityCoverage[t] = a ? c / a : 0;
    }
    this.version++;
    ctx?.bus.emit('services:updated', { coverage: [...this.cityCoverage] });
  }

  /** instala nova unidade (ação do jogador). Retorna índice da unidade. */
  addFacility(type: number, x: number, y: number, ctx: SimContext<World>, site?: Site, name = 'Novo(a) ' + SERVICE_LABEL[type]): number {
    const { city, pop, graph } = this.w;
    const f = city.facilities;
    const cap = FACILITY_CAP[type] ?? 1;
    f.x.push(x); f.y.push(y); f.type.push(type); f.cap.push(cap); f.name.push(name); f.source.push('player');
    const id = f.x.length - 1; if (site) this.sites.set(id, site);
    const p = addFacilityPlace(pop.places, x, y, type, cap, id);
    pop.places.node[p] = graph.nearestNode(x, y);
    pop.facilityPlace.push(p);
    ctx.bus.emit('facility:added', { id, type, x, y });
    this.recompute(ctx);
    return id;
  }
  /** desfaz a ÚLTIMA unidade instalada (só antes de alguém passar a usá-la) */
  removeLast(ctx: SimContext<World>) {
    const { city, pop } = this.w, f = city.facilities;
    this.sites.delete(f.x.length - 1);
    for (const a of [f.x, f.y, f.type, f.cap, f.name, f.source]) a.pop();
    const p = pop.facilityPlace.pop()!; pop.places.facility[p] = -1; pop.places.jobs[p] = 0; if (p === pop.places.n - 1) pop.places.n--;
    this.recompute(ctx);
  }
  /** e se houvesse uma unidade em (x, y)? Moradores que passariam a chegar a pé e, com `zone`, a parcela atendida naquela área */
  whatIf(type: number, x: number, y: number, zone?: { x: number; y: number; r: number }): { gain: number; served: number } {
    const g = this.w.graph, P = this.w.pop.places, d = (this.trial ??= new Float32Array(g.nN)), n0 = g.nearestNode(x, y); Router.walkFrom(g, n0 >= 0 ? [n0] : [], COVER_M[type], d); let gain = 0, c = 0, a = 0;
    for (const p of this.resPlaces) { const n = P.node[p], old = this.dist[type][n] <= COVER_M[type], now = d[n] <= COVER_M[type], r = P.residents[p]; if (now && !old) gain += r; if (zone && Math.hypot(P.x[p] - zone.x, P.y[p] - zone.y) <= zone.r) { a += r; if (old || now) c += r; } }
    return { gain, served: a ? c / a : NaN };
  }
  private trial?: Float32Array;
  /** cobertura (0..1) das pessoas que moram a até `r` m de (x, y) */
  coverageAround(type: number, x: number, y: number, r: number): number {
    const P = this.w.pop.places; let c = 0, a = 0;
    for (const p of this.resPlaces) if (Math.hypot(P.x[p] - x, P.y[p] - y) <= r) { a += P.residents[p]; if (this.dist[type][P.node[p]] <= COVER_M[type]) c += P.residents[p]; }
    return a ? c / a : 1;
  }
}
