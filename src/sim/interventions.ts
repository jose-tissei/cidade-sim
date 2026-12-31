import type { Engine } from '../core/engine.ts';
import type { World } from './world.ts';
import type { Probe } from '../trafego/previsao.ts';
import { FISCAL, speedCap } from '../economia/params.ts';
import { SERVICE_LABEL, type Project, type Site } from '../servicos/services-system.ts';

/** resultado de uma ação: feita, ou recusada com o motivo (texto para o jogador) */
export type Result = { ok: true; cost: number } | { ok: false; why: string };
/** como um lugar estava antes da primeira mexida do jogador; vai no jogo salvo */
export interface Origin {
  nodes: number[]; /** nós com semáforo; verde fixado (s), null = automático; [trecho, faixas] */ signal: number[]; green: number | null; lanes: [number, number][];
  day: number; cost: number; probe?: Probe;
}
export interface Undo { label: string; cost: number; day: number; run: () => void }
const no = (why: string): Result => ({ ok: false, why });
const mi = (v: number) => (v < 1e6 ? `R$ ${Math.round(v / 1000)} mil` : `R$ ${(v / 1e6).toLocaleString('pt-BR', { maximumFractionDigits: 1 })} mi`);

/**
 * Ações do jogador. Cada uma confere regra e saldo, altera o estado, cobra, emite eventos e registra um marcador.
 * `free` = sem regra nem cobrança (carregar jogo, experimentos).
 */
export class Interventions {
  /** última ação que ainda pode ser desfeita (a interface limita a 10 s; a virada do dia também encerra) */
  last: Undo | null = null;
  /** ações proibidas pelo cenário, com o motivo */
  blocked: Partial<Record<'lanes' | 'speed' | 'close' | 'signal' | 'bus' | 'service', string>> = {};
  constructor(private engine: Engine<World>, private free = false) {}
  private get w() { return this.engine.ctx.world; }
  private mark(label: string, nodes: number[] = [], cost = 0) { this.engine.bus.emit('intervention', { label, simTime: this.engine.clock.t, nodes, cost }); }
  /** motivo para não poder gastar `cost`, ou null */
  cant(cost: number): string | null {
    const b = this.w.econ.budget.balance; return this.free || cost <= 0 || b >= cost ? null : `Custa ${mi(cost)}. ${b > 0 ? `Faltam ${mi(cost - b)}` : 'O caixa está no vermelho'}.`;
  }
  private pay(cost: number) { if (!this.free && cost) this.w.econ.spend(cost); }
  private did(label: string, cost: number, run: () => void): Result { this.last = this.free ? null : { label, cost, day: this.engine.clock.day, run }; return { ok: true, cost }; }
  /** desfaz a última ação e devolve o dinheiro */
  undo(): boolean {
    const u = this.last; this.last = null; if (!u || u.day !== this.engine.clock.day) return false;
    u.run(); this.w.econ.spend(-u.cost); this.engine.bus.emit('intervention:undone', { label: u.label }); return true;
  }

