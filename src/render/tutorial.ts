import type { UI } from './ui.ts';
import { callText } from './call-text.ts';
import { COVER } from './state.ts';
import { RULES } from '../mandato/mandate-system.ts';
import { FISCAL } from '../economia/params.ts';
import { $, esc, money, num, patch } from './ui-kit.ts';

type Rect = [number, number, number, number];
interface Step {
  /** número mostrado ao jogador; subpassos repetem o número */
  n: number; text: () => string; html?: () => string;
  /** área acesa; sem alvo, a tela não escurece */
  at?: () => Rect | null;
  /** botão do balão, quando o passo não pede uma ação no jogo */
  ok?: string;
  enter?: () => void; done?: () => boolean;
  /** frase depois da ação, antes do próximo passo */
  after?: () => string;
  /** ajuda ao tocar fora ou depois de 10 s parado */
  help?: string; idle?: () => void;
  /** o painel do jogo aparece neste passo */
  panel?: boolean; dim?: boolean; hand?: boolean;
  /** o alvo está no mapa e as cores importam: sombra leve e balão no pé da tela */
  map?: boolean;
  /** o texto cita a rua do exemplo: o mapa mostra a placa dela */
  names?: boolean;
}
const SEEN = 'cidade-sim:tutorial', HELP_S = 10, AFTER_MS = 1700;
const seen = (k: string) => { try { return !!localStorage.getItem(k); } catch { return false; } }, mark = (k: string) => { try { localStorage.setItem(k, '1'); } catch { /* sem armazenamento */ } };
export const tutorialSeen = () => seen(SEEN);
const chip = (c: string) => `<i class="cor" style="background:${c}"></i>`;
const box = (l: number, t: number, w: number, h: number) => `left:${l.toFixed()}px;top:${t.toFixed()}px;width:${Math.max(0, w).toFixed()}px;height:${Math.max(0, h).toFixed()}px`;

/** Tutorial jogável: uma ideia por passo, e o passo só termina quando o jogador faz a ação. Não altera regra nenhuma: usa os mesmos botões do jogo. */
export class Tutorial {
  private steps: Step[] = []; private i = -1; private t0 = 0; private warn = false; private missed = false; private leaving = 0; private aim: Rect | null = null; private lost = 0; private replay = false; private x0 = 0; private y0 = 0; private street = -1; private mini: Trainer | null = null;
  constructor(private ui: UI) {}
  get on() { return this.i >= 0 || !!this.mini; }
  /** trecho citado no passo atual, ou -1 */
  get named() { return this.steps[this.i]?.names ? this.street : -1; }
  private get mandate() { return this.ui.sim.world.mandate; }

