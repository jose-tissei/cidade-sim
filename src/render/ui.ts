import type { Simulation } from '../sim/create.ts';
import { Interventions } from '../sim/interventions.ts';
import { Renderer, type LayerId, type RenderState } from './renderer.ts';
import { Viewport } from './viewport.ts';
import { SPEEDS } from '../core/clock.ts';
import { ROAD_CLASSES } from '../geo/types.ts';
import { SERVICE_LABEL } from '../servicos/services-system.ts';
import { JAM_M } from '../trafego/traffic-system.ts';
import { CYCLE_S } from '../trafego/intersections.ts';
import { GEOM_SRC, HEIGHT_SRC, USES, ringArea, type BuildingCell, type BuildingStore } from '../predios/store.ts';
import type { Renderer3D } from '../render3d/renderer3d.ts';
import type { ColorMode } from '../render3d/buildings-mesh.ts';
import { FISCAL } from '../economia/params.ts';

type Tool = 'inspect' | 'close' | 'bus' | 'service0' | 'service1' | 'service2';
const $ = <T extends HTMLElement>(id: string) => document.getElementById(id) as T;
const fmt = (n: number) => Math.round(n).toLocaleString('pt-BR');
/** Catedral: destino ao abrir o 3D a partir da vista geral (m, projeção local) */
const CENTRO: [number, number] = [2720, 1560];
const money = (v: number) => (v < 0 ? '-' : '') + 'R$ ' + (Math.abs(v) / 1e6).toLocaleString('pt-BR', { maximumFractionDigits: 1 }) + ' mi';

/** UI: ferramentas de intervenção, painéis de métricas e controles de tempo. Não contém regra de simulação. */
export class UI {
  readonly vp = new Viewport();
  readonly state: RenderState = { layer: 'trafego', coverageType: 0, hoverLink: -1, selectedLink: -1, draftStops: [], ghost: null, showAgents: true, showLots: true };
  private tool: Tool = 'inspect';
  private iv!: Interventions;
  private renderer!: Renderer;
  private sim!: Simulation;
  private lastPanel = 0;
  private logLen = 0;
  /** vista 3D: criada na primeira vez que é ligada (Three.js carrega sob demanda) */
  r3: Renderer3D | null = null; is3d = false;
  onSave: () => void = () => {}; onLoad: (f: File) => void = () => {};

  constructor(private base: HTMLCanvasElement, private dyn: HTMLCanvasElement, private glc: HTMLCanvasElement, private store: BuildingStore, private lots: BuildingStore) {}

  bind(sim: Simulation) {
    this.sim = sim; this.iv = new Interventions(sim.engine);
    const { world } = sim;
    this.renderer = new Renderer(this.base, this.dyn, this.vp, world, this.store, this.lots);
    this.r3?.bind(world);
    const ext = world.city.meta.extent;
    this.resize();
    this.vp.fit(ext.minX, ext.minY, ext.maxX, ext.maxY);
    this.logLen = 0;
    $('log').innerHTML = '<small>Nenhuma intervenção ainda.</small>';
    sim.engine.bus.on('intervention', (e) => this.logIntervention(e.label));
    this.buildLegend();
  }

