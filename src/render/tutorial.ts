import type { UI } from './ui.ts';
import { callText } from './call-text.ts';
import { COVER } from './state.ts';
import { RULES } from '../mandato/mandate-system.ts';
import { typicalPeak, type Flow } from '../mandato/traffic-log.ts';
import { $, esc, num, patch } from './ui-kit.ts';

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
  /** o mapa mostra o pico típico (7h30) em vez do agora */
  peak?: boolean;
  /** resposta certa entre as vias A e B, e o que dizer a quem errar */
  side?: () => number; wrong?: string;
}
const SEEN = 'cidade-sim:tutorial', HELP_S = 10, AFTER_MS = 1700;
const seen = (k: string) => { try { return !!localStorage.getItem(k); } catch { return false; } }, mark = (k: string) => { try { localStorage.setItem(k, '1'); } catch { /* sem armazenamento */ } };
export const tutorialSeen = () => seen(SEEN);
const chip = (c: string) => `<i class="cor" style="background:${c}"></i>`;
const box = (l: number, t: number, w: number, h: number) => `left:${l.toFixed()}px;top:${t.toFixed()}px;width:${Math.max(0, w).toFixed()}px;height:${Math.max(0, h).toFixed()}px`;

/** Tutorial jogável: uma ideia por passo, e o passo só termina quando o jogador faz a ação. Não altera regra nenhuma: usa os mesmos botões do jogo. */
export class Tutorial {
  private steps: Step[] = []; private i = -1; private t0 = 0; private warn = false; private missed = false; private leaving = 0; private aim: Rect | null = null; private lost = 0; private replay = false; private x0 = 0; private y0 = 0; private street = -1;
  constructor(private ui: UI) {}
  get on() { return this.i >= 0; }
  /** aula dentro do jogo: o replay e o tempo do sinal, na mesma lição */
  private lesson = false; private erred = false;
  /** a pergunta "qual fila é maior?" ainda está no ar: o mapa não mostra os números */
  get asking() { return this.lesson && this.i < 3 && !this.erred; }
  /** o tutorial do começo esconde o replay; a aula é sobre ele */
  get hidesReplay() { return this.on && !this.lesson; }
  /**
   * Lição do semáforo: rever a manhã, achar a pior hora na linha do tempo, dizer quem espera mais, mudar o sinal e ler a previsão. Tudo com os botões do jogo.
   */
  coach() {
    const u = this.ui, w = u.sim.world, el = (id: string): Rect | null => { const r = document.querySelector(id)?.getBoundingClientRect(); return r?.width ? [r.left, r.top, r.right, r.bottom] : null; }, ns = u.call!.nodes, green = () => { const N = w.traffic.nodes; return N.mainGreen(N.at[ns[0]]); };
    const longer = () => { const p = u.replayed?.preview; return p && u.queueOf(1) > u.queueOf(0) ? 1 : 0; }; let side = 0, g0 = green();
    this.steps = [
      { n: 1, map: true, text: () => 'Antes de mudar o sinal, veja o que aconteceu de manhã. Toque em Replay.', at: () => el('#brep'), done: () => !!u.replayed && !u.replayed.auto, help: 'O botão Replay fica ao lado do relógio.' },
      { n: 2, map: true, text: () => 'Cada barra é uma parte da manhã. Barra alta é fila grande. Arraste a linha branca até a mais alta.', enter: () => { const p = u.replayed; if (p) { p.paused = true; p.seek(p.from + (p.to - p.from) * 0.1); /* longe da borda, para o dedo pegar a linha */ } }, at: () => el('#rtrilho'), done: () => { const p = u.replayed; if (!p || u.scrubbing) return false; const top = Math.max(...p.series.filter((_, i) => p.tape.time(i) >= p.from && p.tape.time(i) <= p.to)); return p.series.some((v, i) => v >= top * 0.9 && Math.abs(p.tape.time(i) - p.t) <= 450); }, help: 'Toque na barra mais alta e vermelha.' },
      { n: 3, map: true, text: () => 'Agora olhe os carros. Qual via tem a fila maior?', enter: () => { const p = u.replayed; if (p) { p.paused = false; p.speed = 10; } }, html: () => '<div class="bts dois"><button class="bt" data-tut="lado:0">Via A</button><button class="bt lb" data-tut="lado:1">Via B</button></div>', side: longer, wrong: 'Olhe de novo: a outra fila é maior.' },
      { n: 4, panel: true, enter: () => { side = this.picked; g0 = green(); document.querySelector('#corpo .dois')?.scrollIntoView({ block: 'center' }); }, text: () => `Dê mais tempo à via ${side ? 'B' : 'A'}. O tempo que uma ganha, a outra perde.`, at: () => el(`#corpo [data-act="verde:${side ? '-5' : '5'}"]`), done: () => Math.abs(green() - g0) > 1, help: 'Toque no botão aceso.' },
      { n: 5, panel: true, enter: () => document.querySelector('#corpo .efeito')?.scrollIntoView({ block: 'start' }), text: () => 'Aqui está a previsão: antes e depois, para cada via. Mude mais um pouco até chegar à meta. Se piorar, volte como estava.', at: () => { const r = el('#corpo .efeito'), p = el('#corpo'); return r && p && [r[0], Math.max(r[1], p[1]), r[2], Math.min(r[3], p[3])]; }, ok: 'Agora é comigo' },
    ];
    this.lesson = true; document.body.classList.add('tut', 'tut-aula'); u.setSpeed(0); this.go(0);
  }
  private picked = 0;