  start(replay = false) {
    const u = this.ui, w = u.sim.world, call = this.mandate.open.find((c) => c.lesson === 'saude'), touch = matchMedia('(pointer: coarse)').matches; this.replay = replay || !call; this.street = -1;
    const el = (id: string): Rect | null => { const e = document.querySelector(id); if (!e) return null; const r = e.getBoundingClientRect(); return r.width ? [r.left, r.top, r.right, r.bottom] : null; };
    const pin = (): Rect | null => el(`#pins [data-act$=":${call?.id}"]`), bar = () => `<div class="apro"><i class="${this.mandate.s.approval < RULES.win ? 'r' : ''}" style="width:${this.mandate.s.approval}%"></i><u style="left:${RULES.win}%"><small>reelege: ${RULES.win}</small></u></div>`;
    const clock = u.sim.engine.clock, open: Step[] = [
      { n: 1, text: () => `Você é o prefeito de Maringá. Resolva os pedidos da cidade. Com ${RULES.win}% de aprovação no dia da eleição, você é reeleito.`, html: () => `<b class="t gran">${num(this.mandate.s.approval)}%</b>${bar()}`, ok: 'Começar', dim: true },
      { n: 2, hand: true, text: () => (touch ? 'Este é o mapa. Arraste com um dedo.' : 'Este é o mapa. Segure o botão esquerdo do mouse e arraste.'), help: 'Segure em qualquer rua e arraste.', enter: () => { this.x0 = u.vp.cx; this.y0 = u.vp.cy; }, done: () => Math.hypot(u.vp.cx - this.x0, u.vp.cy - this.y0) * u.vp.k > 60, after: () => (touch ? 'Isso! Com dois dedos, você aproxima e afasta.' : 'Isso! Com a roda do mouse, você aproxima e afasta.') },
    ];
    const build: Step[] = !call || replay ? [] : [
      { n: 3, text: () => `O bairro ${esc(callText(w, call).place)} pede saúde. Toque na etiqueta amarela.`, enter: () => u.goTo(call.x, call.y, 0.5, 45), map: true, at: pin, done: () => u.callId === call.id, help: 'A etiqueta amarela marca o pedido. Toque nela.', idle: () => u.goTo(call.x, call.y, 0.5, 45) },
      { n: 3, text: () => `${chip(COVER.far)}Laranja: longe de uma unidade de saúde. Toque no losango amarelo para construir uma ali. Custa ${money(FISCAL.facilityBuild[1])}.`, map: true, at: pin, done: () => call.status === 'resolvido', help: 'Quase! Toque no losango amarelo.', idle: () => u.goTo(call.x, call.y, u.mobile ? 0.22 : 0.42, 32) },
      { n: 3, map: true, text: () => `Obra pronta! Esta é a nova UBS do bairro ${esc(callText(w, call).place)}.`, ok: 'Continuar' },
      { n: 3, enter: () => u.leave(), text: () => `${chip(COVER.near)}Ficou azul: agora ${num(call.now * 100)}% dos moradores daqui vão a pé a uma unidade de saúde. A aprovação subiu.`, html: () => `<b class="t gran">${num(this.mandate.s.approval - this.mandate.gain(call))}% → ${num(this.mandate.s.approval)}%</b>${bar()}`, ok: 'Continuar' },
    ];
    const time: Step[] = [
      { n: 4, text: () => 'O jogo está parado. Toque em 60× para o tempo andar.', enter: () => { u.setSpeed(0); u.act('camada:trafego'); u.close(); this.findStreet(); }, map: true, at: () => el('#vel [data-act="vel:60"]'), done: () => !clock.paused, help: 'Toque no 60×, aceso lá em cima.' },
      { n: 4, text: () => 'Olhe os carros e o relógio. Agora toque em pausar.', map: true, at: () => el('#vel [data-act="vel:0"]'), done: () => clock.paused, idle: () => u.setSpeed(0) },
      { n: 5, text: () => `As cores mostram o trânsito. Verde anda, laranja vai devagar, vermelho está quase parado. Toque na ${esc(this.streetName())}.`, enter: () => this.findStreet(), names: true, html: () => '<button class="alvo" data-tut="rua" aria-label="Tocar na rua acesa"></button>', map: true, at: () => this.streetRect(), done: () => u.state.selectedLink === this.street && this.street >= 0, after: () => { const e = w.graph.linkFwd[this.street]; return `${esc(this.streetName())}: os carros passam a ${num(w.traffic.vNow[e] * 3.6)} km/h aqui agora. Com a rua livre, seriam ${num(w.graph.eVf[e] * 3.6)}.`; }, help: 'Toque dentro do quadro aceso.' },
    ];
    const next = () => this.mandate.open.find((c) => c !== call), last: Step[] = replay || !call ? [] : [
      { n: 6, panel: true, text: () => 'Chegou outro pedido. Cada pedido novo ensina uma ferramenta. Toque nele para ver o lugar.', enter: () => { const c = next(); u.state.selectedLink = -1; u.openPanel('chamados'); if (!c) return this.end(); u.goTo(c.x, c.y, 0.5, 45); document.querySelector('.cham.aberto')?.scrollIntoView({ block: 'end' }); }, at: () => { const r = el('.cham.aberto'), p = el('#painel'); return r && p && [r[0], Math.max(r[1], p[1]), r[2], Math.min(r[3], p[3] - 8)]; }, done: () => !!u.callId && u.callId === next()?.id, help: 'Toque no cartão branco aceso.' },
    ];
    this.steps = [...open, ...build, ...time, ...last]; if (replay || !call) this.steps.forEach((s) => { if (s.n > 3) s.n--; });
    document.body.classList.add('tut'); u.setSpeed(0); u.close(); this.go(0);
  }
  /** treino do tempo de semáforo, antes da primeira missão que o pede */
  train(then: () => void) { if (this.on) return; if (seen(SEEN + ':sinal')) return then(); document.body.classList.add('tut'); this.mini = new Trainer(() => { mark(SEEN + ':sinal'); this.mini = null; this.clear(); then(); }); }