  init() {
    window.addEventListener('resize', () => this.resize());
    // velocidades
    const sp = $('speeds'); sp.innerHTML = '';
    for (const s of SPEEDS) {
      const b = document.createElement('button'); b.className = 'btn'; b.textContent = s === 0 ? '⏸' : s === 1 ? '1×' : s + '×'; b.dataset.s = String(s);
      b.onclick = () => this.setSpeed(s); sp.appendChild(b); sp.append(' ');
    }
    // ferramentas
    const tools: [Tool, string, string][] = [
      ['inspect', '🔍 Inspecionar via', 'Clique numa via: ver dados, fechar/abrir, mudar velocidade e faixas.'],
      ['close', '⛔ Fechar/abrir via', 'Clique numa via para fechar a rua inteira (trechos de mesmo nome num raio de 1,5 km) ou reabri-la. Veículos recalculam a rota; veja o efeito nas vias vizinhas.'],
      ['bus', '🚌 Linha de ônibus', 'Clique em 2+ pontos (paradas, encaixadas na via). Depois "Criar linha". Passageiros passam a considerá-la.'],
      ['service0', '🏫 Escola', 'Clique no mapa para construir uma escola; veja a cobertura (camada Cobertura) mudar.'],
      ['service1', '🏥 Saúde', 'Clique no mapa para construir uma unidade de saúde.'],
      ['service2', '🚓 Segurança', 'Clique no mapa para construir delegacia/bombeiros.'],
    ];
    const tb = $('tools');
    for (const [id, label, help] of tools) {
      const b = document.createElement('button'); b.className = 'btn'; b.textContent = label; b.dataset.tool = id;
      b.onclick = () => { this.setTool(id, help); }; tb.appendChild(b);
    }
    this.setTool('inspect', tools[0][2]);
    ($('layer') as HTMLSelectElement).onchange = (e) => { this.state.layer = (e.target as HTMLSelectElement).value as LayerId; $('covtype').style.display = this.state.layer === 'cobertura' ? '' : 'none'; this.vp.version++; this.buildLegend(); };
    ($('covtype') as HTMLSelectElement).onchange = (e) => { this.state.coverageType = parseInt((e.target as HTMLSelectElement).value); this.vp.version++; };
    ($('chkAgents') as HTMLInputElement).onchange = (e) => (this.state.showAgents = (e.target as HTMLInputElement).checked);
    ($('chkLots') as HTMLInputElement).onchange = (e) => { this.state.showLots = (e.target as HTMLInputElement).checked; this.vp.version++; };
    $('save').onclick = () => this.onSave();
    $('load').onclick = () => $('file').click();
    $('file').onchange = (e) => { const f = (e.target as HTMLInputElement).files?.[0]; if (f) this.onLoad(f); };
    $('btn3d').onclick = () => this.set3d(!this.is3d);
    ($('bcolor') as HTMLSelectElement).onchange = (e) => { this.r3?.setColorMode((e.target as HTMLSelectElement).value as ColorMode); this.buildLegend(); };
    $('rotL').onclick = () => this.r3?.rotate(-30, 0); $('rotR').onclick = () => this.r3?.rotate(30, 0);
    $('tiltU').onclick = () => this.r3?.rotate(0, 12); $('tiltD').onclick = () => this.r3?.rotate(0, -12);
    // ponteiro unificado (mouse + toque): 1 dedo/botão = arrastar ou tocar; 2 dedos = pinça (zoom + mover)
    const c = $('stage');
    const pts = new Map<number, { x: number; y: number }>();
    let tap: { x: number; y: number; moved: boolean; t: number } | null = null;
    let pinch: { a: number; d: number; cx: number; cy: number } | null = null;
    const rel = (e: PointerEvent) => { const r = c.getBoundingClientRect(); return { x: e.clientX - r.left, y: e.clientY - r.top }; };
    const pinchState = () => { const [a, b] = [...pts.values()]; return { a: Math.atan2(b.y - a.y, b.x - a.x), d: Math.hypot(a.x - b.x, a.y - b.y) || 1, cx: (a.x + b.x) / 2, cy: (a.y + b.y) / 2 }; };
    c.addEventListener('wheel', (e) => { e.preventDefault(); const r = c.getBoundingClientRect(); this.zoomAt(e.clientX - r.left, e.clientY - r.top, e.deltaY < 0 ? 1.2 : 1 / 1.2); }, { passive: false });
    c.addEventListener('contextmenu', (e) => e.preventDefault());
    let rot = false;
    c.addEventListener('pointerdown', (e) => {
      c.setPointerCapture(e.pointerId); pts.set(e.pointerId, rel(e)); rot = e.button === 2 || e.ctrlKey || e.shiftKey;
      if (pts.size === 1) tap = { ...rel(e), moved: false, t: performance.now() };
      else { tap = null; pinch = pinchState(); }
    });
    c.addEventListener('pointermove', (e) => {
      const p = rel(e);
      if (!pts.has(e.pointerId)) { if (e.pointerType === 'mouse') this.hover(p.x, p.y); return; }
      const prev = pts.get(e.pointerId)!; pts.set(e.pointerId, p);
      if (pts.size >= 2 && pinch) {
        const n = pinchState();
        if (this.is3d && this.r3) { // 3D: girar os dedos = rotação; arrastar os dois na vertical = inclinação
          let da = ((n.a - pinch.a) * 180) / Math.PI; if (da > 180) da -= 360; if (da < -180) da += 360;
          this.r3.rotate(-da, (pinch.cy - n.cy) * 0.3);
        } else this.vp.pan(n.cx - pinch.cx, n.cy - pinch.cy);
        this.zoomAt(n.cx, n.cy, n.d / pinch.d);
        pinch = n; return;
      }
      if (tap) {
        if (Math.abs(p.x - tap.x) + Math.abs(p.y - tap.y) > (e.pointerType === 'mouse' ? 3 : 10)) tap.moved = true;
        if (tap.moved) { if (!(this.is3d && this.r3)) this.vp.pan(p.x - prev.x, p.y - prev.y); else if (rot) this.r3.rotate((p.x - prev.x) * 0.35, (prev.y - p.y) * 0.3); else this.r3.pan(prev.x, prev.y, p.x, p.y); }
      }
    });
    const end = (e: PointerEvent) => {
      const t = tap; pts.delete(e.pointerId);
      if (pts.size < 2) pinch = null;
      if (e.type === 'pointerup' && t && !t.moved && pts.size === 0 && !rot) { tap = null; this.click(t.x, t.y); }
      if (pts.size === 0) tap = null;
    };
    c.addEventListener('pointerup', end); c.addEventListener('pointercancel', end);
    // painéis recolhíveis (mobile)
    const panel = (id: string, btn: string) => { $(btn).onclick = () => { const on = !$(id).classList.contains('open'); document.querySelectorAll('aside').forEach((a) => a.classList.remove('open')); document.querySelectorAll('.pbtn').forEach((x) => x.classList.remove('on')); if (on) { $(id).classList.add('open'); $(btn).classList.add('on'); } }; };
    panel('left', 'pbL'); panel('right', 'pbR');
    window.addEventListener('keydown', (e) => {
      if (e.code === 'Space') { e.preventDefault(); this.setSpeed(this.sim.engine.clock.paused ? (this.sim.engine.clock.speed || 60) : 0); }
      if (e.key === 'Escape') { this.state.draftStops = []; this.state.selectedLink = -1; this.setTool('inspect', ''); $('road').style.display = 'none'; }
    });
  }

