import type { Simulation } from '../sim/create.ts';
import { Interventions, type Result } from '../sim/interventions.ts';
import { Replay } from './replay.ts';
import { ZONES } from '../geo/types.ts';
import { COVER, sidesOf, ZONE_COLOR, type LayerId, type RenderState, type Side } from './state.ts';
import { bairroAt, shortName, StreetLabels } from './labels.ts';
import { effect, mean, outlook, probe, spread, type Probe } from '../trafego/previsao.ts';
import { CYCLE_S, LOST } from '../trafego/intersections.ts';
import { describe, note, setupOf, type Entry } from '../mandato/diary.ts';
import { emptyFlow, type Flow } from '../mandato/traffic-log.ts';
import { FACILITY_CAP } from '../servicos/services-system.ts';
import { digest, tidy, type News } from './news.ts';
import { type CallText, callText, figures, secs } from './call-text.ts';
import { Sound } from './som.ts';
import { upstream } from '../trafego/previa.ts';
import { Tutorial, tutorialSeen } from './tutorial.ts';
import { Viewport } from './viewport.ts';
import { SPEEDS } from '../core/clock.ts';
import { SERVICE_LABEL } from '../servicos/services-system.ts';
import { HEIGHT_SRC, USES, type BuildingCell, type BuildingStore } from '../predios/store.ts';
import type { Offer, SiteSearch } from '../render3d/sites.ts';
import type { Renderer3D } from '../render3d/renderer3d.ts';
import type { ColorMode } from '../render3d/buildings-mesh.ts';
import { FISCAL } from '../economia/params.ts';
import { RULES, type Call, type Outcome } from '../mandato/mandate-system.ts';
import { SCENARIOS, type Tool as Unlock } from '../mandato/scenarios.ts';
import { resultCard } from './result-card.ts';
import { compareTable, waiting, panelBody, tabsOf, type Panel, type PanelView } from './ui-panels.ts';
import { $, PAUSE, big, btn, esc, icon, line, money, num, patch, pct, sec, type Icon } from './ui-kit.ts';

type Tool = 'inspect' | 'close' | 'signal' | 'bus' | 'service0' | 'service1' | 'service2';
interface Note { title: string; text: string; cls?: string; secs?: number; /** fica até o jogador tocar */ stay?: boolean; undo?: boolean; act?: [string, string]; /** resumo das novidades: só existe um por vez */ news?: boolean }

const UNDO_S = 10;
/** hora por extenso: 7h15 */
const hh = (t: number) => `${Math.floor(t / 3600)}h${t % 3600 ? String(Math.floor((t % 3600) / 60)).padStart(2, '0') : ''}`;
/** da menor à maior fila ou lentidão do dia: as cores do trânsito no mapa */
const HOT = ['#9ccf5b', '#f2d544', '#f28a2e', '#e63946', '#b3122a'];
const WD = ['seg', 'ter', 'qua', 'qui', 'sex', 'sáb', 'dom'], WDL = ['segunda', 'terça', 'quarta', 'quinta', 'sexta', 'sábado', 'domingo'];
/** ferramenta → o que precisa ter sido apresentado */
const NEEDS: Partial<Record<Tool, Unlock>> = { close: 'close', signal: 'signal', bus: 'bus', service0: 'service0', service1: 'service1', service2: 'service2' };
const lots = (t: number) => `Toque no mapa para ver terrenos à venda por perto. A obra custa ${money(FISCAL.facilityBuild[t])}, mais o terreno.`;
const TOOLS: [Tool, string, string][] = [
  ['inspect', 'Ver de perto', 'Toque numa rua ou num prédio para ver os dados.'],
  ['close', 'Fechar via', `Toque numa via para fechar a rua num raio de 1,5 km, ou reabrir. Custa ${money(FISCAL.closedPerDay)} por dia.`],
  ['signal', 'Cruzamento', 'Toque numa esquina para ver quem espera, ou numa rua para mudar as faixas.'],
  ['bus', 'Linha de ônibus', ''],
  ['service0', 'Escola', lots(0)],
  ['service1', 'Saúde', lots(1)],
  ['service2', 'Segurança', lots(2)],
];
const LAYERS: [LayerId, string][] = [['trafego', 'Tráfego'], ['populacao', 'População'], ['cobertura', 'Cobertura'], ['atratividade', 'Atratividade'], ['bairros', 'Bairros']];
export const END: Record<Outcome, [string, string]> = {
  destaque: ['Reeleição em destaque', 'A cidade viu os pedidos resolvidos e votou em peso.'], reeleito: ['Reeleição', 'Deu trabalho, mas a cidade aprovou o seu mandato.'], derrota: ['Não deu', 'A meta não foi alcançada. A cidade escolheu outro caminho.'],
  cassado: ['Mandato interrompido', `A aprovação caiu abaixo de ${RULES.lose}%.`], falencia: ['Contas no vermelho', `O caixa ficou negativo por ${RULES.redDays} dias seguidos.`],
};

/** Interface "Encosta da Catedral": HUD, ferramentas, um painel por vez e avisos. Não contém regra de simulação. */
export class UI implements PanelView {
  readonly vp = new Viewport();
  readonly state: RenderState = { layer: 'trafego', coverageType: 0, sides: null, zone: null, line: -1, hoverNodes: [], selectedNodes: [], hoverLink: -1, selectedLink: -1, stretch: [], draftStops: [], ghost: null, plots: [], rush: -1, showAgents: true, showLots: true, showZones: true };
  private tool: Tool = 'inspect'; panel: Panel | null = null; bcolor: ColorMode = 'realista';
  iv!: Interventions; sim!: Simulation;
  private lastPanel = 0; log: string[] = []; private headway = 10; lineId = -1; private hint = '';
  building: { cell: BuildingCell; b: number } | null = null;
  /** mapa 3D: o Three.js carrega depois da interface; sem WebGL, fica null */
  r3: Renderer3D | null = null; private labels: StreetLabels;
  more = false; allMoves = false; tip = 0; callId = -1; bairro = -1; private sides: Side[] = [];
  private tut = new Tutorial(this); readonly sound = new Sound();
  /** terrenos à venda na tela e o escolhido */
  offers: Offer[] = []; pick = -1; offerType = 0; private search: SiteSearch | null = null;
  onSave: () => void = () => {}; onLoad: (f: File) => void = () => {}; onStart: (id: string) => void = () => {};
  private reduce = matchMedia('(prefers-reduced-motion: reduce)');

  constructor(private glc: HTMLCanvasElement, names: HTMLCanvasElement, readonly store: BuildingStore, readonly lots: BuildingStore) { this.labels = new StreetLabels(names); }
  get mobile() { return matchMedia('(max-width: 900px)').matches; }
  private get mandate() { return this.sim.world.mandate; }
  /** a partida tem (ou teve) mandato */
  private get played() { return this.mandate.rules.days > 0; }

  bind(sim: Simulation) {
    this.sim = sim; this.iv = new Interventions(sim.engine); this.iv.blocked = sim.world.mandate.rules.blocked ?? {};
    const { world } = sim, { bus } = sim.engine;
    this.leave(true); this.r3?.bind(world); this.labels.bind(world); this.unfocus();
    const ext = world.city.meta.extent;
    this.resize(); this.vp.fit(ext.minX, ext.minY, ext.maxX, ext.maxY);
    this.log = []; this.clearSel(); this.close(); this.notes.length = 0; this.news.length = 0; this.dismiss(); this.lvl = '';
    const mine = <T>(f: (e: T) => void) => (e: T) => { if (this.sim === sim) f(e); }; // partida trocada não fala mais
    bus.on('intervention', mine((e) => { this.log.unshift(`${this.when(e.simTime)}: ${e.label}`); })); bus.on('intervention:undone', mine((e) => { this.log.unshift(`Desfez: ${e.label}`); }));
    bus.on('mandate:call', mine((e) => this.onCall(e.id, e.status))); bus.on('mandate:week', mine(() => this.onWeek())); bus.on('mandate:end', mine(() => this.onEnd())); bus.on('facility:ready', mine((e) => this.onReady(e.id, e.type)));
    bus.on('work:result', mine((e) => this.onWork(e.index)));
    this.setTool('inspect'); this.buildLayers(); this.panels();
  }

  init() {
    window.addEventListener('resize', () => this.resize());
    $('vel').innerHTML = SPEEDS.map((s) => `<button class="peca n" data-act="vel:${s}" aria-label="${s ? `Velocidade ${s} vezes` : 'Pausar'}">${s ? s + '×' : PAUSE}</button>`).join('');
    $('vista').innerHTML = ([['rotL', 'Girar à esquerda'], ['rotR', 'Girar à direita'], ['tiltD', 'Ver de cima, ou voltar'], ['city', 'Ver a cidade toda']] as [Icon, string][]).map(([k, t]) => `<button class="peca${k.startsWith('rot') ? ' g3' : ''}" data-act="gira:${k}" title="${t}" aria-label="${t}">${icon(k)}</button>`).join('');
    this.buildLayers(); $('zonas').innerHTML = `<b>Zoneamento da prefeitura</b>${ZONES.map((z, i) => `<span><i style="background:${ZONE_COLOR[i]}"></i>${z}</span>`).join('')}`; this.scrub();
    document.addEventListener('click', (e) => { if (this.tut.on && !this.tut.allows(e)) { e.stopPropagation(); e.preventDefault(); this.tut.act('fora'); } }, true);
    document.addEventListener('click', (e) => { const z = (e.target as Element).closest?.<HTMLElement>('[data-tut]'); if (z) return this.tut.act(z.dataset.tut!); const b = (e.target as Element).closest?.<HTMLElement>('[data-act]'); if (b && !(b as HTMLButtonElement).disabled && b.tagName !== 'INPUT' && b.tagName !== 'SELECT') this.act(b.dataset.act!); });
    document.addEventListener('change', (e) => { const t = e.target as HTMLInputElement; if (t.dataset?.act) this.act(t.dataset.act, t.type === 'checkbox' ? String(t.checked) : t.value); });
    $<HTMLInputElement>('file').onchange = (e) => { const i = e.target as HTMLInputElement, f = i.files?.[0]; if (f) this.onLoad(f); i.value = ''; };
    this.pointers();
    window.addEventListener('keydown', (e) => {
      const el = e.target as Element; if (this.tut.on) { if (e.key === 'Escape') this.tut.end(true); return; } if (el.matches?.('input,select') || e.ctrlKey || e.metaKey || e.altKey || $('tela').classList.contains('on')) return;
      if (e.code === 'Space' && !el.closest?.('button,a')) { e.preventDefault(); if (this.rp) this.act('vel:' + (this.rp.paused ? this.rp.speed : 0)); else this.setSpeed(this.sim.engine.clock.paused ? this.sim.engine.clock.speed || 60 : 0); }
      if (e.key === 'Escape') { if (this.panel) this.close(); else this.setTool('inspect'); }
      const n = +e.key, T = this.tools(); if (n >= 1 && n <= T.length) this.act(`ferr:${T[n - 1][0]}`);
    });
  }