  private go(i: number) { this.i = i; this.t0 = performance.now(); this.warn = this.missed = false; this.leaving = 0; const s = this.steps[i]; if (!s) return this.end(); document.body.classList.toggle('tut-painel', !!s.panel); document.body.classList.toggle('tut-mapa', !!s.hand); s.enter?.(); this.frame(); $('tut').querySelector<HTMLElement>('.bt')?.focus({ preventScroll: true }); }
  private clear() { document.body.classList.remove('tut', 'tut-painel', 'tut-mapa'); const e = $('tut'); e.innerHTML = ''; (e as any).__h = undefined; }
  /** acabou ou foi pulado: o jogo segue do ponto em que está */
  end(skipped = false) {
    if (this.mini) return this.mini.close(); if (this.i < 0) return; this.i = -1; mark(SEEN); this.clear(); const u = this.ui; u.setSpeed(0);
    if (skipped || this.replay) { u.state.selectedLink = -1; u.act('camada:trafego'); u.openPanel('chamados'); const c = this.mandate.open[0]; if (c && !this.replay) u.goTo(c.x, c.y, 0.5, 45); }
  }
  act(k: string) {
    if (k === 'pular') return this.end(true); if (k === 'ok') return this.go(this.i + 1);
    if (k === 'fora') { this.warn = this.missed = true; return; }
    if (k === 'mover') { const v = this.ui.vp; this.ui.goTo(v.cx + 120 / v.k, v.cy, v.k, 45); return; }
    if (k === 'rua') this.ui.state.selectedLink = this.street;
    if (k.startsWith('mini')) this.mini?.act(k.slice(5));
  }
  /** durante o tutorial, só valem o alvo aceso, o balão e os créditos; o resto do mapa ainda se arrasta */
  allows(e: MouseEvent) { const a = this.aim, t = e.target as Element; return !!t.closest?.('#tut,#attr') || (!!a && (e.detail === 0 ? !t.closest('#doca') : e.clientX >= a[0] && e.clientX <= a[2] && e.clientY >= a[1] && e.clientY <= a[3])); }
  /** a cada quadro: confere se a ação foi feita e reposiciona o alvo, porque o mapa se move */
  frame() {
    if (this.mini) return this.mini.frame(); const s = this.steps[this.i]; if (!s) return; const now = performance.now();
    if (!this.leaving && s.done?.()) { if (!s.after) return this.go(this.i + 1); this.leaving = s.n > 3 ? Infinity : now + AFTER_MS; /* texto com números espera o jogador */ }
    if (this.leaving && now > this.leaving) return this.go(this.i + 1);
    const late = !this.leaving && !s.ok && now - this.t0 > HELP_S * 1000; if (late && !this.warn) { this.warn = true; s.idle?.(); }
    const W = innerWidth, H = innerHeight, r = this.leaving ? null : s.at?.() ?? null, p = 7, [l, t, R, b] = r ? [r[0] - p, r[1] - p, r[2] + p, r[3] + p] : [0, 0, 0, 0], total = this.steps.at(-1)!.n;
    // o jogador arrastou o alvo para fora da tela: o mapa volta sozinho
    if (s.n === 3 && s.idle && r && (R < 30 || l > W - 30 || b < 110 || t > H - 200)) { this.lost ||= now; if (now - this.lost > 2500) { this.lost = 0; s.idle(); } } else this.lost = 0;
    const shade = r ? [[0, 0, W, t], [0, b, W, H - b], [0, t, l, b - t], [R, t, W - R, b - t]].map(([x, y, w, h]) => `<div class="som${s.map ? ' leve' : ''}" data-tut="fora" style="${box(x, y, w, h)}"></div>`).join('') + `<div class="aro${this.warn ? ' chama' : ''}" style="${box(l, t, R - l, b - t)}"></div>` : s.dim ? '<div class="som" style="inset:0"></div>' : '';
    const extra = this.leaving ? '' : s.html?.() ?? '', target = extra.includes('class="alvo"');
    patch($('tut'), `${shade}${target && r ? extra.replace('class="alvo"', `class="alvo" style="${box(l, t, R - l, b - t)}"`) : ''}${s.hand && !this.leaving ? '<div class="mao"></div>' : ''}<div class="balao" role="dialog" aria-label="Tutorial"><div class="topo"><span>${s.n} de ${total}</span><button data-tut="pular">Pular tutorial</button></div>${target ? '' : extra}<p aria-live="polite">${this.leaving ? s.after!() : (this.missed || (this.warn && s.hand)) && s.help ? s.help /* só a demora não apaga a explicação */ : s.text()}</p>${s.ok || this.leaving === Infinity ? `<button class="bt am" data-tut="ok">${s.ok ?? 'Continuar'}</button>` : s.hand && this.warn && !this.leaving ? '<button class="bt" data-tut="mover">Mover por mim</button>' : ''}</div>`);
    this.aim = r ? [l, t, R, b] : null; this.place(r ? [l, t, R, b] : null, !!s.dim, !!s.map);
  }
  /** balão ao lado do alvo, sem cobri-lo */
  private place(r: Rect | null, center: boolean, foot: boolean) {
    const e = $('tut').querySelector<HTMLElement>('.balao')!, W = innerWidth, H = innerHeight, w = e.offsetWidth, h = e.offsetHeight, g = 14, low = H - Math.min(...['doca', 'attr'].map((i) => $(i).getBoundingClientRect().top || H)) + 10; let x = (W - w) / 2, y = center ? (H - h) / 2 : H - h - low;
    if (r && !(foot && r[3] + g < y)) {
      const under = H - low - r[3] - g >= h, over = r[1] - g - 8 >= h;
      if (under) y = r[3] + g; else if (over) y = r[1] - g - h; else if (r[0] - g - 8 >= w) { x = r[0] - g - w; y = r[1]; } else if (W - r[2] - g - 8 >= w) { x = r[2] + g; y = r[1]; } else y = r[1] > H - r[3] ? 8 : H - h - 8;
      if (under || over) x = (r[0] + r[2]) / 2 - w / 2;
    }
    e.style.transform = `translate(${Math.max(8, Math.min(W - w - 8, x)).toFixed()}px,${Math.max(8, Math.min(H - h - 8, y)).toFixed()}px)`;
  }