  private zoomAt(x: number, y: number, f: number) { if (this.is3d && this.r3) this.r3.zoomAt(x, y, f); else this.vp.zoomAt(x, y, f); }

  /** liga/desliga a vista 3D mantendo o lugar do mapa */
  async set3d(on: boolean) {
    const b = $('btn3d') as HTMLButtonElement;
    if (on && !this.r3) {
      b.textContent = '…'; b.disabled = true;
      try {
        const { Renderer3D } = await import('../render3d/renderer3d.ts');
        if (!this.store.index) await this.store.init();
        this.r3 = new Renderer3D(this.glc, this.vp, this.store, this.lots); this.r3.bind(this.sim.world);
      } catch (e) { console.error(e); this.r3 = null; $('help').textContent = 'Não foi possível abrir o 3D neste navegador (WebGL 2 indisponível ou dados de prédios ausentes).'; b.textContent = '🏙 3D'; b.disabled = false; return; }
      b.disabled = false;
    }
    this.is3d = on; b.textContent = on ? '🗺 2D' : '🏙 3D';
    document.body.classList.toggle('is3d', on);
    if (on && this.vp.k < 0.3) { const v = this.vp, whole = v.k < 0.08; if (whole) { v.cx = CENTRO[0]; v.cy = CENTRO[1]; } v.k = 0.75; } // da vista geral, desce no centro
    this.resize(); this.buildLegend();
  }

  private showBuilding(h: { cell: BuildingCell; b: number }) {
    const { cell: c, b } = h, box = $('road'), nm = this.store.name(c, b), e = c.heightSrc[b];
    const area = ringArea(c, b), lot = this.lots.areaAt(c.cx + (c.box[b * 4] + c.box[b * 4 + 2]) / 2, c.cy + (c.box[b * 4 + 1] + c.box[b * 4 + 3]) / 2);
    box.style.display = 'block'; box.innerHTML = '';
    const t = document.createElement('b'); t.textContent = nm || 'Prédio'; box.append(t); // nome vem do OSM: texto, nunca HTML
    const kv = (k: string, v: string) => { const d = document.createElement('div'); d.className = 'kv'; const a = document.createElement('span'), z = document.createElement('b'); a.textContent = k; z.textContent = v; z.style.textAlign = 'right'; d.append(a, z); box.append(d); };
    kv('Altura', `${e === 0 ? '' : '~'}${c.height[b].toLocaleString('pt-BR')} m`); kv('Origem da altura', HEIGHT_SRC[e]); kv('Uso', USES[c.use[b]]); kv('Área do contorno', fmt(area) + ' m²'); if (lot) kv('Área do lote', fmt(lot) + ' m²'); kv('Contorno', GEOM_SRC[c.geomSrc[b]]);
    if (matchMedia('(max-width: 760px)').matches && !$('left').classList.contains('open')) $('pbL').click();
  }