  // ---------------- voltar como estava ----------------
  private get origins() { return this.w.mandate.s.origins; }
  origin(nodes: number[]) { return this.origins.find((o) => o.nodes.some((n) => nodes.includes(n))); }
  /** guarda como o lugar está, se o jogador ainda não mexeu nele; chamar antes da primeira ação */
  remember(nodes: number[], links: number[], probe?: Probe): Origin {
    const g = this.w.graph, N = this.w.traffic.nodes, s = N.at[nodes[0]]; let o = this.origin(nodes);
    if (!o) { this.origins.push((o = { nodes: [...nodes], signal: nodes.filter((n) => g.nodeSignal[n]), green: s >= 0 && N.manual[s] ? N.mainGreen(s) : null, lanes: [], day: this.engine.clock.day, cost: 0, probe })); if (this.origins.length > 60) this.origins.shift(); }
    for (const l of links) if (!o.lanes.some((x) => x[0] === l)) o.lanes.push([l, g.eLanes[g.linkFwd[l]]]);
    return o;
  }
  /** o lugar está diferente do que era? */
  changed(o: Origin): boolean {
    const g = this.w.graph, N = this.w.traffic.nodes, s = N.at[o.nodes[0]]; if (o.nodes.some((n) => (g.nodeSignal[n] === 1) !== o.signal.includes(n)) || o.lanes.some(([l, n]) => g.eLanes[g.linkFwd[l]] !== n)) return true;
    return s >= 0 && (N.manual[s] ? N.mainGreen(s) : null) !== o.green;
  }
  /** o dinheiro volta enquanto o pedido do lugar está aberto ou no mesmo dia da obra */
  refund(o: Origin) { return o.day === this.engine.clock.day || this.w.mandate.open.some((c) => c.nodes.some((n) => o.nodes.includes(n))) ? o.cost : 0; }
  /** desfaz tudo o que o jogador mudou neste lugar */
  revert(o: Origin): number {
    const w = this.w, g = w.graph, back = this.refund(o), on = o.nodes.filter((n) => o.signal.includes(n) && !g.nodeSignal[n]), off = o.nodes.filter((n) => !o.signal.includes(n) && g.nodeSignal[n]), L = o.lanes.filter(([l, n]) => g.eLanes[g.linkFwd[l]] !== n);
    if (off.length) w.traffic.setSignal(off, false); if (on.length) w.traffic.setSignal(on, true); for (const [l, n] of L) g.setLinkLanes(l, n);
    if (L.length) this.engine.bus.emit('road:changed', { links: L.map((x) => x[0]), kind: 'lanes' }); if (w.traffic.nodes.at[o.nodes[0]] >= 0) w.traffic.setGreen(o.nodes[0], o.green);
    this.engine.bus.emit('signals:changed', { nodes: o.nodes }); this.origins.splice(this.origins.indexOf(o), 1); this.last = null; if (back) w.econ.spend(-back);
    this.engine.bus.emit('intervention:reverted', { label: w.traffic.nodes.label(o.nodes), nodes: o.nodes }); return back;
  }

