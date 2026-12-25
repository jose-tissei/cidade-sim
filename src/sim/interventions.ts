import type { Engine } from '../core/engine.ts';
import type { World } from './world.ts';
import { FISCAL } from '../economia/params.ts';
import { SERVICE_LABEL } from '../servicos/services-system.ts';

/** Ações do jogador. Cada uma altera o estado, emite eventos e registra um marcador de intervenção. */
export class Interventions {
  constructor(private engine: Engine<World>) {}
  private get w() { return this.engine.ctx.world; }
  private mark(label: string) { this.engine.bus.emit('intervention', { label, simTime: this.engine.clock.t }); }

  /** fecha/reabre o trecho; com radius>0, todos os trechos de mesmo nome num raio (m) — "fechar a avenida" */
  toggleRoad(link: number, radius = 0): boolean {
    const g = this.w.graph, d = g.data;
    const close = !g.closed[g.linkFwd[link]];
    const links = [link];
    if (radius > 0 && d.nameIdx[link] >= 0) {
      const mx = g.nodeX[d.a[link]], my = g.nodeY[d.a[link]];
      for (const n of g.nodesWithin(mx, my, radius)) for (let k = g.outStart[n]; k < g.outStart[n + 1]; k++) {
        const l = g.eLink[g.outEdges[k]];
        if (l !== link && d.nameIdx[l] === d.nameIdx[link] && !links.includes(l)) links.push(l);
      }
    }
    for (const l of links) g.setLinkClosed(l, close);
    this.engine.bus.emit('road:changed', { links, kind: close ? 'close' : 'open' });
    this.mark(`${close ? 'Fechou' : 'Abriu'} ${g.name(link)}${links.length > 1 ? ` (${links.length} trechos, raio ${radius} m)` : ''}`);
    return close;
  }
  setSpeed(link: number, kmh: number) {
    const g = this.w.graph;
    g.setLinkSpeedKmh(link, kmh);
    this.engine.bus.emit('road:changed', { links: [link], kind: 'speed' });
    this.mark(`${g.name(link)}: ${kmh} km/h`);
  }
  setLanes(link: number, lanes: number) {
    const g = this.w.graph;
    g.setLinkLanes(link, Math.max(1, Math.min(5, lanes)));
    this.engine.bus.emit('road:changed', { links: [link], kind: 'lanes' });
    this.mark(`${g.name(link)}: ${lanes} faixa(s)/sentido`);
  }
  addBusLine(stops: [number, number][], headwayMin = 10): number {
    const w = this.w;
    const id = w.transit.addLine('P' + (w.transit.lines.length + 1), 'Linha do jogador', stops, true, headwayMin);
    if (id < 0) return -1;
    w.transit.rebuildGrid();
    w.econ.spend(FISCAL.busLineBuild);
    this.engine.bus.emit('busline:added', { line: id });
    this.mark(`Nova linha de ônibus (${w.transit.lines[id].stopX.length} paradas, ${headwayMin} min)`);
    return id;
  }
  addFacility(type: number, x: number, y: number): { id: number; before: number; after: number } {
    const w = this.w;
    const before = w.services.cityCoverage[type];
    const id = w.services.addFacility(type, x, y, this.engine.ctx);
    w.econ.spend(FISCAL.facilityBuild[type] ?? 0);
    const after = w.services.cityCoverage[type];
    this.mark(`${SERVICE_LABEL[type]} nova: cobertura ${(before * 100).toFixed(1)}% → ${(after * 100).toFixed(1)}%`);
    return { id, before, after };
  }
}