  private resize() {
    const dpr = Math.min(2, window.devicePixelRatio || 1);
    this.renderer?.resize(window.innerWidth, window.innerHeight, dpr);
    this.r3?.resize(window.innerWidth, window.innerHeight, dpr);
    this.vp.w = window.innerWidth; this.vp.h = window.innerHeight; this.vp.version++;
  }

  setSpeed(s: number) {
    const e = this.sim.engine;
    if (s === 0) { e.clock.paused = true; } else { e.clock.paused = false; e.setSpeed(s); }
    document.querySelectorAll<HTMLButtonElement>('#speeds .btn').forEach((b) => b.classList.toggle('on', parseInt(b.dataset.s!) === (e.clock.paused ? 0 : e.clock.speed)));
  }

  private setTool(t: Tool, help: string) {
    this.tool = t; this.state.draftStops = []; this.state.ghost = null;
    document.querySelectorAll<HTMLButtonElement>('#tools .btn').forEach((b) => b.classList.toggle('on', b.dataset.tool === t));
    $('help').textContent = help;
    if (t === 'bus') this.renderBusControls(); else if (t !== 'inspect') this.state.selectedLink = -1;
    if (t !== 'inspect') $('road').style.display = 'none';
  }

  private worldAt(sx: number, sy: number): [number, number] { return this.is3d && this.r3 ? this.r3.ground(sx, sy) : [this.vp.toWorldX(sx), this.vp.toWorldY(sy)]; }

  private hover(sx: number, sy: number) {
    const [x, y] = this.worldAt(sx, sy);
    const g = this.sim.world.graph;
    this.state.hoverLink = this.tool === 'inspect' || this.tool === 'close' ? g.nearestLink(x, y, 14 / this.vp.k) : -1;
    this.state.ghost = this.tool.startsWith('service') ? { x, y, type: parseInt(this.tool.slice(7)) } : null;
  }

  private click(sx: number, sy: number) {
    const [x, y] = this.worldAt(sx, sy);
    const w = this.sim.world, g = w.graph;
    if (this.tool === 'inspect') {
      if (this.is3d && this.r3) { const h = this.r3.pickBuilding(sx, sy); this.r3.select(h); if (h) { this.state.selectedLink = -1; this.showBuilding(h); return; } }
      const l = g.nearestLink(x, y, 14 / this.vp.k);
      this.state.selectedLink = l; this.renderRoad();
    } else if (this.tool === 'close') {
      const l = g.nearestLink(x, y, 14 / this.vp.k);
      if (l >= 0) { this.iv.toggleRoad(l, 1500); this.state.selectedLink = l; this.vp.version++; }
    } else if (this.tool === 'bus') {
      const n = g.nearestNode(x, y, 400);
      if (n >= 0) { this.state.draftStops.push([g.nodeX[n], g.nodeY[n]]); this.renderBusControls(); }
    } else if (this.tool.startsWith('service')) {
      const type = parseInt(this.tool.slice(7));
      const r = this.iv.addFacility(type, x, y);
      $('help').innerHTML = `<b>${SERVICE_LABEL[type]}</b> construída. Cobertura da cidade: ${(r.before * 100).toFixed(1)}% → <b>${(r.after * 100).toFixed(1)}%</b>. Use a camada “Cobertura” para ver.`;
      this.vp.version++;
    }
  }