  // ---------------- vias ----------------
  /** fecha/reabre o trecho; com radius>0, todos os trechos de mesmo nome num raio (m) — "fechar a avenida" */
  toggleRoad(link: number, radius = 0): Result & { closed?: boolean } {
    if (this.blocked.close) return no(this.blocked.close);
    const g = this.w.graph, d = g.data;
    const close = !g.closed[g.linkFwd[link]];
    const links = [link];
    if (radius > 0 && d.nameIdx[link] >= 0) {
      const mx = g.nodeX[d.a[link]], my = g.nodeY[d.a[link]];
      for (const n of g.nodesWithin(mx, my, radius)) for (let k = g.outStart[n]; k < g.outStart[n + 1]; k++) {
        const l = g.eLink[g.outEdges[k]];
        if (l !== link && d.nameIdx[l] === d.nameIdx[link] && !!g.closed[g.linkFwd[l]] !== close && !links.includes(l)) links.push(l);
      }
    }
    const put = (on: boolean) => { for (const l of links) g.setLinkClosed(l, on); this.engine.bus.emit('road:changed', { links, kind: on ? 'close' : 'open' }); };
    put(close); const label = `${close ? 'Fechou' : 'Reabriu'} ${g.name(link)}`;
    this.mark(label, [d.a[link], d.b[link]]);
    return { ...this.did(label, 0, () => put(!close)), closed: close };
  }
  /** maior velocidade permitida no trecho (km/h): o teto da classe, ou a original se já era maior */
  maxSpeed(link: number) { const g = this.w.graph; return Math.max(speedCap(g.data.cls[link]), Math.round((g.baseVf[g.linkFwd[link]] * 3.6) / 0.85)); }
  setSpeed(link: number, kmh: number): Result {
    const g = this.w.graph, was = Math.round((g.eVf[g.linkFwd[link]] * 3.6) / 0.85), cost = FISCAL.speedChange;
    if (!this.free) {
      if (this.blocked.speed) return no(this.blocked.speed);
      if (kmh > this.maxSpeed(link)) return no(`O limite desta via é ${this.maxSpeed(link)} km/h.`);
      if (kmh < 10) return no('O mínimo é 10 km/h.');
      const w = this.cant(cost); if (w) return no(w);
    }
    const put = (v: number) => { g.setLinkSpeedKmh(link, v); this.engine.bus.emit('road:changed', { links: [link], kind: 'speed' }); };
    put(kmh); this.pay(cost); const label = `${g.name(link)}: ${kmh} km/h`; this.mark(label, [g.data.a[link], g.data.b[link]], cost);
    return this.did(label, cost, () => put(was));
  }
  maxLanes(link: number) { const g = this.w.graph; return Math.min(5, g.baseLanes[g.linkFwd[link]] + 1); }
  lanesCost(link: number | number[], lanes: number): number {
    if (Array.isArray(link)) return link.reduce((a, l) => a + this.lanesCost(l, lanes), 0); const g = this.w.graph, e = g.linkFwd[link], km = (g.data.len[link] / 1000) * (g.linkBwd[link] >= 0 ? 2 : 1);
    return Math.round((lanes > g.eLanes[e] && lanes > g.baseLanes[e] ? FISCAL.laneBuildKm : FISCAL.lanePaintKm) * km);
  }
  /** um trecho, ou vários seguidos da mesma rua numa obra só */
  setLanes(link: number | number[], lanes: number): Result {
    const g = this.w.graph, L = Array.isArray(link) ? link : [link], was = L.map((l) => g.eLanes[g.linkFwd[l]]), cost = this.lanesCost(link, lanes);
    if (!this.free) {
      if (this.blocked.lanes) return no(this.blocked.lanes);
      if (lanes < 2 && L.some((l) => g.busLane[g.linkFwd[l]])) return no('Apague antes a faixa de ônibus.');
      if (lanes < 1) return no('A via precisa de pelo menos uma faixa.');
      if (L.some((l) => lanes > this.maxLanes(l))) return no('Só cabe uma faixa a mais que a original.');
      const w = this.cant(cost); if (w) return no(w);
    }
    const put = (n: number[]) => { L.forEach((l, i) => g.setLinkLanes(l, n[i])); this.engine.bus.emit('road:changed', { links: L, kind: 'lanes' }); };
    put(L.map(() => lanes)); this.pay(cost); const label = `${g.name(L[0])}: ${lanes} ${lanes > 1 ? 'faixas' : 'faixa'} por sentido`; this.mark(label, L.flatMap((l) => [g.data.a[l], g.data.b[l]]), cost);
    return this.did(label, cost, () => put(was));
  }