  /** trecho citado no passo atual, ou -1 */
  get named() { return this.steps[this.i]?.names ? this.street : -1; }
  private get mandate() { return this.ui.sim.world.mandate; }

  start(replay = false) {
    if (!this.rush) typicalPeak(this.ui.sim.world.graph.nE).then((r) => { this.rush = r; }, () => { /* sem o retrato, a lição usa o agora */ });
    const u = this.ui, w = u.sim.world, call = this.mandate.open.find((c) => c.lesson === 'saude'), touch = matchMedia('(pointer: coarse)').matches; this.replay = replay || !call; this.street = -1;
    const el = (id: string): Rect | null => { const e = document.querySelector(id); if (!e) return null; const r = e.getBoundingClientRect(); return r.width ? [r.left, r.top, r.right, r.bottom] : null; };
    const pin = (): Rect | null => el(`#pins [data-act="chamado:${call?.id}"]`), bar = () => `<div class="apro"><i class="${this.mandate.s.approval < RULES.win ? 'r' : ''}" style="width:${this.mandate.s.approval}%"></i><u style="left:${RULES.win}%"><small>reelege: ${RULES.win}</small></u></div>`;
    const prices = (): Rect | null => { const L = u.offers.map((_, i) => el(`#pins [data-act="terreno:${i}"]`)).filter((r): r is Rect => !!r && r[2] > 0 && r[0] < innerWidth); return L.length ? [Math.max(8, Math.min(...L.map((r) => r[0]))), Math.min(...L.map((r) => r[1])), Math.min(innerWidth - 8, Math.max(...L.map((r) => r[2]))), Math.max(...L.map((r) => r[3]))] : null; }; let built = 0;
    const clock = u.sim.engine.clock, open: Step[] = [
      { n: 1, text: () => `Você é o prefeito de Maringá. Resolva os pedidos da cidade. Com ${RULES.win}% de aprovação no dia da eleição, você é reeleito.`, html: () => `<b class="t gran">${num(this.mandate.s.approval)}%</b>${bar()}`, ok: 'Começar', dim: true },
      { n: 2, hand: true, text: () => (touch ? 'Este é o mapa. Arraste com um dedo.' : 'Este é o mapa. Segure o botão esquerdo do mouse e arraste.'), help: 'Segure em qualquer rua e arraste.', enter: () => { this.x0 = u.vp.cx; this.y0 = u.vp.cy; }, done: () => Math.hypot(u.vp.cx - this.x0, u.vp.cy - this.y0) * u.vp.k > 60, after: () => (touch ? 'Isso! Com dois dedos, você aproxima e afasta.' : 'Isso! Com a roda do mouse, você aproxima e afasta.') },
    ];
    const build: Step[] = !call || replay ? [] : [
      { n: 3, text: () => `O bairro ${esc(callText(w, call).place)} pede saúde. Toque na etiqueta amarela.`, enter: () => u.goTo(call.x, call.y, 0.5, 45), map: true, at: pin, done: () => u.callId === call.id, help: 'A etiqueta amarela marca o pedido. Toque nela.', idle: () => u.goTo(call.x, call.y, 0.5, 45) },
      { n: 3, text: () => (u.offers.length ? `${chip(COVER.far)}Laranja: longe de uma unidade de saúde. Estes terrenos estão à venda. Escolha um.` : 'Procurando terrenos à venda…'), map: true, at: prices, done: () => u.pick >= 0, help: 'Toque em um dos preços do mapa.', idle: () => u.goTo(call.x, call.y, u.mobile ? 0.22 : 0.42, 32) },
      { n: 3, panel: true, text: () => 'Este preço é o do terreno com a obra. Compre e mande construir.', at: () => el('#pe .bt'), done: () => w.services.projects.length > 0, help: 'Toque em “Comprar e construir”.' },
      { n: 3, map: true, enter: () => { built = performance.now(); u.state.rush = 0; }, text: () => `Obra em andamento. No jogo ela leva 1 dia; aqui, alguns segundos.`, done: () => { const p = (performance.now() - built - 1000) / 4500; u.state.rush = Math.max(0, Math.min(1, p)); if (p < 1) return false; for (const o of w.services.projects) w.services.finishWork(o, u.sim.engine.ctx); u.state.rush = -1; u.sound.play('pronta'); return true; } },
      { n: 3, map: true, text: () => `Obra pronta! Esta é a nova UBS do bairro ${esc(callText(w, call).place)}.`, ok: 'Continuar' },
      { n: 3, enter: () => u.leave(), text: () => `${chip(COVER.near)}Ficou azul: agora ${num(call.now * 100)}% dos moradores daqui vão a pé a uma unidade de saúde. A aprovação subiu.`, html: () => `<b class="t gran">${num(this.mandate.s.approval - this.mandate.gain(call))}% → ${num(this.mandate.s.approval)}%</b>${bar()}`, ok: 'Continuar' },
    ];
    const time: Step[] = [
      { n: 4, text: () => 'O jogo está parado. Toque em 60× para o tempo andar.', enter: () => { u.setSpeed(0); u.act('camada:trafego'); u.close(); this.findStreet(); }, map: true, at: () => el('#vel [data-act="vel:60"]'), done: () => !clock.paused, help: 'Toque no 60×, aceso lá em cima.' },
      { n: 4, text: () => 'Olhe os carros e o relógio. Agora toque em pausar.', map: true, at: () => el('#vel [data-act="vel:0"]'), done: () => clock.paused, idle: () => u.setSpeed(0) },
      { n: 5, text: () => `${u.sample ? 'Este é o pico da manhã, às 7h30. ' : ''}As cores mostram o trânsito: verde anda, laranja vai devagar, vermelho quase para. Toque na ${esc(this.streetName())}.`, peak: true, enter: () => this.findStreet(), names: true, html: () => '<button class="alvo" data-tut="rua" aria-label="Tocar na rua acesa"></button>', map: true, at: () => this.streetRect(), done: () => u.state.selectedLink === this.street && this.street >= 0, help: 'Toque dentro do quadro aceso.' },
      { n: 5, panel: true, peak: true, enter: () => { u.state.selectedLink = this.street; u.openPanel('via'); }, at: () => el('#corpo .gr'), text: () => 'Este painel abre em qualquer rua que você tocar. Ele compara a velocidade dos carros com a da rua livre.', ok: 'Continuar' },
    ];
    const next = () => this.mandate.open.find((c) => c !== call), last: Step[] = replay || !call ? [] : [
      { n: 6, panel: true, text: () => 'Chegou outro pedido. Cada pedido novo ensina uma ferramenta. Toque nele para ver o lugar.', enter: () => { const c = next(); u.state.selectedLink = -1; u.openPanel('chamados'); if (!c) return this.end(); u.goTo(c.x, c.y, 0.5, 45); document.querySelector('.cham.aberto')?.scrollIntoView({ block: 'end' }); }, at: () => { const r = el('.cham.aberto'), p = el('#painel'); return r && p && [r[0], Math.max(r[1], p[1]), r[2], Math.min(r[3], p[3] - 8)]; }, done: () => !!u.callId && u.callId === next()?.id, help: 'Toque no cartão branco aceso.' },
    ];
    this.steps = [...open, ...build, ...time, ...last]; if (replay || !call) this.steps.forEach((s) => { if (s.n > 3) s.n--; });
    document.body.classList.add('tut'); u.setSpeed(0); u.close(); this.go(0);
  }
  private go(i: number) { this.i = i; this.t0 = performance.now(); this.warn = this.missed = this.erred = false; this.leaving = 0; const s = this.steps[i]; this.ui.sample = s?.peak ? this.rush : null; if (!s) return this.end(); document.body.classList.toggle('tut-painel', !!s.panel); document.body.classList.toggle('tut-mapa', !!s.hand); document.body.classList.toggle('aula-1', this.lesson && i === 0); s.enter?.(); this.frame(); $('tut').querySelector<HTMLElement>('.bt')?.focus({ preventScroll: true }); }
  private clear() { document.body.classList.remove('tut', 'tut-painel', 'tut-mapa', 'tut-aula', 'aula-1'); const e = $('tut'); e.innerHTML = ''; (e as any).__h = undefined; }
  /** acabou ou foi pulado: o jogo segue do ponto em que está */
  end(skipped = false) {
    if (this.i < 0) return; this.i = -1; this.ui.sample = null; if (this.lesson) { this.lesson = false; $('corpo').scrollTop = 0; this.mandate.s.coached = true; this.clear(); this.ui.sim.engine.clock.paused = true; return; } this.ui.state.rush = -1; mark(SEEN); this.clear(); const u = this.ui; u.setSpeed(0);
    if (skipped || this.replay) { u.state.selectedLink = -1; u.act('camada:trafego'); u.openPanel('chamados'); const c = this.mandate.open[0]; if (c && !this.replay) u.goTo(c.x, c.y, 0.5, 45); }
  }
  act(k: string) {
    if (k === 'pular') return this.end(true); if (k === 'ok') return this.go(this.i + 1);
    if (k.startsWith('lado:')) { const s = this.steps[this.i]; if (s?.side && s.side() !== +k.slice(5)) { this.erred = true; return; } this.picked = +k.slice(5); return this.go(this.i + 1); }
    if (k === 'fora') { this.warn = this.missed = true; return; }
    if (k === 'mover') { const v = this.ui.vp; this.ui.goTo(v.cx + 120 / v.k, v.cy, v.k, 45); return; }
    if (k === 'rua') this.ui.state.selectedLink = this.street;
  }
  /** durante o tutorial, só valem o alvo aceso, o balão e os créditos; o resto do mapa ainda se arrasta */
  allows(e: MouseEvent) { const a = this.aim, t = e.target as Element; return !!t.closest?.('#tut,#attr') || (!!a && (e.detail === 0 ? !t.closest('#doca') : e.clientX >= a[0] && e.clientX <= a[2] && e.clientY >= a[1] && e.clientY <= a[3])); }
  /** a cada quadro: confere se a ação foi feita e reposiciona o alvo, porque o mapa se move */
  frame() {
    const s = this.steps[this.i]; if (!s) return; const now = performance.now();
    if (!this.leaving && s.done?.()) { if (!s.after) return this.go(this.i + 1); this.leaving = s.n > 3 ? Infinity : now + AFTER_MS; /* texto com números espera o jogador */ }
    if (this.leaving && now > this.leaving) return this.go(this.i + 1);
    const late = !this.leaving && !s.ok && now - this.t0 > HELP_S * 1000; if (late && !this.warn) { this.warn = true; s.idle?.(); }
    const W = innerWidth, H = innerHeight, r = this.leaving ? null : s.at?.() ?? null, p = 7, [l, t, R, b] = r ? [r[0] - p, r[1] - p, r[2] + p, r[3] + p] : [0, 0, 0, 0], total = this.steps.at(-1)!.n;
    // o jogador arrastou o alvo para fora da tela: o mapa volta sozinho
    if (s.n === 3 && s.idle && r && (R < 30 || l > W - 30 || b < 110 || t > H - 200)) { this.lost ||= now; if (now - this.lost > 2500) { this.lost = 0; s.idle(); } } else this.lost = 0;
    const shade = r ? [[0, 0, W, t], [0, b, W, H - b], [0, t, l, b - t], [R, t, W - R, b - t]].map(([x, y, w, h]) => `<div class="som${s.map ? ' leve' : ''}" data-tut="fora" style="${box(x, y, w, h)}"></div>`).join('') + `<div class="aro${this.warn ? ' chama' : ''}" style="${box(l, t, R - l, b - t)}"></div>` : s.dim ? '<div class="som" style="inset:0"></div>' : '';
    const extra = this.leaving ? '' : s.html?.() ?? '', target = extra.includes('class="alvo"');
    patch($('tut'), `${shade}${target && r ? extra.replace('class="alvo"', `class="alvo" style="${box(l, t, R - l, b - t)}"`) : ''}${s.hand && !this.leaving ? '<div class="mao"></div>' : ''}<div class="balao" role="dialog" aria-label="Tutorial"><div class="topo"><span>${s.n} de ${total}</span><button data-tut="pular">Pular tutorial</button></div>${target || s.side ? '' : extra}<p aria-live="polite">${this.leaving ? s.after!() : this.erred ? s.wrong! : (this.missed || (this.warn && s.hand)) && s.help ? s.help /* só a demora não apaga a explicação */ : s.text()}</p>${s.side ? extra : ''}${s.ok || this.leaving === Infinity ? `<button class="bt am" data-tut="ok">${s.ok ?? 'Continuar'}</button>` : s.hand && this.warn && !this.leaving ? '<button class="bt" data-tut="mover">Mover por mim</button>' : ''}</div>`);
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
  private rush: { t: number; flow: Flow } | null = null;
  private findStreet() {
    if (this.street >= 0) return; const u = this.ui, w = u.sim.world, g = w.graph, T = w.traffic, P = this.rush?.flow; let best = -1, bs = -1;
    for (let l = 0; l < g.nL; l++) { const e = g.linkFwd[l]; if (g.data.cls[l] > 4 || g.data.cls[l] < 1 || g.data.nameIdx[l] < 0 || g.data.len[l] < 70 || g.data.len[l] > 400) continue; const r = P ? 1 - P.jam[e] : T.vNow[e] / g.eVf[e], s = (1 - r) * Math.min(1, (P ?? T).inflow[e] / 300) + (/^Avenida/.test(g.name(l)) ? 0.05 : 0); if (s > bs) { bs = s; best = l; } }
    this.street = best; u.state.selectedLink = -1; const [x, y] = this.mid(); u.goTo(x, y, u.mobile ? 1.1 : 1.5, 35);
  }
  private streetName() { return this.street < 0 ? 'rua acesa' : this.ui.sim.world.graph.name(this.street); }
  private mid(): [number, number] { const g = this.ui.sim.world.graph, e = g.linkFwd[this.street], p: [number, number] = [0, 0]; g.pointAt(e, g.eLen[e] / 2, p); return p; }
  private streetRect(): Rect | null { if (this.street < 0) return null; const q = this.ui.screenAt(...this.mid()); return q && [q[0] - 60, q[1] - 45, q[0] + 60, q[1] + 45]; }
}