  private renderBusControls() {
    const n = this.state.draftStops.length;
    $('help').innerHTML = `Linha de ônibus: ${n} parada(s). Clique no mapa para adicionar. <br/>Intervalo (min): <input id="hw" type="number" value="10" min="3" max="60" style="width:50px"/> <button class="btn" id="mk">Criar linha</button> <button class="btn" id="cl">Limpar</button>`;
    $('mk').onclick = () => {
      if (this.state.draftStops.length < 2) return;
      const id = this.iv.addBusLine(this.state.draftStops, parseInt(($('hw') as HTMLInputElement).value) || 10);
      this.state.draftStops = []; this.renderBusControls();
      $('help').innerHTML += id < 0 ? '<br/><b style="color:#ff5d6c">Não foi possível conectar as paradas.</b>' : '<br/><b style="color:#7dd87d">Linha criada!</b>';
      this.vp.version++;
    };
    $('cl').onclick = () => { this.state.draftStops = []; this.renderBusControls(); };
  }

  private renderRoad() {
    const box = $('road'), l = this.state.selectedLink, g = this.sim.world.graph, t = this.sim.world.traffic;
    if (l < 0) { box.style.display = 'none'; return; }
    box.style.display = 'block';
    const e = g.linkFwd[l], eb = g.linkBwd[l];
    const closed = g.closed[e] === 1;
    const flow = Math.round(t.inflow[e] + (eb >= 0 ? t.inflow[eb] : 0));
    const v = (t.vNow[e] * 3.6).toFixed(0);
    box.innerHTML = `<b>${g.name(l)}</b> <small>${ROAD_CLASSES[g.data.cls[l]]}</small>
      <div class="kv"><span>Extensão</span><b>${g.data.len[l].toFixed(0)} m</b></div>
      <div class="kv"><span>Sentidos</span><b>${eb >= 0 ? 'mão dupla' : 'mão única'}</b></div>
      <div class="kv"><span>Faixas/sentido</span><b>${g.eLanes[e]}</b></div>
      <div class="kv"><span>Vel. livre / agora</span><b>${(g.eVf[e] * 3.6 / 0.85).toFixed(0)} / ${v} km/h</b></div>
      <div class="kv"><span>Fluxo (veic/h)</span><b>${fmt(flow)}</b></div>
      ${[e, eb].filter((x) => x >= 0).map((x) => this.edgeInfo(x, eb >= 0)).join('')}
      <div style="margin-top:6px;display:flex;gap:4px;flex-wrap:wrap">
        <button class="btn" id="rc">${closed ? 'Reabrir' : 'Fechar'} via</button>
        <button class="btn" id="rv-">Vel −10</button><button class="btn" id="rv+">Vel +10</button>
        <button class="btn" id="rl-">Faixa −1</button><button class="btn" id="rl+">Faixa +1</button></div>`;
    const kmh = () => Math.round((g.eVf[e] * 3.6) / 0.85);
    $('rc').onclick = () => { this.iv.toggleRoad(l); this.vp.version++; this.renderRoad(); };
    $('rv-').onclick = () => { this.iv.setSpeed(l, Math.max(10, kmh() - 10)); this.renderRoad(); };
    $('rv+').onclick = () => { this.iv.setSpeed(l, Math.min(110, kmh() + 10)); this.renderRoad(); };
    $('rl-').onclick = () => { this.iv.setLanes(l, g.eLanes[e] - 1); this.renderRoad(); };
    $('rl+').onclick = () => { this.iv.setLanes(l, g.eLanes[e] + 1); this.renderRoad(); };
  }

  /** controle do cruzamento e fila de um sentido da via */
  private edgeInfo(e: number, two: boolean) {
    const g = this.sim.world.graph, T = this.sim.world.traffic, N = T.nodes, a = Math.atan2(g.nodeY[g.eTo[e]] - g.nodeY[g.eFrom[e]], g.nodeX[g.eTo[e]] - g.nodeX[g.eFrom[e]]);
    const dir = two ? ' ' + ['→', '↗', '↑', '↖', '←', '↙', '↓', '↘'][(Math.round(a / (Math.PI / 4)) + 8) % 8] : '';
    const ctl = N.sig[e] >= 0 ? `semáforo, verde ${N.green(e).toFixed(0)} de ${CYCLE_S} s` : N.inner[e] ? 'dentro do cruzamento' : N.yields(e) ? 'dá a preferência' : 'preferencial';
    const m = Math.min(g.eLen[e], (T.queued[e] * JAM_M) / g.eLanes[e]);
    return `<div class="kv"><span>Cruzamento${dir}</span><b>${ctl}</b></div><div class="kv"><span>Fila${dir}</span><b>${T.queued[e] >= 1 ? `${fmt(T.queued[e])} carros (${m.toFixed(0)} m)${T.spill[e] > 0 ? ' · barrada à frente' : ''}` : 'sem fila'}</b></div>`;
  }