  /** trechos da mesma via, a até 1,5 km, em que cabe (ou já existe) faixa de ônibus */
  busLaneLinks(link: number, on: boolean): number[] {
    const g = this.w.graph, d = g.data, out: number[] = [], ok = (l: number) => (on ? !g.busLane[g.linkFwd[l]] && g.eLanes[g.linkFwd[l]] >= 2 && d.cls[l] <= 4 : g.busLane[g.linkFwd[l]] === 1);
    if (ok(link)) out.push(link); if (d.nameIdx[link] < 0) return out;
    const S = new Set(out); for (const n of g.nodesWithin(g.nodeX[d.a[link]], g.nodeY[d.a[link]], 1500)) for (const l of g.linksAt(n)) if (!S.has(l) && d.nameIdx[l] === d.nameIdx[link] && ok(l)) { S.add(l); out.push(l); }
    return out;
  }
  busLaneCost(links: number[]) { const g = this.w.graph; return Math.round(links.reduce((a, l) => a + (g.data.len[l] / 1000) * (g.linkBwd[l] >= 0 ? 2 : 1), 0) * FISCAL.lanePaintKm); }
  /** reserva a faixa da direita para os ônibus (ou devolve aos carros) na via, num raio de 1,5 km */
  setBusLane(link: number, on: boolean): Result {
    const g = this.w.graph; if (this.blocked.bus) return no(this.blocked.bus);
    const L = this.busLaneLinks(link, on); if (!L.length || !L.includes(link)) return no('A faixa de ônibus precisa de avenida ou via coletora com duas faixas ou mais por sentido.');
    const cost = this.busLaneCost(L), c = this.cant(cost); if (c) return no(c); const km = L.reduce((a, l) => a + g.data.len[l], 0) / 1000;
    const put = (v: boolean) => { this.w.traffic.setBusLane(L, v); this.w.transit.updateDelays(); this.engine.bus.emit('road:changed', { links: L, kind: 'lanes' }); };
    put(on); this.pay(cost); const label = `${on ? 'Faixa de ônibus' : 'Apagou a faixa de ônibus'}: ${g.name(link)}, ${km.toLocaleString('pt-BR', { maximumFractionDigits: 1 })} km`; this.mark(label, [g.data.a[link], g.data.b[link]], cost);
    return this.did(label, cost, () => put(!on));
  }

  // ---------------- semáforos ----------------
  /** duas avenidas (ou vias maiores) se cruzam aqui: num mandato, o semáforo não pode sair. A simulação não mede acidentes; esta regra os representa. */
  needsSignal(nodes: number[]) {
    const g = this.w.graph, N = this.w.traffic.nodes, s = N.at[nodes[0]]; if (s < 0) return false;
    const big = [0, 1].map((p) => N.approaches[s].some((e) => N.phase[e] === p && g.eCls[e] <= 3)); return big[0] && big[1];
  }
  /** instala ou retira o semáforo do cruzamento formado por estes nós */
  setSignal(nodes: number[], on: boolean): Result {
    const w = this.w, cost = on ? FISCAL.signalBuild : FISCAL.signalRemove, N = w.traffic.nodes; if (this.blocked.signal) return no(this.blocked.signal);
    if (!on && !this.free && w.mandate.rules.days && this.needsSignal(nodes)) return no('Duas avenidas se cruzam aqui: sem semáforo, o risco de acidente é alto demais.');
    const c = this.cant(cost); if (c) return no(c);
    const s = N.at[nodes[0]], green = s >= 0 && N.manual[s] ? N.mainGreen(s) : null, was = nodes.map((n) => w.graph.nodeSignal[n]);
    const put = (v: boolean) => { w.traffic.setSignal(nodes, v); this.engine.bus.emit('signals:changed', { nodes }); };
    put(on); this.pay(cost); const label = `${on ? 'Semáforo novo' : 'Retirou semáforo'}: ${N.label(nodes)}`; this.mark(label, nodes, cost);
    return this.did(label, cost, () => { const back = nodes.filter((_, i) => was[i]); if (on) put(false); else { w.traffic.setSignal(back.length ? back : nodes, true); if (green !== null) w.traffic.setGreen(nodes[0], green); this.engine.bus.emit('signals:changed', { nodes }); } });
  }
  /** verde (s) do eixo principal; null = automático, pela demanda */
  setGreen(node: number, green: number | null): Result {
    const N = this.w.traffic.nodes, s = N.at[node]; if (s < 0) return no('Não há semáforo aqui.'); if (this.blocked.signal) return no(this.blocked.signal);
    const was = N.manual[s] ? N.mainGreen(s) : null, put = (v: number | null) => { this.w.traffic.setGreen(node, v); this.engine.bus.emit('signals:changed', { nodes: N.members[N.at[node]] ?? [node] }); };
    put(green); const label = `${N.label(N.members[s])}: ${green === null ? 'verde automático' : `verde principal ${N.mainGreen(s).toFixed(0)} s`}`;
    this.mark(label, N.members[s]);
    return this.did(label, 0, () => put(was));
  }