  /** uma avenida lenta, com nome, para mostrar as cores */
  private findStreet() {
    if (this.street >= 0) return; const u = this.ui, w = u.sim.world, g = w.graph, T = w.traffic; let best = -1, bs = -1;
    for (let l = 0; l < g.nL; l++) { const e = g.linkFwd[l]; if (g.data.cls[l] > 4 || g.data.cls[l] < 1 || g.data.nameIdx[l] < 0 || g.data.len[l] < 70 || g.data.len[l] > 400) continue; const r = T.vNow[e] / g.eVf[e], s = (1 - r) * Math.min(1, T.inflow[e] / 300) + (/^Avenida/.test(g.name(l)) ? 0.05 : 0); if (s > bs) { bs = s; best = l; } }
    this.street = best; u.state.selectedLink = -1; const [x, y] = this.mid(); u.goTo(x, y, u.mobile ? 1.1 : 1.5, 35);
  }
  private streetName() { return this.street < 0 ? 'rua acesa' : this.ui.sim.world.graph.name(this.street); }
  private mid(): [number, number] { const g = this.ui.sim.world.graph, e = g.linkFwd[this.street], p: [number, number] = [0, 0]; g.pointAt(e, g.eLen[e] / 2, p); return p; }
  private streetRect(): Rect | null { if (this.street < 0) return null; const q = this.ui.screenAt(...this.mid()); return q && [q[0] - 60, q[1] - 45, q[0] + 60, q[1] + 45]; }
}