  private logIntervention(label: string) {
    const t = this.sim.engine.clock;
    const d = document.createElement('div');
    d.textContent = `dia ${t.day + 1} ${String(Math.floor(t.hour)).padStart(2, '0')}:${String(Math.floor((t.hour % 1) * 60)).padStart(2, '0')} — ${label}`;
    const log = $('log');
    if (this.logLen++ === 0) log.innerHTML = '';
    log.prepend(d);
  }

  private buildLegend() {
    const L = $('legend');
    const bc = ($('bcolor') as HTMLSelectElement).value;
    if (this.is3d && bc !== 'realista') {
      const sw = (c: string, t: string) => `<span><i style="background:${c}"></i>${t}</span>`;
      L.innerHTML = bc === 'uso' ? USES.map((u, i) => sw(['#e8c77a', '#5b8def', '#f08a3c', '#a06bd0', '#38b2ac', '#ef5b6a', '#d6d05a', '#8b93a1'][i], u)).join('')
        : bc === 'origem' ? 'Altura: ' + HEIGHT_SRC.map((u, i) => sw(['#3fbf7f', '#4da3ff', '#f2b544', '#e0566a'][i], u)).join('') : sw('#38649e', 'baixo') + sw('#9fc060', 'médio') + sw('#fb9a40', 'torre');
      return;
    }
    const rampHtml = '<i style="background:linear-gradient(90deg,rgb(30,40,90),rgb(255,230,60),rgb(255,60,30));width:70px"></i>';
    if (this.state.layer === 'trafego') L.innerHTML = ['#3b4252:fluido', '#9ccf5b:leve', '#f2d544:moderado', '#f28a2e:lento', '#e63946:congestionado', '#8b0a1a:parado'].map((s) => `<span><i style="background:${s.split(':')[0]}"></i>${s.split(':')[1]}</span>`).join('') + '<span style="color:#fff">▪ carro</span><span style="color:#5ee7ff">▪ a pé</span><span style="color:#ff4fd8">▪ ônibus</span>';
    else if (this.state.layer === 'populacao') L.innerHTML = `baixa ${rampHtml} alta densidade (hab/ha)`;
    else if (this.state.layer === 'cobertura') L.innerHTML = `coberto ${rampHtml} sem cobertura (≤8–10 min)`;
    else L.innerHTML = `atrativo ${rampHtml} pouco atrativo`;
  }

  /** chamado a cada frame */
  frame() {
    if (this.is3d && this.r3) this.r3.frame(this.state, this.sim.engine.clock.paused ? 0 : this.sim.engine.lead); else this.renderer.frame(this.state, this.sim.engine.clock.paused ? 0 : this.sim.engine.lead);
    const now = performance.now();
    if (now - this.lastPanel > 250) { this.lastPanel = now; this.panels(); }
  }