  // ---------------- ônibus ----------------
  /** cria a linha, ida e volta */
  addBusLine(stops: [number, number][], headwayMin = 10): Result & { id?: number } {
    const w = this.w, T = w.transit, cost = FISCAL.busLineBuild; if (this.blocked.bus) return no(this.blocked.bus);
    const c = this.cant(cost); if (c) return no(c);
    const n = T.lines.filter((l) => l.custom && !l.back).length + 1;
    const id = T.addLine(`P${n}`, 'Linha do jogador', stops, true, headwayMin);
    if (id < 0) return no('Não foi possível ligar essas paradas pela rua.');
    const b = T.addLine(`P${n}`, 'Linha do jogador (volta)', [...stops].reverse(), true, headwayMin); if (b >= 0) T.lines[b].back = true;
    T.rebuildGrid(); this.pay(cost);
    this.engine.bus.emit('busline:added', { line: id });
    const label = `Linha ${T.lines[id].ref}: ${T.lines[id].stopX.length} paradas, a cada ${headwayMin} min`; this.mark(label, [], cost);
    return { ...this.did(label, cost, () => T.setActive(id, false, this.engine.ctx)), id };
  }
  setHeadway(id: number, min: number): Result {
    const T = this.w.transit, l = T.lines[id], was = l.headwayPeak; if (this.blocked.bus) return no(this.blocked.bus); if (min < 3 || min > 60) return no('O intervalo vai de 3 a 60 min.');
    T.setHeadway(id, min); const label = `Linha ${l.ref}: a cada ${min} min`; this.mark(label); return this.did(label, 0, () => T.setHeadway(id, was));
  }
  setLineActive(id: number, on: boolean): Result {
    const T = this.w.transit; if (this.blocked.bus) return no(this.blocked.bus);
    T.setActive(id, on, this.engine.ctx); const label = `${on ? 'Religou' : 'Retirou'} a linha ${T.lines[id].ref}`; this.mark(label); return this.did(label, 0, () => T.setActive(id, !on, this.engine.ctx));
  }

  // ---------------- serviços ----------------
  /** compra o terreno e começa a obra; a unidade abre depois de alguns dias. Sem `plot`, um terreno vazio de preço médio. */
  build(type: number, x: number, y: number, plot?: { site: Site; land: number }): Result & { work?: Project } {
    const w = this.w, land = plot?.land ?? w.econ.lotCost(type, x, y), cost = FISCAL.facilityBuild[type] + land; if (this.blocked.service) return no(this.blocked.service);
    const c = this.cant(cost); if (c) return no(c);
    const work = w.services.startWork(type, x, y, FISCAL.facilityDays[type], this.engine.ctx, plot?.site); this.pay(cost);
    const label = `${SERVICE_LABEL[type]}: terreno de ${mi(land)}, obra de ${mi(FISCAL.facilityBuild[type])}`; this.mark(label, [], cost);
    return { ...this.did(label, cost, () => w.services.cancelWork(work)), work };
  }
  /** unidade pronta na hora, sem terreno (carregar jogo, testes) */
  addFacility(type: number, x: number, y: number, site?: Site): Result & { id?: number; before?: number; after?: number } {
    const w = this.w, cost = FISCAL.facilityBuild[type] ?? 0; if (this.blocked.service) return no(this.blocked.service);
    const c = this.cant(cost); if (c) return no(c);
    const before = w.services.cityCoverage[type];
    const id = w.services.addFacility(type, x, y, this.engine.ctx, site);
    this.pay(cost);
    const after = w.services.cityCoverage[type], pc = (v: number) => (v * 100).toLocaleString('pt-BR', { minimumFractionDigits: 1, maximumFractionDigits: 1 }) + '%';
    const label = `${SERVICE_LABEL[type]}: cobertura ${pc(before)} → ${pc(after)}`; this.mark(label, [], cost);
    return { ...this.did(label, cost, () => w.services.removeLast(this.engine.ctx)), id, before, after };
  }
}