/** Miniatura de um cruzamento: filas que reagem em segundos. É um treino à parte, não a simulação da cidade. */
class Trainer {
  private g = 15; private qa = 9; private qb = 2; private t = 0; private last = performance.now(); private peak = 9; private won = false; private c: CanvasRenderingContext2D; private box: HTMLElement;
  constructor(private done: () => void) {
    $('tut').innerHTML = `<div class="som" style="inset:0"></div><div class="balao treino" role="dialog" aria-label="Treino do semáforo"><div class="topo"><span>Treino, fora da cidade</span><button data-tut="mini:sair">Pular treino</button></div><b class="t">Tempo do semáforo</b><canvas width="600" height="300" role="img" aria-label="Cruzamento com fila na via A"></canvas><div class="ciclo"></div><p aria-live="polite"></p><div class="acao"></div></div>`; ($('tut') as any).__h = undefined;
    this.box = $('tut').querySelector('.balao')!; this.c = this.box.querySelector('canvas')!.getContext('2d')!; this.ui(); this.box.querySelector<HTMLElement>('.bt')?.focus({ preventScroll: true });
  }
  close() { this.done(); }
  act(k: string) { if (k === 'sair' || k === 'fim') return this.close(); this.g = Math.max(15, Math.min(65, this.g + +k)); this.peak = this.qa; this.ui(); }
  private ui() {
    const G = this.g; patch(this.box.querySelector<HTMLElement>('.ciclo')!, `<span style="flex:${G} 1 0;background:var(--la)"><b>A ${G} s</b></span><span style="flex:${80 - G} 1 0;background:var(--lb)"><b>B ${80 - G} s</b></span>`);
    this.box.querySelector('p')!.textContent = this.won ? 'A fila de A andou. O que A ganha, B perde. Agora faça no cruzamento de verdade.' : G < 30 ? `O sinal abre só ${G} segundos para a via A, e a fila cresce. Toque em “Mais tempo para A”.` : 'Agora olhe a fila de A diminuir.';
    patch(this.box.querySelector<HTMLElement>('.acao')!, this.won ? '<button class="bt am larga" data-tut="mini:fim">Ir para o cruzamento</button>' : `<div class="bts dois"><button class="bt${G < 30 ? ' guia' : ''}" data-tut="mini:5">Mais tempo para A</button><button class="bt lb" data-tut="mini:-5"${G <= 15 ? ' disabled' : ''}>Mais tempo para B</button></div>`);
  }
  frame() {
    this.box.style.transform = `translate(${((innerWidth - this.box.offsetWidth) / 2).toFixed()}px,${Math.max(8, (innerHeight - this.box.offsetHeight) / 2).toFixed()}px)`;
    const now = performance.now(), dt = Math.min(0.1, (now - this.last) / 1000), T = 6, S = 5; this.last = now; this.t = (this.t + dt) % T; const a = this.t < (T * this.g) / 80;
    this.qa = Math.max(0, Math.min(12, this.qa + dt * (1.1 - (a ? S : 0)))); this.qb = Math.max(0, Math.min(12, this.qb + dt * (0.7 - (a ? 0 : S))));
    if (!this.won && this.g >= 30 && this.qa < Math.max(3, this.peak - 5)) { this.won = true; this.ui(); this.box.querySelector<HTMLElement>('.bt')?.focus({ preventScroll: true }); }
    const c = this.c, car = (x: number, y: number, v: boolean, k: string) => { c.fillStyle = k; c.fillRect(x - (v ? 9 : 14), y - (v ? 14 : 9), v ? 18 : 28, v ? 28 : 18); c.fillStyle = '#1d0a30'; c.fillRect(x - (v ? 7 : 4), y - (v ? 4 : 7), v ? 14 : 8, v ? 8 : 14); };
    c.fillStyle = '#5f8442'; c.fillRect(0, 0, 600, 300); c.fillStyle = '#3d3a45'; c.fillRect(0, 118, 600, 64); c.fillRect(448, 0, 64, 300); c.fillStyle = '#c98bff'; c.fillRect(0, 114, 448, 5); c.fillRect(0, 181, 448, 5); c.fillStyle = '#4cd3f5'; c.fillRect(444, 0, 5, 118); c.fillRect(511, 0, 5, 118);
    const run = (this.t * 160) % 200; for (let i = 0; i < Math.round(this.qa); i++) car(424 - i * 35, 150, false, '#ffc72c'); for (let i = 0; i < Math.min(3, Math.round(this.qb)); i++) car(480, 94 - i * 35, true, '#ffffff');
    if (a) car(460 + run * 0.8, 150, false, '#ffc72c'); else car(480, 130 + run * 0.9, true, '#ffffff');
    for (const [x, y, on] of [[430, 86, a], [536, 90, !a]] as [number, number, boolean][]) { c.fillStyle = '#1d0a30'; c.fillRect(x - 13, y - 24, 26, 48); c.beginPath(); c.arc(x, on ? y + 11 : y - 11, 9, 0, 7); c.fillStyle = on ? '#3ddc84' : '#ff5a4a'; c.fill(); }
    c.font = '800 26px Atkinson, sans-serif'; c.fillStyle = '#ffffff'; c.fillText('A', 14, 105); c.fillText('B', 522, 34);
  }
}