  private panels() {
    const { world, engine } = this.sim, m = world.metrics, s = m.snapshot(), A = world.agents, cl = engine.clock;
    $('clock').textContent = cl.format();
    document.querySelectorAll<HTMLButtonElement>('#speeds .btn').forEach((b) => b.classList.toggle('on', parseInt(b.dataset.s!) === (cl.paused ? 0 : cl.speed)));
    const kv = (k: string, v: string) => `<div class="kv"><span>${k}</span><b>${v}</b></div>`;
    $('m-city').innerHTML = kv('População (agentes×' + A.scale + ')', fmt(s.population)) + kv('Agentes simulados', fmt(s.agents)) + kv('Viagens hoje', fmt(s.tripsToday)) + kv('Tempo médio (viagem)', s.avgTripMin.toFixed(1) + ' min')
      + kv('Divisão modal (carro/ônibus/a pé)', `${(s.modeShare.car * 100).toFixed(0)}/${(s.modeShare.bus * 100).toFixed(0)}/${(s.modeShare.walk * 100).toFixed(0)}%`);
    const cs = A.countByState();
    $('m-traf').innerHTML = kv('Carros em movimento', fmt(world.traffic.carsMoving * A.scale / 1.3)) + kv('Tempo médio de carro', s.avgCarMin.toFixed(1) + ' min')
      + kv('Vias arteriais lentas', `${m.congestedKm.toFixed(1)} / ${m.arterialKm.toFixed(0)} km`) + kv('Pessoas a pé', fmt((cs[2] + cs[3] + cs[6]) * A.scale)) + kv('Ônibus rodando / esperando', `${s.busesRunning} / ${fmt(s.waitingBus)} pess.`)
      + kv('Filas barradas à frente', fmt(world.traffic.spillbacks)) + kv('Desvios de rota (acum.)', fmt(A.stats.rerouted));
    this.chart(); this.peakStrip();
    const vy = m.vsYesterday(cl.minuteOfDay);
    const d = (a: number, b: number, unit: string, f = 1) => Number.isNaN(a) || Number.isNaN(b) ? '—' : `${a.toFixed(f)}${unit} <small>(ontem ${b.toFixed(f)}${unit}, ${a - b >= 0 ? '+' : ''}${(a - b).toFixed(f)})</small>`;
    $('vsy').innerHTML = `<div class="kv" style="margin-top:4px"><span>Δ últ. 1 h vs ontem</span></div>${kv('Índice de cong.', d(vy.delayNow * 100, vy.delayY * 100, '%'))}${kv('Tempo médio carro', d(vy.tripNow, vy.tripY, ' min'))}`;
    $('top-roads').innerHTML = m.topCongested(7).map((r) => `<li>${r.name} <small>${r.kmh.toFixed(0)} km/h · ${(r.ratio * 100).toFixed(0)}% do livre</small></li>`).join('') || '<small>nenhuma via em congestionamento agora</small>';
    const bar = (label: string, v: number) => `<div class="kv"><span>${label}</span><b>${(v * 100).toFixed(0)}</b></div><div class="bar dem"><i class="${v < 0 ? 'neg' : ''}" style="width:${Math.abs(v) * 100}%"></i></div>`;
    $('m-rci').innerHTML = bar('Residencial', s.demand.R) + bar('Comercial', s.demand.C) + bar('Industrial', s.demand.I) + `<small>Barra vermelha = demanda negativa (excesso). Empregos ${fmt(world.econ.totals.jobs)} · mão de obra ${fmt(world.econ.totals.labor)}</small>`;
    $('m-cov').innerHTML = [0, 1, 2].map((t) => `<div class="kv"><span>${SERVICE_LABEL[t]}</span><b>${(s.coverage[t] * 100).toFixed(1)}%</b></div><div class="bar"><i style="width:${s.coverage[t] * 100}%"></i></div>`).join('');
    $('budget').innerHTML = kv('Caixa', money(s.balance)) + kv('Receita/dia', money(s.revenueDay)) + kv('Despesa/dia', money(s.expenseDay)) + `<small>R$ ${FISCAL.transferPerCapita}/hab. de transferências + IPTU/ISS (parâmetros ilustrativos)</small>`;
    if (this.state.selectedLink >= 0 && this.tool === 'inspect' && cl.minuteOfDay % 2 === 0 && !document.activeElement?.closest('#road')) this.renderRoad();
  }