  /** todos os botões da interface passam por aqui: "ação:argumento" */
  act(a: string, val = ''): unknown {
    const [k, x] = a.split(':'), s = this.state, g = this.sim.world.graph, B = document.body.classList;
    switch (k) {
      case 'vel': { const p = this.rp; if (!p) return this.setSpeed(+x); p.paused = !+x; if (+x) p.speed = +x; this.speeds(); return this.replayBar(); }
      // replay
      case 'replay': return this.rp && !(this.tut.on && this.rp.auto) ? this.leaveReplay(true) : this.enterReplay();
      case 'rtoca': return this.act('vel:' + (this.rp?.paused ? this.rp.speed : 0));
      case 'rvel': { const L = SPEEDS.filter((v) => v && v <= 300); return this.act('vel:' + L[(L.indexOf((this.rp?.speed ?? 0) as (typeof L)[number]) + 1) % L.length]); }
      case 'rquando': { const [i, n] = val.split('|'); this.rp?.open(+i, +n); return this.replayBar(true); }
      case 'rde': { const p = this.rp; if (p) p.span(+val, Math.max(p.to, +val + 1800)); return this.replayBar(true); }
      case 'rate': { const p = this.rp; if (p) p.span(Math.min(p.from, +val - 1800), +val); return this.replayBar(true); }
      case 'ferr': this.close(); this.unfocus(); B.remove('leque'); return this.setTool(x as Tool);
      case 'camada': s.layer = x as LayerId; if (x !== 'bairros') { this.bairro = -1; if (this.panel === 'bairro') this.close(); } this.vp.version++; this.ribbon(); return this.buildLayers();
      case 'cob': s.coverageType = +x; s.layer = 'cobertura'; this.vp.version++; this.buildLayers(); if (this.mobile) this.close(); return;
      case 'gira':
        if (x === 'city') return this.wholeCity(); if (x !== 'tiltD') return this.r3?.rotate(x === 'rotL' ? -30 : 30, 0);
        if (this.r3) this.goTo(this.vp.cx, this.vp.cy, this.vp.k, this.r3.tilt > 20 ? 8 : 58, true); return;
      case 'hist': $('hist')?.scrollIntoView({ block: 'start', behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth' }); return;
      case 'todas': this.allMoves = !this.allMoves; return this.panels();
      case 'mais': this.more = !this.more; return this.panels();
      case 'dica': this.tip++; return this.panels();
      case 'libera': this.mandate.s.free = true; this.note({ title: 'Tudo liberado', text: 'Todas as ferramentas já estão na lista.', cls: 'ok' }, true); return this.panels();
      case 'pular': { const c = x ? this.mandate.open.find((c) => c.id === +x) : null, n = c ? this.skipTo(c) : this.nextStop; if (n) this.skip(n[0]); return; }
      case 'parar': this.setSpeed(0); return this.panels();
      case 'eleicao': return this.mandate.vote();
      case 'tutorial': return this.tut.start(true);
      case 'terreno': return this.choose(+x);
      case 'comprar': return this.buy();
      case 'visitar': this.dismiss(); return this.visit(() => this.r3!.unitSpot(x, this.mobile ? 8.5 : 13));
      case 'som': return this.sound.set(val === 'true');
      case 'ver': { const l = +x; this.unfocus(); this.setTool('inspect'); s.selectedLink = l; this.openPanel('via'); return this.goTo(g.nodeX[g.data.a[l]], g.nodeY[g.data.a[l]], this.mobile ? 0.8 : 1.2); }
      case 'segunda': return this.skip((this.sim.engine.clock.day - this.sim.engine.clock.weekday + 7) * 86400 + 60);
      case 'volta': return this.revert();
      case 'aba': return this.panel === x && !$('painel').contains(document.activeElement) ? this.close() : this.openPanel(x as Panel);
      case 'fechar': return this.close();
      case 'leque': case 'camadas': { const on = B.contains(k); this.close(); B.remove('leque', 'camadas'); if (!on) B.add(k); return this.buildDock(); }
      case 'comecar': this.close(); return this.setSpeed(this.speedBack);
      case 'chamado': { const c = this.mandate.s.calls.find((c) => c.id === +x); if (c) this.goCall(c); return; }
      // cruzamento
      case 'alarga': return this.change(s.selectedNodes, [+x], () => this.iv.setLanes(+x, g.eLanes[g.linkFwd[+x]] + 1));
      case 'trecho': return this.street(+x);
      case 'via': this.unfocus(); this.setTool('inspect'); s.selectedLink = +x; return this.openPanel('via');
      case 'verde': { const N = this.sim.world.traffic.nodes, n = s.selectedNodes[0], G = N.mainGreen(N.at[n]); return this.change(s.selectedNodes, [], () => this.iv.setGreen(n, x === 'auto' ? null : G + +x)); }
      case 'sinal': return this.change(s.selectedNodes, [], () => this.iv.setSignal(s.selectedNodes, x === '1'));
      // via
      case 'limite': return this.tell(this.iv.setSpeed(s.selectedLink, Math.max(10, this.kmh(s.selectedLink) + +x)));
      case 'faixa': { const l = s.selectedLink; const L = this.stretch(l); return this.change(this.junction(l), L, () => this.iv.setLanes(L, g.eLanes[g.linkFwd[l]] + +x)); }
      case 'so-onibus': this.tell(this.iv.setBusLane(s.selectedLink, x === '1'), x === '1' ? 'Faixa de ônibus pintada' : 'Faixa devolvida aos carros'); this.vp.version++; return;
      case 'fecha': this.tell(this.iv.toggleRoad(s.selectedLink)); this.vp.version++; return;
      // ônibus
      case 'hw': this.headway = Math.max(3, Math.min(60, this.headway + +x)); return this.ribbon();
      case 'limpa': s.draftStops = []; return this.ribbon();
      case 'cria': { const r = this.iv.addBusLine(s.draftStops, this.headway); if (r.ok) { s.draftStops = []; this.vp.version++; } this.tell(r, 'Linha criada', 'Ida e volta. Os passageiros já podem escolher a linha.'); return this.ribbon(); }
      case 'linha': this.lineId = +x; return this.openPanel('linha');
      case 'hw-linha': { const id = this.panel === 'pedido' ? this.call!.line! : this.lineId; return this.tell(this.iv.setHeadway(id, this.sim.world.transit.lines[id].headwayPeak + +x), 'Intervalo mudado', 'O custo diário muda a partir de hoje.'); }
      case 'liga-linha': return this.tell(this.iv.setLineActive(this.lineId, x === '1'), x === '1' ? 'Linha religada' : 'Linha retirada', 'O custo diário muda a partir de hoje.');
      // avisos
      case 'desfaz': if (this.iv.undo()) { this.vp.version++; if (s.selectedNodes.length) s.selectedNodes = this.sim.world.traffic.nodes.nodesAt(s.selectedNodes[0]); } this.dismiss(); return this.panels();
      case 'xis': return this.dismiss();
      // menu e telas
      case 'agentes': s.showAgents = val === 'true'; return;
      case 'lotes': s.showLots = val === 'true'; this.vp.version++; return;
      case 'zonas': s.showZones = val === 'true'; this.vp.version++; return;
      case 'cor': this.bcolor = val as ColorMode; this.r3?.setColorMode(this.bcolor); return this.buildLayers();
      case 'salvar': return this.onSave();
      case 'carregar': return $('file').click();
      case 'nova': return this.showStart(true);
      case 'partida': this.hideStart(); return this.onStart(x);
      case 'voltar': return this.hideStart();
      case 'cartao': return resultCard(this.sim);
    }
  }

  // ---------------- câmera e ponteiro ----------------
  /** ponteiro unificado (mouse + toque): 1 dedo/botão = arrastar ou tocar; 2 dedos = pinça (zoom + mover) */
  private pointers() {
    const c = $('stage'), pts = new Map<number, { x: number; y: number }>();
    let tap: { x: number; y: number; moved: boolean } | null = null, pinch: { a: number; d: number; cx: number; cy: number } | null = null, rot = false;
    const rel = (e: PointerEvent) => { const r = c.getBoundingClientRect(); return { x: e.clientX - r.left, y: e.clientY - r.top }; };
    const pinchState = () => { const [a, b] = [...pts.values()]; return { a: Math.atan2(b.y - a.y, b.x - a.x), d: Math.hypot(a.x - b.x, a.y - b.y) || 1, cx: (a.x + b.x) / 2, cy: (a.y + b.y) / 2 }; };
    c.addEventListener('wheel', (e) => { e.preventDefault(); this.glide = null; const r = c.getBoundingClientRect(); this.zoomAt(e.clientX - r.left, e.clientY - r.top, e.deltaY < 0 ? 1.2 : 1 / 1.2); }, { passive: false });
    c.addEventListener('contextmenu', (e) => e.preventDefault());
    // iPhone: sem isto, afastar com dois dedos abre a visão de abas do Safari (ele ignora touch-action e user-scalable)
    const no = (e: Event) => { if (e.cancelable) e.preventDefault(); }, hold = { passive: false } as const;
    for (const g of ['gesturestart', 'gesturechange', 'gestureend']) document.addEventListener(g, no, hold);
    for (const t of ['touchstart', 'touchmove'] as const) { c.addEventListener(t, no, hold); document.addEventListener(t, (e) => { if (e.touches.length > 1) no(e); }, hold); }
    // o gesto pode começar numa etiqueta do mapa: parado, é toque nela; se mexer ou vier outro dedo, é do mapa
    const pins = $('pins'); let dragged = 0; const grab = () => { for (const id of pts.keys()) try { c.setPointerCapture(id); } catch { /* dedo já saiu */ } dragged = performance.now(); };
    pins.addEventListener('click', (e) => { if (performance.now() - dragged < 400) { e.stopPropagation(); e.preventDefault(); } }, true);
    let onPin = false; const both = <K extends 'pointerdown' | 'pointermove' | 'pointerup' | 'pointercancel'>(k: K, f: (e: PointerEvent) => void) => { c.addEventListener(k, f); pins.addEventListener(k, f); };
    both('pointerdown', (e) => {
      if (e.isPrimary) { pts.clear(); pinch = null; } const pin = e.currentTarget === pins; onPin = pin || (onPin && pts.size > 0); if (!pin) c.setPointerCapture(e.pointerId); pts.set(e.pointerId, rel(e)); if (pts.size > 1) grab(); rot = e.button === 2 || e.ctrlKey || e.shiftKey; this.glide = null; if (!this.tut.on) this.leave(true);
      if (pts.size === 1) tap = { ...rel(e), moved: false }; else { tap = null; pinch = pinchState(); }
    });
    both('pointermove', (e) => {
      const p = rel(e);
      if (!pts.has(e.pointerId)) { if (e.pointerType === 'mouse') this.mouse = [p.x, p.y]; return; }
      const prev = pts.get(e.pointerId)!; pts.set(e.pointerId, p);
      if (pts.size >= 2 && pinch) {
        const n = pinchState();
        if (this.r3) { // girar os dedos = rotação; arrastar os dois na vertical = inclinação
          let da = ((n.a - pinch.a) * 180) / Math.PI; if (da > 180) da -= 360; if (da < -180) da += 360;
          this.r3.rotate(-da, (pinch.cy - n.cy) * 0.3);
        }
        this.zoomAt(n.cx, n.cy, n.d / pinch.d); pinch = n; return;
      }
      if (tap) {
        if (Math.abs(p.x - tap.x) + Math.abs(p.y - tap.y) > (e.pointerType === 'mouse' ? 3 : 10)) { if (!tap.moved && onPin) grab(); tap.moved = true; }
        if (tap.moved) { if (rot) this.r3?.rotate((p.x - prev.x) * 0.35, (prev.y - p.y) * 0.3); else this.r3?.pan(prev.x, prev.y, p.x, p.y); }
      }
    });
    const end = (e: PointerEvent) => {
      const t = tap; pts.delete(e.pointerId); if (pts.size < 2) pinch = null;
      if (e.type === 'pointerup' && t && !t.moved && pts.size === 0 && !rot) { tap = null; if (onPin) { /* o clique da etiqueta cuida disso */ } else if (this.tut.on) this.tut.act('fora'); else this.click(t.x, t.y); }
      if (onPin && t?.moved) dragged = performance.now();
      if (pts.size === 0) tap = null;
    };
    both('pointerup', end); both('pointercancel', end); c.addEventListener('pointerleave', () => { this.mouse = null; this.state.hoverLink = -1; this.state.hoverNodes = []; if (this.pick < 0) this.state.ghost = null; });
  }
  /** cursor parado ou andando sobre o mapa: conferido uma vez por quadro, e não a cada evento do mouse */
  private mouse: [number, number] | null = null; private hovered = '';
  private zoomAt(x: number, y: number, f: number) { this.r3?.zoomAt(x, y, f); }
  private worldAt(sx: number, sy: number): [number, number] { return this.r3 ? this.r3.ground(sx, sy) : [this.vp.toWorldX(sx), this.vp.toWorldY(sy)]; }
  screenAt(x: number, y: number): [number, number] | null { return this.r3 ? this.r3.screen(x, y) : [this.vp.toScreenX(x), this.vp.toScreenY(y)]; }

  private glide: { x0: number; y0: number; k0: number; x1: number; y1: number; k1: number; p0: number; p1: number; t: number; b0?: number; b1?: number; ms?: number } | null = null;
  /** centro da parte do mapa que a interface não cobre (offset*: a posição final do painel, sem a animação de entrada) */
  private clearSpot(): [number, number] {
    const el = $('painel'), B = document.body.classList, on = !!this.panel && (!B.contains('tut') || B.contains('tut-painel')), p = { top: el.offsetTop, left: el.offsetLeft }, top = this.mobile && this.panel === 'cruz' && !this.tut.on ? $('hrel').getBoundingClientRect().bottom + 82 : $(this.rp ? 'replay' : 'vel').getBoundingClientRect().bottom, w = window.innerWidth;
    const side = !this.mobile || el.offsetWidth < w * 0.7;
    return !side || !on && this.mobile ? [w / 2, (top + (on ? p.top : window.innerHeight * 0.8)) / 2 + 20] : [on ? ((this.mobile ? 0 : 250) + p.left) / 2 : w / 2, window.innerHeight / 2];
  }
  /** leva a câmera até (x, y), deixando o lugar na parte visível do mapa */
  goTo(x: number, y: number, k = this.vp.k, pitch = this.r3?.pitch ?? 58, still = false) {
    this.leave(true);
    const v = this.vp, r = this.r3, p0 = r?.tilt ?? pitch, a = { x: v.cx, y: v.cy, k: v.k }, [tx, ty] = still ? [v.w / 2, v.h / 2] : this.clearSpot(); v.cx = x; v.cy = y; v.k = k; if (r) r.pitch = pitch;
    const [gx, gy] = this.worldAt(tx, ty), to = { x: 2 * x - gx, y: 2 * y - gy, k: v.k };
    if (this.reduce.matches) { v.cx = to.x; v.cy = to.y; } else { this.glide = { x0: a.x, y0: a.y, k0: a.k, x1: to.x, y1: to.y, k1: to.k, p0, p1: pitch, t: performance.now() }; if (r) r.pitch = p0; v.cx = a.x; v.cy = a.y; v.k = a.k; }
    v.version++;
  }
  private stepGlide() {
    const g = this.glide; if (!g) return; const u = Math.min(1, (performance.now() - g.t) / (g.ms ?? 420)), e = 1 - (1 - u) ** 3, v = this.vp;
    v.cx = g.x0 + (g.x1 - g.x0) * e; v.cy = g.y0 + (g.y1 - g.y0) * e; v.k = g.k0 * (g.k1 / g.k0) ** e; if (this.r3) { this.r3.pitch = g.p0 + (g.p1 - g.p0) * e; if (g.b1 !== undefined) this.r3.bearing = (g.b0! + (((g.b1 - g.b0! + 540) % 360) - 180) * e + 360) % 360; } v.version++; if (u === 1) this.glide = null;
  }
  /** obra recém-feita vista de perto: a câmera vai até ela e volta sozinha (no tutorial, quando o jogador continuar) */
  private work: { spot: () => { x: number; y: number; k: number; pitch: number; bearing: number } | null; t: number; back: { x: number; y: number; k: number; pitch: number; bearing: number } | null } | null = null;
  private visit(spot: () => { x: number; y: number; k: number; pitch: number; bearing: number } | null) { if (this.r3) this.work = { spot, t: performance.now(), back: this.work?.back ?? null }; }
  private flyTo(to: { x: number; y: number; k: number; pitch: number; bearing: number }, aim: boolean) {
    const v = this.vp, r = this.r3!, a = { x: v.cx, y: v.cy, k: v.k, p: r.tilt, b: r.bearing }; let { x, y } = to;
    if (aim) { r.bearing = to.bearing; v.cx = x; v.cy = y; v.k = to.k; r.pitch = to.pitch; const [gx, gy] = this.worldAt(...this.clearSpot()); x = 2 * x - gx; y = 2 * y - gy; }
    if (this.reduce.matches) { v.cx = x; v.cy = y; v.k = to.k; r.pitch = to.pitch; r.bearing = to.bearing; } else { v.cx = a.x; v.cy = a.y; v.k = a.k; r.pitch = a.p; r.bearing = a.b; this.glide = { x0: a.x, y0: a.y, k0: a.k, x1: x, y1: y, k1: to.k, p0: a.p, p1: to.pitch, b0: a.b, b1: to.bearing, ms: 900, t: performance.now() }; }
    v.version++;
  }
  private stepVisit() {
    const o = this.work, r = this.r3, v = this.vp; if (!o || !r) return; const t = performance.now() - o.t;
    if (!r.plain) { const to = o.spot(); if (!to) { if (t > 5000) this.work = null; return; } const g = this.glide; o.back ??= g ? { x: g.x1, y: g.y1, k: g.k1, pitch: g.p1, bearing: r.bearing } : { x: v.cx, y: v.cy, k: v.k, pitch: r.pitch, bearing: r.bearing }; o.t = performance.now(); r.plain = true; document.body.classList.add('obra'); this.flyTo(to, true); }
    else if (t > 4600 && !this.tut.on) this.leave();
  }
  /** fim da visita; `stay`: o jogador pegou o mapa, a câmera fica onde está */
  leave(stay = false) { const o = this.work; this.work = null; if (!this.r3?.plain) return; this.r3.plain = false; document.body.classList.remove('obra'); this.vp.version++; if (!stay && o?.back) this.flyTo(o.back, false); }
  /** se a interface cobriu o lugar escolhido, desloca o mapa */
  private keepVisible(x: number, y: number) {
    const p = this.screenAt(x, y); if (!p) return; const e = $('painel'), r = { left: e.offsetLeft, right: e.offsetLeft + e.offsetWidth, top: e.offsetTop };
    if (p[0] > r.left - 40 && p[0] < r.right + 40 && p[1] > r.top - 50) this.goTo(x, y);
  }

  /** abre o mapa 3D; devolve false se o navegador não consegue */
  async open3d(): Promise<boolean> {
    try {
      const { Renderer3D } = await import('../render3d/renderer3d.ts'); await this.store.init().catch((e) => console.warn('prédios indisponíveis', e));
      this.r3 = new Renderer3D(this.glc, this.vp, this.store, this.lots); this.r3.bind(this.sim.world); this.resize(); return true;
    } catch (e) { console.error(e); this.r3 = null; return false; }
  }
  private wholeCity() { const e = this.sim.world.city.meta.extent, v = this.vp; this.goTo((e.minX + e.maxX) / 2, (e.minY + e.maxY) / 2, Math.min(v.w / (e.maxX - e.minX), v.h / (e.maxY - e.minY)) * 0.95); }
  /** retângulos da interface: ali não vai nome de rua */
  private covered() { return [...['hora', 'pico', 'replay', 'zonas', 'dir', 'ferr', 'fita', 'cam', 'vista', 'painel', 'attr', 'doca', 'aviso'].map((id) => $(id)), ...$('pins').children].map((e) => e.getBoundingClientRect()).filter((r) => r.width > 0).map((r) => [r.left, r.top, r.right, r.bottom]); }

  // ---------------- deixar o tempo passar ----------------
  /** hora (s) em que a passagem de tempo para; 0 = tempo normal */
  until = 0; private from = 0;
  /** a próxima medida entre os chamados com obra feita */
  get nextStop(): [number, string] | null { const M = this.mandate; return M.on ? M.open.filter((c) => M.acted(c)).map((c) => this.skipTo(c)).sort((a, b) => a[0] - b[0])[0] ?? null : null; }
  skipTo(c: Call): [number, string] {
    const k = this.sim.engine.clock, work = (n: number) => { while (n % 7 > 4) n++; return n; };
    const o = this.mandate.work(c); if (o) return [o.ready + 60, 'Passar até a obra abrir'];
    if (c.kind === 'escola') return [(k.day + 1) * 86400 + 120, 'Passar até a meia-noite'];
    if (c.kind === 'onibus') { const n = work(k.hour < 6 ? k.day : k.day + 1); return [(n + 1) * 86400 + 120, `Passar até o fim de ${WDL[n % 7]}`]; }
    const n = work(k.hour < 9 ? k.day : k.day + 1); return [n * 86400 + 9 * 3600 + 120, n === k.day ? 'Ver a manhã' : `Passar até ${WDL[n % 7]}, 9h`];
  }
  private skip(t: number) { this.dismiss(); this.setSpeed(300); this.until = t; this.from = this.sim.engine.clock.t; this.advance(); }
  /** enquanto o tempo passa sozinho: hora de chegada, progresso e um botão para parar */
  private advance() {
    const on = this.until > 0; document.body.classList.toggle('passando', on); if (!on) return; const k = this.sim.engine.clock; if (k.t >= this.until) { this.setSpeed(0); return this.panels(); }
    const h = Math.floor((this.until % 86400) / 3600), d = Math.floor(this.until / 86400), p = (k.t - this.from) / (this.until - this.from);
    patch($('passando'), `<span>Simulando até ${h ? `${WDL[d % 7]}, ${h}h` : 'a meia-noite'}<span class="barra"><i style="width:${Math.round(p * 100)}%"></i></span></span>${btn('parar', 'Parar', 'am')}`);
  }
  private resize() {
    const dpr = Math.min(2, window.devicePixelRatio || 1);
    this.labels.resize(window.innerWidth, window.innerHeight, dpr); this.r3?.resize(window.innerWidth, window.innerHeight, dpr);
    this.vp.w = window.innerWidth; this.vp.h = window.innerHeight; this.vp.version++; this.fit(true);
  }

  // ---------------- ferramentas ----------------
  setSpeed(s: number) { const e = this.sim.engine; if (this.until) { this.until = 0; this.report(); } if (s === 0) e.clock.paused = true; else { e.clock.paused = false; e.setSpeed(s); } this.speeds(); if (!s) this.advance(); }
  private speeds() { const p = this.rp, c = this.sim.engine.clock, on = p ? (p.paused ? 0 : p.speed) : c.paused ? 0 : c.speed; document.querySelectorAll<HTMLElement>('#vel button').forEach((b) => b.setAttribute('aria-pressed', String(+b.dataset.act!.slice(4) === on))); }
  kmh(l: number) { const g = this.sim.world.graph; return Math.round((g.eVf[g.linkFwd[l]] * 3.6) / 0.85); }

  private clearSel() { const s = this.state; s.selectedLink = s.hoverLink = -1; s.selectedNodes = []; s.hoverNodes = []; s.ghost = null; this.building = null; this.r3?.select(null); }
  private setTool(t: Tool) {
    this.tool = t; this.clearSel(); this.state.draftStops = []; this.hint = ''; this.buildTools();
    if (t.startsWith('service')) { this.state.coverageType = +t.slice(7); this.vp.version++; this.buildLayers(); }
    this.ribbon(); this.buildDock();
  }
  /** só as ferramentas já apresentadas */
  private tools() { return TOOLS.filter(([id]) => !NEEDS[id] || this.mandate.can(NEEDS[id]!)); }
  private buildTools() {
    const T = this.tools(); patch($('ferr'), T.map(([id, n], i) => `<li style="--i:${i}"><button class="peca" data-act="ferr:${id}" title="${n} (tecla ${i + 1})" aria-pressed="${id === this.tool}">${icon(id as Icon)}<span class="t nome">${n}</span><kbd>${i + 1}</kbd></button></li>`).join('') + (this.mandate.guided && this.mandate.s.queue.length ? `<li class="vem" style="--i:${T.length}">Mais ferramentas chegam com os próximos chamados.</li>` : ''));
  }
  /** fita de instrução; na linha de ônibus, também os controles */
  private ribbon() {
    const [, name, help] = TOOLS.find((t) => t[0] === this.tool)!, n = this.state.draftStops.length;
    const body = this.tool !== 'bus' ? `<span>${this.hint || (this.tool === 'inspect' && this.state.layer === 'bairros' ? 'Toque num bairro para ver os dados dele.' : help)}</span>` : `<span>${n < 2 ? `Toque em 2 ou mais pontos do mapa${n ? ' (1 marcado)' : ''}.` : `${n} paradas, ida e volta, a cada <b>${this.headway} min</b>. Criar custa ${money(FISCAL.busLineBuild)}.`}</span>${n ? `<span class="ctl">${n > 1 ? btn('hw:-1', '−1 min', 'sec', this.headway <= 3) + btn('hw:1', '+1 min', 'sec', this.headway >= 60) + btn('cria', 'Criar linha') : ''}${btn('limpa', 'Limpar', 'sec')}</span>` : ''}`;
    patch($('fita'), `<span class="t">${name}</span>${body}`);
  }
  private hover(sx: number, sy: number) {
    const [x, y] = this.worldAt(sx, sy), g = this.sim.world.graph, s = this.state;
    s.hoverLink = this.tool === 'inspect' || this.tool === 'close' ? g.nearestLink(x, y, 14 / this.vp.k) : -1;
    s.hoverNodes = this.tool === 'signal' ? this.junctionAt(x, y) : [];
    if (this.pick < 0) s.ghost = this.tool.startsWith('service') && !this.offers.length && !this.search && !this.tut.on ? { x, y, type: +this.tool.slice(7) } : null;
  }
  private click(sx: number, sy: number) {
    const B = document.body.classList; if (B.contains('leque') || B.contains('camadas')) { B.remove('leque', 'camadas'); return this.buildDock(); }
    const [x, y] = this.worldAt(sx, sy), g = this.sim.world.graph, s = this.state;
    if (s.layer === 'bairros' && this.tool === 'inspect' && this.sim.world.city.places) { this.bairro = bairroAt(this.sim.world.city.places, x, y); return this.bairro < 0 ? this.close() : this.openPanel('bairro'); }
    if (this.tool === 'inspect') {
      this.clearSel();
      if (this.r3) { const h = this.r3.pickBuilding(sx, sy); this.r3.select(h); if (h) { this.building = h; this.openPanel('predio'); return this.keepVisible(x, y); } }
      s.selectedLink = g.nearestLink(x, y, 14 / this.vp.k); if (s.selectedLink < 0) return this.close(); this.openPanel('via'); this.keepVisible(x, y);
    } else if (this.tool === 'close') {
      const l = g.nearestLink(x, y, 14 / this.vp.k); if (l < 0) return; const r = this.iv.toggleRoad(l, 1500); this.vp.version++;
      this.tell(r, r.closed ? 'Via fechada' : 'Via reaberta', `${esc(g.name(l))}. ${r.closed ? `Custa ${money(FISCAL.closedPerDay)} por dia. ` : ''}Os motoristas já estão refazendo a rota.`);
    } else if (this.tool === 'signal') {
      // com um pedido aberto, a rua que leva a ele ganha das esquinas vizinhas: o dedo cobre as duas
      const c = this.call; if (c?.kind === 'transito' && this.mandate.can('lanes')) {
        const own = Math.min(...c.nodes.map((n) => Math.hypot(g.nodeX[n] - x, g.nodeY[n] - y))) * this.vp.k, l = own < (c.link === undefined ? 22 : 12) ? -1 : g.nearestLink(x, y, 22 / this.vp.k, this.ways(c)); if (l >= 0) { this.street(l); return this.keepVisible(x, y); }
      }
      const near = this.junctionAt(x, y), l = this.mandate.can('lanes') && !near.length ? g.nearestLink(x, y, 14 / this.vp.k) : -1; if (l >= 0) { this.street(l); return this.keepVisible(x, y); }
      s.selectedNodes = near; this.hint = s.selectedNodes.length ? '' : 'Não há cruzamento nem rua aqui. Toque mais perto de uma esquina.'; this.ribbon();
      if (s.selectedNodes.length) { this.openPanel('cruz'); this.keepVisible(x, y); } else this.close();
    } else if (this.tool === 'bus') {
      const n = g.nearestNode(x, y, 400); if (n >= 0) { s.draftStops.push([g.nodeX[n], g.nodeY[n]]); this.ribbon(); }
    } else {
      const i = this.offers.findIndex(({ site: o }) => { const ex = x - o.x, ey = y - o.y, f = -(ex * o.nx + ey * o.ny); return f > -3 && f < o.d + 3 && Math.abs(ey * o.nx - ex * o.ny) < o.w / 2 + 3; }); if (i >= 0) return this.choose(i);
      if (this.panel && this.panel !== 'pedido' && this.panel !== 'terreno' && this.mobile) return this.close();
      const c = this.call, far = c?.status === 'aberto' && c.service >= 0 && Math.hypot(c.x - x, c.y - y) > (c.kind === 'escola' ? 1500 : RULES.covRadius); if (far) return this.note({ title: 'Longe do pedido', text: 'Uma unidade ali não ajudaria este bairro. Procure mais perto.', secs: 6 }, true);
      const near = c?.status === 'aberto' && c.service >= 0; if (!near) this.unfocus(); this.lookFor(+this.tool.slice(7), x, y, 260, near && c.kind === 'cobertura' ? this.state.zone : null); if (!near) this.openPanel('terreno');
    }
  }
  // ---------------- terrenos e obras ----------------
  /** procura terrenos à venda em volta de um ponto; o resultado chega em alguns quadros */
  private lookFor(type: number, x: number, y: number, r: number, zone: RenderState['zone']) { this.dropOffers(); this.offerType = type; this.search = this.r3?.search(type, x, y, r, zone ?? undefined) ?? null; this.panels(); }
  private dropOffers() { this.search = null; this.offers = []; this.pick = -1; this.state.plots = []; this.state.ghost = null; }
  get searching() { return !!this.search; }
  private stepSearch() { const q = this.search; if (!q) return; q.step(); if (!q.done) return; this.search = null; this.offers = q.offers(this.call?.kind === 'cobertura' ? this.call.goal : 0); this.plots(); this.panels(); }
  private plots() { const o = this.offers[this.pick]; this.state.plots = this.offers.map((q) => ({ site: q.site, on: q === o })); this.state.ghost = o ? { x: o.x, y: o.y, type: this.offerType } : null; }
  /** escolhe um terreno e chega perto, para ver o que há nele */
  private choose(i: number) { const o = this.offers[i]; if (!o) return; this.pick = i; this.plots(); this.panels(); const school = this.call?.kind === 'escola'; this.goTo(school ? (o.x + this.call!.x) / 2 : o.x, school ? (o.y + this.call!.y) / 2 : o.y, school ? (this.mobile ? 0.3 : 0.6) : this.mobile ? 2.6 : 4, school ? 32 : 48); }
  /** compra o terreno escolhido e começa a obra; depois larga a ferramenta */
  private buy() {
    const o = this.offers[this.pick], c = this.call; if (!o) return; const r = this.iv.build(this.offerType, o.x, o.y, o); if (!r.ok) return this.tell(r); const w = r.work!; this.vp.version++; this.sound.play('obra');
    this.dropOffers(); if (!c) this.close(); this.visit(() => this.r3!.unitSpot(`w${w.id}`, this.mobile ? 8.5 : 13)); this.tool = 'inspect'; this.buildTools(); this.ribbon();
    this.tell(r, 'Comprado', `A obra começou e abre ${this.at(w.ready)}. Custou ${money(r.cost)}, com o terreno.${this.played && !c && this.mandate.on ? ' A aprovação só muda no balanço de domingo.' : ''}`);
  }
  /** "amanhã, 6h45" ou "quinta, 6h45" */
  at(t: number) { if (t - this.sim.engine.clock.t < 120) return 'em instantes'; const d = Math.floor(t / 86400), m = Math.floor((t % 86400) / 60); return `${d === this.sim.engine.clock.day ? 'hoje' : d === this.sim.engine.clock.day + 1 ? 'amanhã' : WDL[d % 7]}, ${Math.floor(m / 60)}h${m % 60 ? String(m % 60).padStart(2, '0') : ''}`; }
  /** uma obra do jogador abriu: a câmera vai lá, se ele não estiver ocupado com outra coisa */
  private onReady(id: number, type: number) {
    if (this.tut.on) return; const n = SERVICE_LABEL[type], at = `visitar:u${id}`; this.sound.play('pronta');
    queueMicrotask(() => {
      const free = !this.panel || this.panel === 'pedido' || this.panel === 'chamados'; if (free) this.visit(() => this.r3!.unitSpot(`u${id}`, this.mobile ? 8.5 : 13));
      this.tellNews({ kind: 'pronta', about: at, service: type, points: 0, ok: true, title: `${n}: obra pronta`, brief: type === 0 ? 'Os alunos chegam à meia-noite.' : 'A unidade já atende.', text: type === 0 ? 'Os alunos chegam à meia-noite.' : `Na cidade toda, ${pct(this.sim.world.services.cityCoverage[type], 1)} dos moradores têm ${n.toLowerCase()} a pé.`, secs: 9, ...(free ? {} : { act: [at, 'Ver a obra'] as [string, string] }) });
    });
  }
  private stepHover() {
    const m = this.mouse, el = $('dica'), s = this.state, w = this.sim.world; if (m && `${m}|${this.vp.version}|${this.tool}` !== this.hovered) { this.hovered = `${m}|${this.vp.version}|${this.tool}`; this.hover(m[0], m[1]); }
    const l = m && this.tool === 'inspect' && s.layer !== 'bairros' && !this.tut.on && !this.r3?.plain ? s.hoverLink : -1; el.style.display = l < 0 ? 'none' : ''; if (l < 0) return;
    const e = w.graph.linkFwd[l]; patch(el, `<b>${esc(w.graph.name(l))}</b><span>${w.graph.closed[e] ? 'fechada' : `${num(w.traffic.vNow[e] * 3.6)} km/h agora, ${num(w.graph.eVf[e] * 3.6)} com a rua livre`}</span>`); el.style.transform = `translate(${Math.min(m![0] + 18, this.vp.w - el.offsetWidth - 12)}px,${Math.min(m![1] + 20, this.vp.h - 90)}px)`;
  }
  private junctionAt(x: number, y: number): number[] { const n = this.sim.world.graph.nearestJunction(x, y, Math.max(15, Math.min(200, 22 / this.vp.k))); return n < 0 ? [] : this.sim.world.traffic.nodes.nodesAt(n); }

  /** conta o resultado de uma ação: recusa explicada, ou feito com "Desfazer" */
  private tell(r: Result, title = 'Feito', text = '') {
    if (!r.ok) this.note({ title: 'Não dá', text: r.why, secs: 6 }, true);
    else this.note({ title, text: text || `${esc(this.iv.last?.label ?? '')}. ${r.cost ? `Custou ${money(r.cost)}.` : 'Sem custo.'}`, cls: 'ok', secs: UNDO_S, undo: true }, true);
    this.panels();
  }
  /** cruzamento que uma mudança neste trecho afeta: o do chamado em foco ou aquele em que a rua chega */
  junction(l: number): number[] { const c = this.call, { graph: g, traffic: T } = this.sim.world; return c?.kind === 'transito' && this.onWay(l) ? c.nodes : T.nodes.nodesAt(g.eTo[g.linkFwd[l]]); }
  /** o trecho leva ao cruzamento do chamado em foco? */
  private onWay(l: number): boolean { const c = this.call; return c?.kind === 'transito' && l >= 0 && this.ways(c).has(l); }
  /** trechos que levam ao cruzamento de um chamado, até 400 m */
  private ways(c: Call) { const w = this.sim.world, S = new Set<number>(c.link === undefined ? [] : [c.link]); for (const z of sidesOf(w, c.nodes)) { z.links.forEach((l) => S.add(l)); for (const e of z.edges) for (const x of upstream(w, e, 400)) S.add(w.graph.eLink[x]); } return S; }
  /** a obra no estreitamento de um chamado vale para ele todo, até a esquina; nas outras ruas, só para o trecho tocado */
  stretch(l: number): number[] {
    const c = this.call, w = this.sim.world, g = w.graph; if (c?.link === undefined || c.status !== 'aberto') return [l]; const e = [g.linkFwd[c.link], g.linkBwd[c.link]].find((x) => x >= 0 && c.nodes.includes(g.eTo[x])); if (e === undefined) return [l];
    const L: number[] = []; for (const x of upstream(w, e, 400)) { if (g.baseLanes[x] !== g.baseLanes[e] || g.name(g.eLink[x]) !== g.name(c.link)) break; L.push(g.eLink[x]); } return L.includes(l) ? L : [l];
  }
  /** abre o painel de uma rua; o chamado de trânsito que passa por ela continua em foco */
  private street(l: number) { this.state.selectedLink = l; this.state.stretch = this.stretch(l); this.openPanel('via'); }
  /** a manhã mais recente deste cruzamento: a base para prever o efeito de uma mudança com os mesmos carros */
  private probe(ns: number[]): Probe | undefined {
    const w = this.sim.world, d = this.mandate.log.tapes(ns).find((d) => d.ref || (d.t0 <= 7 * 3600 && d.end >= 9 * 3600 && d.day % 7 < 5)), E = sidesOf(w, ns).flatMap((z) => z.edges); if (!d || !E.length) return;
    return probe(w, E, Array.from({ length: 9 }, (_, i) => d.frame(7 * 3600 + i * 900, emptyFlow(w.graph.nE))));
  }
  private waited: { key: string; p?: Probe } = { key: '' };
  waits(ns: number[], groups: number[][], base: number): number[] {
    const key = `${ns.join()}|${this.mandate.log.tapes(ns).length}|${this.sim.engine.clock.day}`; if (this.waited.key !== key) this.waited = { key, p: this.probe(ns) }; const p = this.waited.p; if (!p) return groups.map(() => NaN);
    const E = p.w.map((x) => ({ was: x, now: x })), all = mean(p, E, p.e).was; return groups.map((G) => mean(p, E, G).was * (all > 0 ? base / all : 1));
  }
  /** muda um cruzamento ou uma rua guardando antes como estava; o painel conta o efeito, sem aviso por cima do mapa */
  private change(ns: number[], links: number[], go: () => Result) {
    const N = this.sim.world.traffic.nodes, L = this.mandate.s.origins, had = this.iv.origin(ns), on = N.at[ns[0]] >= 0, o = this.iv.remember(ns, links, had ? undefined : this.probe(ns)), log = this.record(ns, links, o.probe), r = go();
    if (!r.ok) { if (!had) L.splice(L.indexOf(o), 1); return this.tell(r); } o.cost += r.cost; log(r.cost); this.iv.last = null; this.dismiss(); this.vp.version++; this.rp?.seek(this.rp.t);
    if (this.panel === 'cruz') this.state.selectedNodes = N.nodesAt(ns[0]); if (!on && N.at[ns[0]] >= 0) this.visit(() => this.r3!.signalSpot(ns, this.mobile ? 19 : 26)); this.panels(); $('corpo').scrollTop = 0;
  }
  /** chame antes de mudar; o que volta, chame depois: anota a mudança, com a espera prevista antes e depois dela */
  private record(ns: number[], links: number[], p?: Probe) {
    const w = this.sim.world, S0 = setupOf(w, ns, links), base = this.mandate.open.find((c) => c.kind === 'transito' && c.nodes.some((n) => ns.includes(n)))?.base, E0 = p && effect(w, p);
    return (cost: number, title = '') => {
      const at = w.traffic.nodes.nodesAt(ns[0]), text = describe(S0, setupOf(w, ns, links), CYCLE_S - 2 * LOST); if (!text) return; const e: Entry = { kind: 'mudou', t: this.sim.engine.clock.t, title: title || text, cost }, Z = sidesOf(w, at);
      if (p && E0) { // as vias são as de agora, antes e depois: pôr um semáforo pode trocar A e B
        const now = outlook(w, p, Z.map((z) => z.edges), base), all = mean(p, E0, p.e), k = now.all.was > 0 && base !== undefined ? now.all.was / all.was : 1, r = spread(w, p), one = (v: number) => +v.toFixed(1);
        e.was = { all: one(all.now * k), sides: Z.map((z) => one(mean(p, E0, z.edges).now * k)) }; e.now = { all: one(now.all.now), sides: now.sides.map((x) => one(x.now)) }; if (r) e.range = [one(now.all.now * r[0]), one(now.all.now * r[1])];
      }
      note(this.mandate.s.diary, at, Z.map((z) => z.name), e);
    };
  }
  /** volta o lugar em foco ao que era antes do jogador */
  private revert() {
    const s = this.state, ns = this.panel === 'via' ? this.junction(s.selectedLink) : s.selectedNodes, o = this.iv.origin(ns); if (!o) return; const g = this.sim.world.graph, works = o.lanes.some(([l, n]) => g.eLanes[g.linkFwd[l]] !== n), light = o.nodes.some((n) => (g.nodeSignal[n] === 1) !== o.signal.includes(n)), log = this.record(o.nodes, o.lanes.map((x) => x[0]), o.probe), back = this.iv.revert(o); log(-back, 'Voltou como estava'); this.vp.version++; this.rp?.seek(this.rp.t);
    if (this.panel === 'cruz') s.selectedNodes = this.sim.world.traffic.nodes.nodesAt(ns[0]); this.note({ title: 'Voltou como estava', text: back ? `${money(back)} de volta ao caixa.` : works ? 'As obras desta rua foram desfeitas.' : light ? 'O semáforo voltou ao que era.' : o.green === null ? 'O sinal voltou ao automático.' : 'O tempo do sinal voltou ao que era.', cls: 'ok', secs: 4 }, true); this.panels();
  }
  /** a partida guiada só mostra o replay depois de ensinar a usá-lo */
  get replayTaught() { const M = this.mandate; return !M.guided || M.s.coached; }

  // ---------------- escola cheia ----------------
  private moves = new Map<Offer, { mine: number; walk: number; homes: number[] }>();
  /** alunos que o terreno `i` receberia da escola do chamado, e de onde eles vêm */
  pupils(i: number) { const o = this.offers[i], c = this.call; let q = this.moves.get(o); if (!q) { if (this.moves.size > 12) this.moves.clear(); this.moves.set(o, (q = this.sim.world.agents.wouldMove(o.x, o.y, FACILITY_CAP[0], c?.facility ?? -1))); } return q; }
  /** casas dos alunos no mapa; com um terreno escolhido, quem mudaria para ele */
  private pupilDots() {
    const c = this.call, L = this.labels, on = this.panel === 'pedido' && c?.kind === 'escola' && c.status === 'aberto', key = on ? `${c.id}|${this.pick}|${this.offers.length}|${this.sim.engine.clock.day}` : ''; if (key === L.dotsKey) return; L.dotsKey = key; L.dots = []; if (!on) return;
    const m = this.mobile; L.dots.push({ p: this.sim.world.agents.homesOf(c.facility), color: '#6fd0ff', r: m ? 2.5 : 3 }); if (this.pick >= 0) { const o = this.offers[this.pick]; L.dots.push({ p: this.pupils(this.pick).homes, color: '#ffc72c', r: m ? 3 : 4, to: [o.x, o.y] }); }
  }

  // ---------------- avisos: um por vez ----------------
  private notes: Note[] = []; private shown1: Note | null = null; private noteT = 0; private noteOn = false;
  private note(n: Note, now = false) { if (now) { if (this.shown1?.news) this.notes.unshift(this.shown1); /* a resposta ao toque passa na frente, mas as novidades voltam */ this.notes.unshift(n); this.showNote(); } else { this.notes.push(n); if (this.notes.length > 4) this.notes.splice(1, 1); if (!this.noteOn) this.showNote(); } }
  private showNote() {
    const a = $('aviso'), n = this.notes.shift(); clearTimeout(this.noteT); if (this.tut.on) { this.notes.length = 0; a.className = 'peca'; this.noteOn = false; this.shown1 = null; this.news.length = 0; return; } this.shown1 = n ?? null; this.noteOn = !!n; a.className = 'peca'; if (!n?.undo) this.iv.last = null; if (!n) return;
    a.innerHTML = `<span class="t">${n.title}</span><p>${n.text}</p>${n.undo && this.iv.last ? `<div class="bts">${btn('desfaz', 'Desfazer')}</div>` : n.act ? `<div class="bts">${btn(n.act[0], n.act[1])}</div>` : ''}<button class="xis" data-act="xis" aria-label="Dispensar aviso">${icon('x')}</button>`;
    void a.offsetWidth; a.className = `peca on ${n.cls ?? ''}`; if (!n.stay) this.noteT = window.setTimeout(() => this.dismiss(), (n.secs ?? 7) * 1000);
  }
  private dismiss() { if (this.shown1?.news) this.news.length = 0; this.shown1 = null; this.showNote(); }

  private speedBack = 60;
  private onCall(id: number, status: Call['status'] | 'medido') {
    const m = this.mandate, k = this.sim.engine.clock, c = m.s.calls.find((c) => c.id === id); if (!c) return; const about = `pedido:${id}`, x = callText(this.sim.world, c), name = esc(c.kind === 'onibus' ? x.title : c.kind === 'transito' ? `${x.title}, ${x.place[0].toLowerCase()}${x.place.slice(1)}` : `${x.title}: ${x.place}`);
    if (status === 'aberto') {
      if (!m.rules.weeks || !m.on || this.tut.on || this.until) return; if (!k.paused) this.setSpeed(0); // passando o tempo até uma hora marcada: o número de chamados no topo avisa
      queueMicrotask(() => { if ((!this.panel || this.panel === 'chamados') && !this.tut.on) this.openPanel('chamados'); }); return;
    }
    if (status === 'medido') {
      if (!m.on || !m.acted(c)) return; // sem obra, não há o que contar
      if (c.lesson && !(this.until && this.until - k.t < 300)) this.setSpeed(0);
      if (c.kind === 'transito' && c.now <= c.goal) return this.tellNews({ kind: 'manha', about, points: 0, ok: true, title: 'Uma manhã na meta', text: `${name}: espera de ${secs(c.now, c.goal)}. Falta mais uma manhã assim.`, brief: `${esc(x.title)}: ${secs(c.now, c.goal)}. Falta mais uma.`, secs: 8 });
      const [now, goal] = c.kind === 'onibus' ? [`${num(c.now)} embarques`, num(c.goal)] : [`espera de ${secs(c.now, c.goal)}`, secs(c.goal, c.goal)];
      return this.tellNews({ kind: 'falta', about, points: 0, ok: false, title: 'Ainda não chegou lá', text: `${name}: ${now}. A meta é ${goal}. Mude mais alguma coisa e tente de novo.`, brief: `${esc(x.title)}: ${now}, meta ${goal}.`, act: [`chamado:${c.id}`, 'Voltar ao chamado'] });
    }
    if (status === 'vencido') this.sound.play('vencido'); else this.sound.play('resolvido');
    if (status === 'vencido') return this.tellNews({ kind: 'vencido', about, points: -m.loss(c), ok: false, title: 'Prazo vencido', text: `${name}.${m.loss(c) ? '' : ' Este pedido não tira aprovação.'}`, brief: `${esc(x.title)}.`, act: ['aba:chamados', 'Ver os pedidos'] });
    if (m.rules.weeks && !this.until) this.setSpeed(0); const [was, now] = figures(c); this.tellNews({ kind: 'resolvido', about, service: c.service, points: m.gain(c), ok: true, title: 'Pedido resolvido', text: `${name}: ${was} → ${now}.`, brief: `${esc(x.title)}: ${was} → ${now}.`, act: ['aba:chamados', 'Ver os pedidos'] });
  }
  /** novidades ainda não vistas: o aviso delas é um só e cresce no lugar, em vez de formar fila */
  private news: News[] = []; private newsDue = false;
  private tellNews(n: News) { this.news.push(n); this.report(); }
  /** quem está passando o tempo recebe tudo junto na chegada; se o painel do pedido está aberto, ele já conta o resultado */
  private report() {
    if (this.newsDue) return; this.newsDue = true; queueMicrotask(() => {
      this.newsDue = false; if (this.until || !this.news.length) return; if (this.tut.on) { this.news.length = 0; return this.panels(); }
      const L = tidy(this.news); if (L.length === 1 && L[0].kind === 'resolvido' && L[0].about === `pedido:${this.callId}` && (this.panel === 'pedido' || this.panel === 'cruz' || this.panel === 'via')) { this.news.length = 0; return this.panels(); }
      const n: Note = { ...digest(L)!, news: true }; this.notes = this.notes.filter((x) => !x.news);
      if (this.shown1?.news || !this.noteOn) { this.shown1 = null; this.notes.unshift(n); this.showNote(); } else this.notes.push(n);
    });
  }
  private onWork(i: number) {
    const k = this.mandate.s.works[i], harm = k ? this.mandate.harm(k) : 0; if (!k || !harm && this.mandate.s.calls.some((c) => c.nodes.some((n) => k.nodes.includes(n)))) return; // o pedido já contou o resultado; o placar fica em Obras
    const d = k.after - k.before;
    this.tellNews({ kind: 'obra', about: `obra:${k.nodes[0]}`, points: -harm, ok: d <= 0.5 && !harm, brief: `${esc(k.label)}: ${sec(k.before)} → ${sec(k.after)}.`, title: d < -0.5 ? 'A obra funcionou' : d > 0.5 ? 'A obra piorou' : 'A obra não mudou nada', text: `${esc(k.label)}. Espera no pico: ${sec(k.before)} → ${sec(k.after)}.${k.worst ? ` Quem perdeu: ${esc(k.worst.label)}, ${sec(k.worst.before)} → ${sec(k.worst.after)}.` : ''}`, secs: 9, act: ['aba:obras', 'Ver obras'] });
  }
  /** virada de semana: pausa para o jogador escolher */
  private onWeek() { queueMicrotask(() => { if (!this.mandate.on) return; const c = this.sim.engine.clock; if (!c.paused) this.speedBack = c.speed; this.setSpeed(0); this.openPanel('chamados'); }); }
  private onEnd() { queueMicrotask(() => { this.setSpeed(0); this.close(); this.showEnd(); }); }

  // ---------------- painel ----------------
  /** chamado em foco no mapa */
  get call() { return this.mandate.s.calls.find((c) => c.id === this.callId); }
  private unfocus() { this.dropOffers(); this.callId = -1; this.state.zone = null; this.state.line = -1; this.more = this.allMoves = false; this.tip = 0; this.labels.dots = []; this.labels.dotsKey = ''; }
  openPanel(p: Panel) {
    if (p !== 'pedido' && p !== 'cruz' && p !== 'terreno' && !(p === 'via' && this.onWay(this.state.selectedLink))) this.unfocus();
    const fresh = this.panel !== p, group = tabsOf(p) && tabsOf(this.panel) === tabsOf(p), el = $('painel'); this.panel = p; document.body.classList.remove('leque', 'camadas'); document.body.classList.add('painel');
    if (p !== 'cruz') this.state.selectedNodes = []; if (p !== 'via') this.state.selectedLink = -1; if (p !== 'bairro') this.bairro = -1; if (p !== 'predio' && this.building) { this.building = null; this.r3?.select(null); }
    if (!group || !fresh) { el.classList.remove('on'); void el.offsetWidth; } el.classList.add('on'); this.panels(); if (fresh) $('corpo').scrollTop = 0;
  }
  close() { this.dropOffers(); if (this.panel === 'pedido') { this.unfocus(); this.state.layer = 'trafego'; this.vp.version++; this.buildLayers(); } if (this.panel === 'cruz' || this.panel === 'via' || this.panel === 'predio') { this.clearSel(); if (this.call?.kind === 'transito') this.unfocus(); } this.bairro = -1; this.panel = null; $('painel').classList.remove('on'); document.body.classList.remove('painel'); this.buildDock(); }

  /** a fonte variável estreita até caber: nome comprido não quebra nem é cortado */
  private fits = ''; private fitted: string[] = [];
  private fit(force = false) {
    const cab = $('cab'), els = [...cab.querySelectorAll<HTMLElement>('.aj')], key = els.map((e) => e.textContent).join('|');
    if (!force && key === this.fits) { els.forEach((e, i) => { if (e.style.cssText !== this.fitted[i]) e.style.cssText = this.fitted[i]; }); return; }
    if (!cab.clientWidth) return; this.fits = key;
    const max = this.mobile && cab.querySelector('.x') ? (cab.clientWidth - 112) / 2 : cab.clientWidth - 92;
    for (const e of els) { let w = this.mobile ? 84 : 104, z = 0; e.style.cssText = ''; const size = parseFloat(getComputedStyle(e).fontSize); do { e.style.fontStretch = w + '%'; if (w <= 50) e.style.fontSize = size - ++z * 1.5 + 'px'; else w -= 6; } while (z < 8 && e.getBoundingClientRect().width > max); }
    this.fitted = els.map((e) => e.style.cssText);
  }

  /** vai até o lugar do chamado com a ferramenta certa na mão */
  private goCall(c: Call) {
    this.showCall(c);
  }
  private showCall(c: Call) {
    if (c.kind !== 'transito') this.leaveReplay(); // só um cruzamento tem o que rever
    this.notes.length = 0; this.news.length = 0; this.dismiss(); $('corpo').scrollTop = 0; /* o aviso era do pedido anterior, e cobre o mapa */ this.unfocus(); const m = this.mobile, s = this.state, live = c.status === 'aberto' && !this.mandate.acted(c), v = this.vp;
    this.setTool(c.kind === 'transito' ? 'signal' : live && c.kind !== 'onibus' ? (`service${c.service}` as Tool) : 'inspect'); this.callId = c.id; this.act(c.kind === 'cobertura' ? 'camada:cobertura' : 'camada:trafego');
    if (c.kind === 'transito') { s.selectedNodes = this.sim.world.traffic.nodes.nodesAt(c.nodes[0]); this.openPanel('cruz'); this.goTo(c.x, c.y, m ? 1.7 : 2.4, 42); if (live && c.lesson === 'verde' && !this.replayTaught) this.tut.coach(); return; }
    this.openPanel('pedido');
    if (c.kind === 'onibus') {
      const { stopX: X, stopY: Y } = this.sim.world.transit.lines[c.line!], x0 = Math.min(...X), x1 = Math.max(...X), y0 = Math.min(...Y), y1 = Math.max(...Y); s.line = c.line!;
      return this.goTo((x0 + x1) / 2, (y0 + y1) / 2, Math.max(0.04, Math.min((v.w * (m ? 0.8 : 0.5)) / (x1 - x0), (v.h * (m ? 0.3 : 0.65)) / (y1 - y0))), 20);
    }
    if (c.kind === 'cobertura') s.zone = { x: c.x, y: c.y, r: RULES.covRadius }; if (live) this.lookFor(c.service, c.x, c.y, 600, s.zone);
    this.goTo(c.x, c.y, c.kind === 'escola' ? (m ? 0.35 : 0.7) : m ? 0.22 : 0.42, 32);
  }

  // ---------------- telas cheias ----------------
  showStart(again = false) {
    this.setSpeed(0); this.close(); const t = $('tela');
    t.innerHTML = `<div class="dentro"><h1 class="t">Maringá<span>é sua</span></h1><p class="sub">Ruas, prédios e moradores reais. O trânsito e as consequências são simulados.</p>${SCENARIOS.map((s, i) => `<button class="peca op" style="--i:${i}" data-act="partida:${s.id}"><span class="t">${s.name}</span><small>${s.text}</small></button>`).join('')}<p class="pe">${again ? '<button data-act="voltar">Voltar ao jogo</button>' : ''}<button data-act="carregar">Carregar jogo salvo</button></p></div>`;
    t.classList.add('on'); t.scrollTop = 0; if (!this.mobile) t.querySelector<HTMLElement>('.op')!.focus({ preventScroll: true });
  }
  hideStart() { $('tela').classList.remove('on'); }
  private showEnd() {
    const s = this.mandate.s, [a, b] = END[s.outcome!], t = $('tela');
    t.innerHTML = `<div class="dentro"><h1 class="t menor">${a}</h1><p class="sub">${b}${this.mandate.rules.busShare ? ` Ônibus: ${pct(s.busShare, 1)} das viagens, meta ${pct(this.mandate.rules.busShare)}.` : ''}</p><div class="res">${big(num(s.approval), '%', 'de aprovação', `Dia ${s.ended}${s.weeks.length ? `. Balanço da última semana: ${s.weeks.at(-1)!.total > 0 ? '+' : ''}${num(s.weeks.at(-1)!.total)}` : ''}`)}${compareTable(this)}</div><div class="bts">${btn('nova', 'Nova partida', 'am')}${btn('cartao', 'Baixar cartão')}${btn('voltar', 'Continuar sem mandato')}</div></div>`;
    t.classList.add('on'); t.scrollTop = 0; if (!this.mobile) t.querySelector<HTMLElement>('.bt')!.focus({ preventScroll: true });
  }
  /** começo da partida: primeiro chamado na tela, jogo pausado esperando a decisão */
  begin() { this.hideStart(); this.setSpeed(0); this.panels(); const c = this.mandate.open[0]; if (!c) return; this.speedBack = 60; if (this.mandate.rules.weeks && !tutorialSeen()) { this.goTo(c.x, c.y, 0.35, 45); return this.tut.start(); } this.openPanel('chamados'); this.goTo(c.x, c.y, 0.5, 45); }

  // ---------------- HUD ----------------
  private buildDock() {
    if (!this.sim) return; const p = this.panel, B = document.body.classList, n = this.played ? waiting(this).length : 0, g = tabsOf(p);
    patch($('doca'), `<button class="peca" data-act="leque" aria-expanded="${B.contains('leque')}">${icon(this.tool as Icon)}Ferramentas</button><button class="peca" data-act="camadas" aria-expanded="${B.contains('camadas')}">${icon('layers')}Camadas</button>${this.played ? `<button class="peca" data-act="${g === 'mandato' ? 'fechar' : 'aba:chamados'}" aria-expanded="${g === 'mandato'}">${icon('flag')}Mandato${n ? `<i>${n}</i>` : ''}</button>` : ''}<button class="peca" data-act="${g === 'cidade' ? 'fechar' : 'aba:transito'}" aria-expanded="${g === 'cidade'}">${icon('city')}Cidade</button>`);
  }
  private buildLayers() {
    const s = this.state, sw = (c: string, t: string) => `<span><i style="background:${c}"></i>${t}</span>`, ramp = '<i class="rampa"></i>', bc = this.bcolor;
    const L = bc !== 'realista' ? (bc === 'uso' ? USES.map((u, i) => sw(['#e8c77a', '#5b8def', '#f08a3c', '#a06bd0', '#38b2ac', '#ef5b6a', '#d6d05a', '#8b93a1'][i], u)).join('') : bc === 'origem' ? HEIGHT_SRC.map((u, i) => sw(['#3fbf7f', '#4da3ff', '#f2b544', '#e0566a'][i], u)).join('') : sw('#38649e', 'baixo') + sw('#9fc060', 'médio') + sw('#fb9a40', 'torre'))
      : s.layer === 'trafego' ? [['#9ccf5b', 'leve'], ['#f2d544', 'moderado'], ['#f28a2e', 'lento'], ['#e63946', 'congestionado'], ['#8b0a1a', 'parado'], ['#ff4fd8', 'ônibus']].map(([c, t]) => sw(c, t)).join('')
      : s.layer === 'populacao' ? `<span>baixa${ramp}alta (hab/ha)</span>` : s.layer === 'cobertura' ? `<span>${SERVICE_LABEL[s.coverageType]} a pé:</span>${sw(COVER.near, 'perto')}${sw(COVER.part, 'em parte')}${sw(COVER.far, 'longe')}` : s.layer === 'bairros' ? '<span>Toque num bairro para ver os dados dele.</span>' : `<span>atrativo${ramp}pouco atrativo</span>`;
    patch($('cam'), LAYERS.filter(([k]) => k !== 'bairros' || this.sim?.world.city.places).map(([k, n]) => `<button class="peca" data-act="camada:${k}" aria-pressed="${k === s.layer}">${n}</button>`).join('') + `<div id="legenda" class="peca">${L}</div>`);
  }
  hm(m = this.sim.engine.clock.minuteOfDay) { return `${String(Math.floor(m / 60)).padStart(2, '0')}:${String(m % 60).padStart(2, '0')}`; }
  private when(t: number) { const d = Math.floor(t / 86400); return `Dia ${d + 1}, ${WDL[d % 7]}, ${this.hm(Math.floor((t % 86400) / 60))}`; }

  /** chamado a cada quadro */
  frame() {
    this.stepVisit(); this.stepGlide(); this.stepSearch(); this.stepHover();
    this.advance(); this.focusSides(); this.stepReplay(); const r = this.r3, v = this.vp;
    if (r) { r.frame(this.state, this.sim.engine.lead); this.labels.bairros = this.state.layer === 'bairros'; this.labels.bairro = this.bairro; this.pupilDots(); this.labels.draw(`${v.version}|${r.tilt.toFixed(2)}|${r.bearing}|${this.labels.bairros}|${this.bairro}|${this.labels.dotsKey}`, v.k, v.cx, v.cy, r.project, () => this.covered(), this.mobile ? 16 : 40); }
    document.body.classList.toggle('limpo', !!r?.clean && this.state.layer === 'trafego'); document.body.classList.toggle('sem-replay', !this.replayTaught);
    this.pins(); if (this.tut.on) this.tut.frame(); const cl = this.sim.engine.clock; this.sound.ambience(Math.max(0, Math.min(1, Math.log2(v.k / 0.08) / 6)), Math.min(1, (this.sim.world.traffic.carsMoving * this.sim.world.agents.scale) / 16000), cl.paused);
    const now = performance.now(); if (now - this.lastPanel > 250) { this.lastPanel = now; this.panels(); }
  }
  private sidesKey = ''; /** nós do cruzamento em foco */ private focusNodes: number[] = [];
  /** vias A e B do cruzamento aberto */
  private focusSides() {
    const ns = this.panel === 'cruz' ? this.state.selectedNodes : this.panel === 'via' && this.call?.kind === 'transito' ? this.call.nodes : [], key = ns.join(); if (key === this.sidesKey) return; this.sidesKey = key; this.focusNodes = ns;
    this.sides = ns.length ? sidesOf(this.sim.world, ns) : []; this.state.sides = ns.length ? [this.sides[0]?.links ?? [], this.sides[1]?.links ?? []] : null;
  }
  // ---------------- replay ----------------
  /** período gravado que está passando no lugar do agora */
  private rp: Replay | null = null; get replayed() { return this.rp; } /** maior fila da via A (0) ou B (1) no último ciclo */ queueOf(k: number) { return this.sides[k] ? this.rp?.preview?.queue(this.sides[k].edges) ?? 0 : 0; } private rpT = 0;
  /** cruzamento em que o jogador preferiu ver o agora */
  private live = '';
  private makeReplay(ns: number[], auto: boolean, back: number) {
    const T = this.mandate.log.tapes(ns); if (!T.length) return null; const p = new Replay(this.sim.world, T, [...ns], ns.length ? this.sides.flatMap((z) => z.edges) : [], auto, back);
    if (ns.length) { p.gain = (d) => { const o = this.iv.origin(ns), P = o?.probe; if (!P || !(d.ref || d.day <= o.day)) return null; return new Map(effect(this.sim.world, P).map((x, k) => [P.e[k], x.was > 0.1 ? x.now / x.was : 1])); }; p.seek(p.t); } return p;
  }
  /** pelo botão do relógio: para o jogo e repassa a cidade ou o cruzamento aberto */
  private enterReplay() {
    const c = this.sim.engine.clock, back = c.paused ? 0 : c.speed; this.live = ''; this.close0(); this.rp = this.makeReplay(this.sides.length ? this.focusNodes : [], false, back);
    if (!this.rp) return this.note({ title: 'Ainda não há o que rever', text: 'O trânsito é gravado das 5h às 22h. Deixe o tempo passar um pouco e volte aqui.', secs: 6 }, true);
    this.setSpeed(0); this.rp.speed = this.rp.junction ? 10 : 300; if (this.state.layer !== 'trafego') this.act('camada:trafego'); this.panels();
  }
  private close0() { document.body.classList.remove('leque', 'camadas'); }
  /** volta ao agora; `mine`: a pedido do jogador, que recebe o jogo na velocidade em que estava */
  private leaveReplay(mine = false) {
    const p = this.rp; if (!p) return; this.rp = null; if (mine) this.live = p.nodes.join(); const r = this.r3; if (r) { r.preview = r.replay = null; r.refresh(); } if (mine && p.back) this.setSpeed(p.back); this.panels();
  }
  /** com o jogo parado e um cruzamento aberto, o replay do pior trecho entra sozinho; quando o tempo do jogo anda, sai */
  /** retrato do pico típico no lugar do agora, só na lição das cores do tutorial */
  sample: { t: number; flow: Flow } | null = null;
  private stepReplay() {
    const r = this.r3, now = performance.now(), dt = Math.min(0.1, (now - this.rpT) / 1000), ns = this.sides.length ? this.focusNodes : [], key = ns.join(); this.rpT = now; if (!r || document.hidden) return; if (!key) this.live = '';
    const m = this.sample; if (m) { if (r.replay?.flow !== m.flow) { r.preview = null; r.replay = { t: m.t, flow: m.flow, wide: true }; r.refresh(); this.panels(); } r.replay!.t += dt * 4; return; }
    if (this.rp && !this.sim.engine.clock.paused) return this.leaveReplay(); const p = this.rp;
    if (p && p.nodes.join() !== key) { const n = p.auto && !key ? null : this.makeReplay(ns, p.auto, p.back); if (!n) return this.leaveReplay(); this.rp = p.auto && !ns.some((x) => p.nodes.includes(x)) ? n : n.like(p); this.panels(); }
    else if (!p && key && key !== this.live && this.sim.engine.clock.paused) { this.rp = this.makeReplay(ns, true, 0); if (!this.replayTaught) this.rp?.peak(); if (!this.rp) this.live = key; this.panels(); }
    const q = r.plain ? null : this.rp; if (q) { if (this.scrubbing) q.settle(); else q.advance(dt); }
    if (r.preview !== (q?.preview ?? null) || !!r.replay !== !!q || (q && r.replay!.flow !== q.flow)) { r.preview = q?.preview ?? null; r.replay = q && { t: q.t, flow: q.flow, wide: !q.tape.ref }; r.refresh(); }
    if (q) { r.replay!.t = q.t; r.replay!.wide = !q.tape.ref; const i = $('ragora'); if (i) i.style.left = `${((q.t - q.from) / (q.to - q.from)) * 100}%`; }
  }
  /** o relógio: a hora do jogo ou, no replay, a do período */
  private clock() {
    const p = this.tut.hidesReplay ? null : this.rp, c = this.sim.engine.clock, d = p ? p.tape.day : c.day; const loop = !!p?.auto && !this.replayTaught; /* antes da aula, o relógio não volta no tempo: só diz que é o pico */ if (this.sample) { $('hm').textContent = this.hm(this.sample.t / 60); $('wd').textContent = 'manhã'; $('dia').textContent = 'típica'; return; } $('hm').textContent = loop ? 'Pico' : p ? this.hm(Math.floor(p.t / 60)) : this.hm(); $('wd').textContent = loop ? 'da manhã' : d < 0 ? 'manhã' : WD[d % 7]; $('dia').textContent = loop ? 'repetindo' : d < 0 ? 'típica' : p ? 'replay' : `dia ${d + 1}`;
    document.body.classList.toggle('replay', !!p); patch($('brep'), `${icon('rewind')}<span class="t">${p && !(p.auto && this.tut.on) ? 'Sair do replay' : 'Replay'}</span>`); $('brep').setAttribute('aria-label', p && !p.auto ? 'Sair do replay e voltar ao vivo' : 'Rever um período passado');
  }
  /** período, curva e controles do replay */
  private replayBar(now = false) {
    const p = this.rp, el = $('replay'); if (now) { (document.activeElement as HTMLElement | null)?.blur?.(); this.clock(); } if (!p || this.tut.hidesReplay) return; const d = p.tape, today = this.sim.engine.clock.day, j = p.junction, max = Math.max(j ? 12 : 6, ...p.series), W = p.to - p.from;
    const name = (n: number) => { const t = p.tapes[n]; return t.ref ? 'Manhã típica' : `${t.day === today ? 'Hoje' : WDL[t.day % 7][0].toUpperCase() + WDL[t.day % 7].slice(1)}, dia ${t.day + 1}`; }, i = p.tapes.indexOf(d), at = p.menu[i].find((m) => m[2] === p.from && m[3] === p.to);
    const when = `${at ? '' : '<option value="" selected>Outro horário</option>'}${p.menu.map((G, n) => `<optgroup label="${name(n)}">${G.map((m) => `<option value="${m[0]}|${m[1]}"${m === at ? ' selected' : ''}>${m[1] < 0 ? `${name(n)}: ${p.tapes[n].ref ? 'manhã toda' : 'tudo'}` : `${j ? 'Fila' : 'Lentidão'}, ${hh(m[2])} às ${hh(m[3])}`}</option>`).join('')}</optgroup>`).join('')}`;
    const hours = (sel: number, a: number, b: number) => { let h = ''; for (let t = a; t <= b; t += 900) h += `<option value="${t}"${t === sel ? ' selected' : ''}>${hh(t)}</option>`; return h; }, id = `${p.nodes[0] ?? 'c'}-${d.day}-${p.from}-${p.to}`;
    const bars = p.series.map((v, k) => { const a = Math.max(p.from, d.time(k) - 450), b = Math.min(p.to, d.time(k) + 450), r = v / max; return b > a ? `<rect x="${(((a - p.from) / W) * 100).toFixed(2)}" width="${(((b - a) / W) * 100).toFixed(2)}" y="${(30 - 2 - r * 28).toFixed(1)}" height="${(2 + r * 28).toFixed(1)}" fill="${HOT[Math.min(4, Math.floor(r * 5))]}"/>` : ''; }).join('');
    patch(el, `<div class="l"><select id="rq-${id}" data-act="rquando" aria-label="Dia e problema">${when}</select><label>de <select id="rd-${id}" data-act="rde">${hours(p.from, d.t0, d.end - 900)}</select></label><label>até <select id="ra-${id}" data-act="rate">${hours(p.to, d.t0 + 900, d.end)}</select></label></div>
<div class="l"><button class="rb" data-act="rtoca" aria-label="${p.paused ? 'Tocar o replay' : 'Pausar o replay'}">${p.paused ? '<svg width="14" height="16" fill="currentColor" aria-hidden="true"><path d="M0 0l14 8L0 16z"/></svg>' : PAUSE}</button><div id="rtrilho"><svg viewBox="0 0 100 30" preserveAspectRatio="none" aria-hidden="true">${bars}</svg><i id="ragora"></i></div><button class="rb v n" data-act="rvel" aria-label="Velocidade do replay: ${p.speed} vezes">${p.speed}×</button></div>
<small>${j ? `Carros esperando${d.ref ? ', em medida feita antes do jogo' : ''}. Semáforo e faixas são os de agora.` : 'Km de vias principais lentas. Os carros seguem a contagem gravada em cada rua.'}</small>`);
  }
  /** arrastar a linha do tempo do replay */
  scrubbing = false;
  private scrub() {
    let x = 0; const el = $('replay'), go = (e: PointerEvent, rough: boolean) => { if (e.type !== 'pointercancel') x = e.clientX; /* toque cancelado pelo sistema pode vir sem posição */ const b = $('rtrilho')?.getBoundingClientRect(), p = this.rp; if (b && p) { p.seek(p.from + Math.max(0, Math.min(0.999, (x - b.left) / b.width)) * (p.to - p.from), rough); this.clock(); } };
    el.addEventListener('pointerdown', (e) => { if (!(e.target as Element).closest('#rtrilho')) return; el.setPointerCapture(e.pointerId); this.scrubbing = true; go(e, true); });
    el.addEventListener('pointermove', (e) => { if (this.scrubbing) go(e, true); });
    for (const k of ['pointerup', 'pointercancel'] as const) el.addEventListener(k, (e) => { if (this.scrubbing) { this.scrubbing = false; go(e, false); } });
  }
  /** celular com um pedido aberto: some o que não serve ao pedido, para sobrar mapa */
  private focus() { document.body.classList.toggle('foco', this.mobile && this.callId >= 0 && (this.panel === 'cruz' || this.panel === 'pedido' || this.panel === 'via') && !this.tut.on); }
  /** textos das etiquetas: montar a cada quadro pesava no celular */
  private pinTexts = new Map<Call, { t: CallText; at: number }>();
  private pinText(c: Call) { const now = performance.now(); let o = this.pinTexts.get(c); if (!o || now - o.at > 500) { if (this.pinTexts.size > 40) this.pinTexts.clear(); this.pinTexts.set(c, (o = { t: callText(this.sim.world, c), at: now })); } return o.t; }
  /** fila de cada via na prévia, contada no máximo 2 vezes por segundo para dar tempo de ler */
  private queues: { at: number; n: number[] } = { at: 0, n: [] };
  private queueText(k: number) { const now = performance.now(), q = this.queues; if (now - q.at > 500 || q.n.length !== this.sides.length) this.queues = { at: now, n: this.sides.map((z) => this.rp!.preview!.queue(z.edges)) }; const n = this.queues.n[k]; return n ? `fila de ${n}` : 'sem fila'; }
  /** onde a interface cobre o mapa, conferido 4 vezes por segundo */
  private rects: { at: number; r: number[][] } = { at: 0, r: [] };
  private uiRects() { const now = performance.now(); if (now - this.rects.at > 250) this.rects = { at: now, r: ['hora', 'pico', 'replay', 'dir', 'ferr', 'fita', 'cam', 'vista', 'painel', 'doca', 'aviso'].map((id) => $(id).getBoundingClientRect()).filter((r) => r.width > 0 && r.height > 0).map((r) => [r.left - 6, r.top - 6, r.right + 6, r.bottom + 6]) }; return this.rects.r; }
  /** chamados abertos e, no lugar em foco, as placas com os nomes */
  private pins() {
    this.focus();
    const el = $('pins'), w = this.sim.world, zoom = this.sides.length > 0 || this.callId >= 0, z = this.state.zone, c = this.call, P: { x: number; y: number; h: string; stick?: boolean; /** ao lado do ponto, para não tapar a fila */ beside?: boolean }[] = [];
    if (c?.kind === 'escola' && c.status === 'aberto') P.push({ x: c.x, y: c.y, stick: true, h: `<span class="placa cheia">Escola cheia<em>${num(c.now)} sem vaga</em></span>` });
    if (this.played) for (const c of this.mandate.open) { const t = this.pinText(c); if (zoom && c.id === this.callId && (c.kind === 'escola' || (c.kind === 'transito' && (this.rp || this.mandate.acted(c))))) continue; /* a placa ou o semáforo já marcam o lugar */ if (c.id === this.callId && this.offers.length) continue; // no pedido aberto, quem se toca são os terrenos
      P.push({ x: c.x, y: c.y, h: zoom ? '<span class="losango"><i></i></span>' : `<button class="peca t" data-act="chamado:${c.id}" aria-label="Chamado: ${esc(`${t.title}, ${t.place}`)}">${esc(t.pin)}</button>` }); }
    this.offers.forEach((o, i) => P.push({ x: o.x, y: o.y, h: `<button class="peca t preco${i === this.pick ? ' on' : ''}" data-act="terreno:${i}" aria-label="Terreno ${i + 1}: ${esc(o.tag)}, ${money(o.land + FISCAL.facilityBuild[this.offerType])}"><i>${i + 1}</i>${money(o.land + FISCAL.facilityBuild[this.offerType])}</button>` }));
    this.sides.forEach((s, k) => P.push({ x: s.x, y: s.y, stick: true, beside: !!this.rp, h: `<span class="placa l${k}"><i>${k ? 'B' : 'A'}</i>${this.rp?.preview && !this.tut.asking ? `<em>${this.queueText(k)}</em>` : ''}<span>${esc(shortName(s.name))}</span></span>` }));
    const l = this.tut.named >= 0 ? this.tut.named : this.sides.length ? -1 : this.state.selectedLink; // rua citada ou escolhida: o nome no mapa pode não caber no trecho, a placa sempre aparece
    if (l >= 0) { const g = w.graph, e = g.linkFwd[l], m: [number, number] = [0, 0]; g.pointAt(e, g.eLen[e] / 2, m); P.push({ x: m[0], y: m[1], stick: true, h: `<span class="placa area ${this.tut.named >= 0 ? 'alta' : 'via'}">${esc(g.name(l))}</span>` }); }
    if (z && c) P.push({ x: z.x, y: z.y + z.r, stick: true, h: `<span class="placa area">${esc(this.pinText(c).place)}</span>` });
    patch(el, P.map((p) => p.h).join('')); const box = this.panel ? $('painel') : null, right = box && !this.mobile ? box.offsetLeft : this.vp.w, bottom = box && this.mobile ? box.offsetTop : this.vp.h - 100, left = this.mobile ? 0 : 20, head = this.mobile ? 96 : 84, busy = P.some((p) => p.stick) ? this.uiRects() : [], put: number[][] = [];
    P.forEach((p, i) => {
      const q = this.screenAt(p.x, p.y), b = el.children[i] as HTMLElement; let off = !q || q[0] < -80 || q[1] < 0 || q[0] > this.vp.w + 80 || q[1] > this.vp.h, [x, y] = q ?? [0, 0];
      if (p.stick && q) { // a placa não sai da parte visível do mapa, nem fica por baixo de um botão ou de outra placa
        const hw = b.offsetWidth / 2 + 6, hh = 18, clash = (x: number, y: number) => [...busy, ...put].some((r) => x + hw > r[0] && x - hw < r[2] && y + hh > r[1] && y - hh < r[3]); off = false; if (p.beside) x += (hw + 22) * (x > (left + right) / 2 + 20 ? 1 : -1);
        const X = Math.max(left + hw, Math.min(right - hw, x)), Y = Math.max(head, Math.min(bottom - 24, y)); x = X; y = Y;
        if (clash(X, Y)) { let bd = Infinity; for (let dy = -240; dy <= 240; dy += 12) for (const dx of [0, -60, 60, -130, 130, -220, 220]) { const u = Math.max(left + hw, Math.min(right - hw, X + dx)), v = Y + dy, D = Math.hypot(u - X, dy); if (D < bd && v >= head && v <= bottom - 24 && !clash(u, v)) { bd = D; x = u; y = v; } } }
        put.push([x - hw, y - hh, x + hw, y + hh]);
      }
      b.style.visibility = off ? 'hidden' : ''; if (!off) b.style.transform = `translate(${x.toFixed(1)}px,${y.toFixed(1)}px)`;
    });
  }

  private panels() {
    this.focus();
    const { world: w, engine } = this.sim, cl = engine.clock, s = this.mandate.s, g = tabsOf(this.panel);
    this.clock(); this.speeds(); this.replayBar();
    const n = waiting(this).length, first = this.played ? `<button class="peca" id="bman" data-act="${g === 'mandato' ? 'fechar' : 'aba:chamados'}" aria-expanded="${g === 'mandato'}"><span><small>Aprovação</small><span class="ap"><b class="t n">${num(s.approval)}%</b>${n ? `<i>${n} ${n > 1 ? 'chamados' : 'chamado'}</i>` : ''}</span></span></button>` : `<button class="peca pop" data-act="aba:servicos"><span><small>População</small><b class="t n">${num(w.agents.population)}</b></span></button>`;
    patch($('dir'), `${first}<button class="peca" data-act="aba:contas"><span><small>Caixa</small><b class="t n">${money(w.econ.budget.balance)}</b></span></button><button class="peca" id="bcid" data-act="${g === 'cidade' ? 'fechar' : 'aba:transito'}" aria-expanded="${g === 'cidade'}"><span class="t rot">Cidade</span></button><button class="peca" id="bmenu" data-act="${this.panel === 'menu' ? 'fechar' : 'aba:menu'}" aria-expanded="${this.panel === 'menu'}" aria-label="Menu"><span class="t rot">Menu</span><svg class="larg2" width="22" height="18" viewBox="0 0 22 18" stroke="currentColor" stroke-width="3" aria-hidden="true"><path d="M4 3h17M2.500 9h17M1 15h17"/></svg></button>`);
    this.peak(); this.buildDock(); this.buildTools();
    const c = this.call; if (this.panel === 'via' && c?.kind === 'transito' && c.status !== 'aberto') { this.state.selectedNodes = this.sim.world.traffic.nodes.nodesAt(c.nodes[0]); return this.openPanel('cruz'); } // o pedido acabou com a rua aberta: o resultado está no cruzamento
    if ((this.panel === 'via' && this.state.selectedLink < 0) || (this.panel === 'cruz' && !this.state.selectedNodes.length) || (this.panel === 'predio' && !this.building) || (this.panel === 'terreno' && !this.search && !this.offers.length)) return this.close();
    if (this.panel) { const [a, b, pe = ''] = panelBody(this); patch($('cab'), a); patch($('corpo'), b); const k = this.call ? `${this.callId}:${this.call.status}` : ''; if (k !== this.shown) { this.shown = k; $('corpo').scrollTop = 0; } /* o resultado de um pedido fica no alto */ patch($('pe'), pe); this.fit(); }
  }

  private shown = '';
  private lvl = '';
  /** selo do pico e curva do dia (hoje cheia, ontem tracejada) */
  private peak() {
    const cl = this.sim.engine.clock, m = this.sim.world.metrics, D = m.delaySeries, cur = m.delayIndex; let max = Math.max(0.1, cur); /* pico típico: 0,12 */ for (const a of [D.today, D.yesterday]) for (const v of a) if (v > max) max = v;
    const r = cur / max, lvl = r > 0.7 && cur > 0.05 ? 'pico' : r > 0.4 && cur > 0.03 ? 'cheio' : 'livre';
    if (lvl === 'pico' && this.lvl === 'livre' && !cl.isWeekend && !this.mandate.guided) { const t = m.topCongested(1)[0]; this.note({ title: cl.hour < 12 ? 'Pico da manhã' : 'Pico da tarde', text: `${num(m.congestedKm, 1)} km de avenidas lentas.${t && !t.name.startsWith('(') ? ` No topo, ${esc(t.name)}, a ${num(t.kmh)} km/h.` : ''}`, secs: 6 }); }
    if (lvl !== 'cheio' || !this.lvl) this.lvl = lvl === 'cheio' ? 'livre' : lvl; // "cheio" não conta como mudança: evita avisos repetidos
    const cars = (this.sim.world.traffic.carsMoving * this.sim.world.agents.scale) / 1.3;
    patch($('pico'), `<span class="t selo peca ${lvl}">${lvl === 'pico' ? 'Pico' : lvl === 'cheio' ? 'Cheio' : 'Livre'}</span><svg width="120" height="34" viewBox="0 0 120 34" aria-hidden="true"><path d="${line(D.yesterday, 120, 34, max)}" fill="none" stroke="#b79fcd" stroke-width="1.5" stroke-dasharray="3 3"/><path d="${line(D.today, 120, 34, max)}" fill="none" stroke="#ffc72c" stroke-width="2.5"/><circle cx="${((cl.secOfDay / 86400) * 120).toFixed(1)}" cy="${(34 - r * 31).toFixed(1)}" r="3" fill="#fff"/></svg><span class="n">${pct(cur)} de lentidão<small>${num(cars)} carros</small></span>`);
  }
}