  /** faixa fixa: sparkline do dia (hoje × ontem), marcador de agora e selo de pico */
  private peakStrip() {
    const cl = this.sim.engine.clock, m = this.sim.world.metrics;
    const top = $('top').offsetHeight + 6; $('peak').style.top = top + 'px';
    const cv = $('spark') as HTMLCanvasElement, c = cv.getContext('2d')!, W = cv.width, H = cv.height;
    c.clearRect(0, 0, W, H);
    const cur = m.delayIndex;
    let max = 0.06;
    for (const a of [m.delaySeries.today, m.delaySeries.yesterday]) for (const v of a) if (v > max) max = v;
    if (cur > max) max = cur;
    const X = (b: number, n: number) => (b / n) * W, Y = (v: number) => H - 4 - (v / max) * (H - 10);
    c.strokeStyle = '#2a3242'; c.fillStyle = '#8892a6'; c.font = '14px sans-serif'; c.lineWidth = 1;
    for (let h = 0; h <= 24; h += 6) { const x = X(h, 24); c.beginPath(); c.moveTo(x, 0); c.lineTo(x, H); c.stroke(); if (h < 24) c.fillText(h + 'h', x + 3, 13); }
    const line = (a: Float32Array, col: string, wd: number, dash: number[]) => {
      c.strokeStyle = col; c.lineWidth = wd; c.setLineDash(dash); c.beginPath(); let st = false;
      for (let b = 0; b < a.length; b++) { if (Number.isNaN(a[b])) continue; const x = X(b + 0.5, a.length), y = Y(a[b]); if (!st) { c.moveTo(x, y); st = true; } else c.lineTo(x, y); }
      c.stroke(); c.setLineDash([]);
    };
    line(m.delaySeries.yesterday, '#60708f', 2, [5, 4]);
    // área do dia atual
    const t = m.delaySeries.today; c.fillStyle = 'rgba(0,229,255,.18)'; c.beginPath(); c.moveTo(0, H);
    let last = 0; for (let b = 0; b < t.length; b++) { if (Number.isNaN(t[b])) continue; c.lineTo(X(b + 0.5, t.length), Y(t[b])); last = X(b + 0.5, t.length); }
    c.lineTo(last, H); c.closePath(); c.fill();
    line(t, '#00e5ff', 3, []);
    const xn = (cl.secOfDay / 86400) * W, yn = Y(cur);
    c.strokeStyle = '#fff'; c.lineWidth = 1.5; c.beginPath(); c.moveTo(xn, 0); c.lineTo(xn, H); c.stroke();
    c.fillStyle = cur / max > 0.7 ? '#ff5d6c' : '#fff'; c.beginPath(); c.arc(xn, yn, 5, 0, 6.3); c.fill();
    const ratio = cur / max, el = $('badge');
    const lvl = ratio > 0.7 && cur > 0.05 ? 'peak' : ratio > 0.4 && cur > 0.03 ? 'busy' : 'free';
    el.className = lvl;
    el.innerHTML = (lvl === 'peak' ? 'PICO' : lvl === 'busy' ? 'MOVIMENTO' : 'FLUXO LIVRE') + `<small>cong. ${(cur * 100).toFixed(0)}% · ${fmt(this.sim.world.traffic.carsMoving * this.sim.world.agents.scale / 1.3)} carros</small>`;
  }

  private chart() {
    const cv = $('chart') as HTMLCanvasElement, c = cv.getContext('2d')!, m = this.sim.world.metrics, W = cv.width, H = cv.height;
    c.clearRect(0, 0, W, H);
    const arr = [m.delaySeries.today, m.delaySeries.yesterday];
    let max = 0.04;
    for (const a of arr) for (const v of a) if (v > max) max = v;
    c.strokeStyle = '#2a3242'; c.fillStyle = '#8892a6'; c.font = '16px sans-serif'; c.lineWidth = 1;
    for (let h = 0; h <= 24; h += 6) { const x = (h / 24) * W; c.beginPath(); c.moveTo(x, 0); c.lineTo(x, H - 16); c.stroke(); c.fillText(h + 'h', x + 2, H - 2); }
    arr.forEach((a, k) => {
      c.strokeStyle = k === 0 ? '#00e5ff' : '#60708f'; c.lineWidth = k === 0 ? 3 : 2; c.setLineDash(k === 0 ? [] : [6, 5]); c.beginPath();
      let started = false;
      for (let b = 0; b < a.length; b++) { if (Number.isNaN(a[b])) continue; const x = ((b + 0.5) / a.length) * W, y = H - 18 - (a[b] / max) * (H - 28); if (!started) { c.moveTo(x, y); started = true; } else c.lineTo(x, y); }
      c.stroke();
    });
    c.setLineDash([]);
    const cl = this.sim.engine.clock;
    for (const iv of m.interventions) { const day = Math.floor(iv.simTime / 86400); if (day !== cl.day) continue; const x = ((iv.simTime % 86400) / 86400) * W; c.strokeStyle = '#ff5d6c'; c.lineWidth = 2; c.beginPath(); c.moveTo(x, 0); c.lineTo(x, H - 16); c.stroke(); }
    const xn = (cl.secOfDay / 86400) * W; c.strokeStyle = '#fff'; c.lineWidth = 1; c.beginPath(); c.moveTo(xn, 0); c.lineTo(xn, H - 16); c.stroke();
  }
}
