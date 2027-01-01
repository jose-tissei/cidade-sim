import type { Simulation } from '../sim/create.ts';
import type { Interventions } from '../sim/interventions.ts';
import { sidesOf, type RenderState } from './state.ts';
import { busRows, callText, figures, LESSON_TEXT, measured, progress, secs } from './call-text.ts';
import type { Offer } from '../render3d/sites.ts';
import type { ColorMode } from '../render3d/buildings-mesh.ts';
import { SERVICE_LABEL } from '../servicos/services-system.ts';
import { JAM_M } from '../trafego/traffic-system.ts';
import { CYCLE_S } from '../trafego/intersections.ts';
import { near, outlook, spread, verdict } from '../trafego/previsao.ts';
import type { Replay } from './replay.ts';
import type { Flow } from '../mandato/traffic-log.ts';
import { upstream } from '../trafego/previa.ts';
import { diaryOf } from '../mandato/diary.ts';
import { inBairro } from './labels.ts';
import { GEOM_SRC, HEIGHT_SRC, USES, ringArea, type BuildingCell, type BuildingStore } from '../predios/store.ts';
import { FISCAL } from '../economia/params.ts';
import { RULES, type Call } from '../mandato/mandate-system.ts';
import { END } from './ui.ts';
import { arrow, bar, big, btn, esc, icon, kv, lamp, line, money, num, pct, sec } from './ui-kit.ts';

export type Panel = 'cruz' | 'pedido' | 'via' | 'bairro' | 'predio' | 'linha' | 'chamados' | 'obras' | 'balanco' | 'transito' | 'onibus' | 'contas' | 'servicos' | 'demanda' | 'terreno' | 'menu';
/** o que os painéis leem da interface */
export interface PanelView {
  readonly sim: Simulation; readonly iv: Interventions; readonly state: RenderState; readonly panel: Panel | null; readonly mobile: boolean;
  readonly building: { cell: BuildingCell; b: number } | null; readonly store: BuildingStore; readonly lots: BuildingStore; readonly lineId: number; readonly bcolor: ColorMode; readonly log: string[];
  /** painel de cruzamento: detalhes abertos; quantas dicas já pediu; chamado em foco */
  readonly more: boolean; /** histórico inteiro aberto */ readonly allMoves: boolean; readonly tip: number; readonly callId: number;
  /** cruzamento que uma mudança neste trecho afeta */
  junction(link: number): number[];
  /** trechos que a obra de faixa muda junto com este */
  stretch(link: number): number[];
  /** espera de cada grupo de chegadas na manhã gravada, na mesma conta do "antes e depois" */
  waits(nodes: number[], groups: number[][], base: number): number[];
  /** retrato do pico típico no lugar do agora (lição das cores) */
  readonly sample: { t: number; flow: Flow } | null;
  /** replay no ar, com o cruzamento simulado de novo */
  readonly replayed: Replay | null;
  /** bairro escolhido na camada dos bairros */
  readonly bairro: number;
  /** alunos que o terreno `i` à venda receberia da escola do chamado */
  pupils(i: number): { mine: number; walk: number };
  /** terrenos à venda, o escolhido (−1 = nenhum) e o tipo de unidade */
  readonly offers: Offer[]; readonly pick: number; readonly offerType: number; readonly searching: boolean; readonly sound: { on: boolean };
  /** instante da simulação em palavras: "amanhã, 6h45" */
  at(t: number): string;
  kmh(link: number): number;
  /** próxima medida entre os chamados abertos: até quando pular (s) e o texto do botão */
  readonly nextStop: [number, string] | null;
  /** idem, de um chamado só */
  skipTo(c: Call): [number, string];
}
/** [cabeçalho, corpo, pé] em HTML; o pé fica fora da área que rola; quem chama aplica com `patch`, sem recriar o que não mudou */
type Body = [string, string, string?];

const WEEK = ['seg', 'ter', 'qua', 'qui', 'sex', 'sáb', 'dom'];
const ROAD_KIND = ['Via expressa', 'Rodovia', 'Avenida principal', 'Avenida', 'Via coletora', 'Rua', 'Rua residencial', 'Rua compartilhada'];
const TABS: Record<string, [Panel, string][]> = { mandato: [['chamados', 'Chamados'], ['obras', 'Obras'], ['balanco', 'Balanço']], cidade: [['transito', 'Trânsito'], ['onibus', 'Ônibus'], ['contas', 'Contas'], ['servicos', 'Serviços'], ['demanda', 'Demanda']] };
export const tabsOf = (p: Panel | null) => Object.keys(TABS).find((k) => TABS[k].some((t) => t[0] === p));

const X = `<button id="fechar" data-act="fechar" aria-label="Fechar painel">${icon('x', 22)}</button>`;
const head = (sup: string, title: string, fit = false) => `<span class="sit">${sup}</span><span class="t${fit ? ' aj' : ''}">${title}</span>${X}`;
const KIND = /^(Avenida|Rua|Rodovia|Praça|Travessa|Alameda|Contorno|Viaduto|Estrada) (.+)$/;
/** nome de via em duas linhas: o tipo pequeno, o nome grande */
const street = (n: string, tag = '') => { const m = KIND.exec(n); return `<span class="rua"><small>${tag}${m ? m[1] : 'Via'}</small><span class="t aj">${esc(m ? m[2] : n)}</span></span>`; };
const short = (n: string) => esc(KIND.exec(n)?.[2] ?? n);
const sign = (v: number) => (v > 0 ? '+' : '') + num(v);
const tabs = (v: PanelView) => { const g = tabsOf(v.panel); return g ? `<div class="abas" role="tablist">${TABS[g].map(([i, n]) => `<button class="peca" role="tab" data-act="aba:${i}" aria-selected="${i === v.panel}">${n}</button>`).join('')}</div>` : ''; };
const heading = (v: PanelView, e: number) => { const g = v.sim.world.graph; return Math.round(Math.atan2(g.nodeY[g.eTo[e]] - g.nodeY[g.eFrom[e]], g.nodeX[g.eTo[e]] - g.nodeX[g.eFrom[e]]) * 8) / 8; };

export function panelBody(v: PanelView): Body {
  switch (v.panel) {
    case 'cruz': return junction(v); case 'pedido': return request(v); case 'via': return road(v); case 'bairro': return hood(v); case 'predio': return building(v); case 'linha': return busLine(v);
    case 'chamados': return calls(v); case 'obras': return works(v); case 'balanco': return [head('Início e agora', 'Balanço'), tabs(v) + compareTable(v) + `<div class="bts">${btn('cartao', 'Baixar cartão')}</div>`];
    case 'transito': return traffic(v); case 'onibus': return buses(v); case 'contas': return finances(v); case 'servicos': return services(v); case 'demanda': return demand(v); case 'terreno': return [head(SERVICE_LABEL[v.offerType], 'Terrenos à venda'), plots(v), buyFoot(v)];
    default: return menu(v);
  }
}

// ---------------- mapa ----------------
const badge = (k: number) => `<i class="lado l${k}">${k ? 'B' : 'A'}</i>`;
const daysLeft = (v: PanelView, c: Call) => { const d = c.due - v.sim.engine.clock.day; return d <= 1 ? 'último dia' : `faltam ${d} dias`; };
/** a mecânica nova, numa ideia só; na segunda etapa da partida guiada, o que está em jogo */
const lesson = (v: PanelView, c: Call | undefined) => (c && !c.lesson && v.sim.world.mandate.rules.weeks ? `<div class="licao"><i>${RULES.vote} pontos</i><b class="t">Vale voto</b><p>Resolvido no prazo, soma ${RULES.vote} de aprovação. Se vencer, tira ${RULES.vote}.</p></div>` : c?.lesson ? `<div class="licao"><i>Novo</i><b class="t">${LESSON_TEXT[c.lesson][0]}</b><p>${LESSON_TEXT[c.lesson][1]}</p></div>` : '');
/** ainda cabem faixas nas chegadas de um pedido que se resolve com faixas */
const room = (v: PanelView, c: Call) => { const { graph: g, traffic: T } = v.sim.world; return !!c.fix?.endsWith('faixas') && c.link === undefined && T.nodes.entering(c.nodes).some((e) => g.eLanes[g.linkFwd[g.eLink[e]]] < v.iv.maxLanes(g.eLink[e])); };
/** pedidos que dependem do jogador: sem obra, ou com obra que não bastou e ainda dá para completar */
export const waiting = (v: PanelView) => { const M = v.sim.world.mandate; return M.open.filter((c) => !M.acted(c) || (M.short(c) && room(v, c))); };
/** o que fazer agora: ver o resultado do que acabou de fazer; atender outro pedido; ir à eleição */
function nextUp(v: PanelView, c?: Call, cls = 'larga guia'): string {
  const M = v.sim.world.mandate, todo = waiting(v).find((x) => x !== c), mine = c?.status === 'aberto' && M.acted(c), other = (k: string) => btn(`chamado:${todo!.id}`, 'Próximo pedido', k);
  if (mine) return btn(`pular:${c!.id}`, v.skipTo(c!)[1], cls) + (todo ? other('larga sec') : '');
  return todo && c ? other(cls) : todo ? '' : v.nextStop ? btn('pular', v.nextStop[1], cls) : M.canVote ? btn('eleicao', 'Ir para a eleição', 'larga guia') : '';
}
/** cabeçalho de resultado de um chamado encerrado */
const ended = (v: PanelView, c: Call) => { const M = v.sim.world.mandate, ok = c.status === 'resolvido', [was, now, goal] = figures(c); return big(now, '', ok ? 'Pedido resolvido' : 'Prazo vencido', `Antes: ${was}. Meta: ${goal}.<br><b class="meta">${ok ? `+${M.gain(c)} de aprovação` : M.loss(c) ? `−${M.loss(c)} de aprovação` : 'Não tira pontos'}</b>`); };
/** dicas em até três passos, uma por toque */
const tips = (v: PanelView, hints: string[]) => (v.tip ? `<ol class="dicas">${hints.slice(0, v.tip).map((h) => `<li>${h}</li>`).join('')}</ol>` : '') + (v.tip < hints.length ? `<button class="mais" data-act="dica">${v.tip ? 'Outra dica' : 'Quero uma dica'}</button>` : '');

/** a obra mais recente aqui já passou por uma manhã inteira? */
const judged = (v: PanelView, ns: number[]) => { const k = v.sim.world.mandate.s.works.filter((k) => k.nodes.some((n) => ns.includes(n))).at(-1); return !!k && (k.seen.length > 0 || k.done); };
/** Melhorou ou piorou? O resultado oficial, se já saiu; antes disso, a previsão com os carros da última manhã gravada. [html, veredito, chega à meta] */
function outcome(v: PanelView, ns: number[], c?: Call): [string, -1 | 0 | 1, boolean] | null {
  const w = v.sim.world, o = v.iv.origin(ns); if (!o || !v.iv.changed(o)) return null; const back = v.iv.refund(o), S = sidesOf(w, ns), goal = c?.goal ?? 0, P = o.probe; let s1 = (x: number) => secs(x, goal || x);
  const undo = (bad: boolean) => `<div class="bts">${btn('volta', `Voltar como estava${back ? ` (devolve ${money(back)})` : ''}`, `larga ${bad ? 'guia' : 'sec'}`)}</div>`, real = !!c?.seen.length && judged(v, ns);
  if (!real && !P) return [`<div class="efeito igual"><b class="t">Mudança feita</b><p>Aqui ainda não há uma manhã gravada para prever o efeito. Compare depois das 9h.</p></div>${undo(false)}`, 0, false];
  const O = P ? outlook(w, P, S.map((z) => z.edges), c?.base) : null, was = real ? c!.base : O!.all.was, now = real ? c!.now : O!.all.now, d = verdict({ was, now }), Z = real || !P ? null : spread(w, P), lo = now * (Z?.[0] ?? 1), hi = now * (Z?.[1] ?? 1), ok = !!c && hi <= goal, close = !!c && !real && !Z && d < 0 && near(now, goal); if (close && s1(now) === s1(goal)) s1 = (x) => `${num(x, 1)} s`; // 26,3 contra 26,0, e não "26 contra 26"
  const n = diaryOf(w.mandate.s.diary, ns)?.entries.filter((e) => e.kind === 'mudou').length ?? 0, link = n > 1 ? ` <button class="elo" data-act="hist">Ver suas ${n} mudanças</button>` : '';
  const R = O && !real ? O.sides : [], hurt = d < 0 ? R.findIndex((r) => verdict(r) > 0 && r.now - r.was > 5) : -1;
  return [`<div class="efeito ${d < 0 ? 'bom' : d > 0 ? 'ruim' : 'igual'}"><b class="t">${d < 0 ? '▼ Melhorou' : d > 0 ? '▲ Piorou' : '= Quase igual'}</b>${c ? `<p class="alvo ${ok ? 'sim' : ''}">${!ok && Z && lo <= goal ? 'Pode chegar à meta' : ok ? (real ? 'Na meta' : 'Deve chegar à meta') : real ? 'Fora da meta' : close ? 'Perto: pode chegar à meta' : 'Ainda não chega à meta'}: ${s1(goal)}</p>` : ''}<p class="fr">Cada carro ${real ? 'esperou' : 'deve esperar'} ${Z ? `de <b>${s1(lo).replace(' s', '')} a ${s1(hi)}</b>` : `${real ? '' : 'cerca de '}<b>${s1(now)}</b>`}. Antes: ${s1(was)}.${link}</p>
    ${R.length > 1 ? `<table>${R.map((r, i) => `<tr><td>${badge(i)}${short(S[i].name)}</td><td>${s1(r.was)}</td><td>→</td><td class="${['bom', '', 'ruim'][verdict(r) + 1]}">${Z ? '~' : ''}${s1(r.now)}</td></tr>`).join('')}</table>` : ''}${hurt >= 0 ? `<p>No total melhorou, mas ${badge(hurt)} espera mais.</p>` : ''}
    <p class="nota">${real ? 'Resultado oficial da última manhã.' : `Previsão aproximada, com os mesmos carros da manhã.${close ? ' Você pode esperar o resultado ou tentar baixar mais.' : ''}${Z ? ' Pôr ou tirar semáforo muda o caminho dos motoristas, por isso a faixa é larga.' : ''}${c ? ' O resultado oficial sai às 9h.' : ''}`}</p></div>${c && real && ok ? '' : undo(d > 0)}`, d, ok];
}

/** cada mudança do jogador aqui, da mais nova para a mais antiga, com a espera antes e depois dela, e as manhãs medidas */
function moves(v: PanelView, ns: number[], goal = 0): string {
  const d = diaryOf(v.sim.world.mandate.s.diary, ns); if (!d?.entries.length) return ''; const s1 = (x: number) => secs(x, goal || x), L = d.entries, M = L.filter((e) => e.kind === 'mudou'), SHOW = 3;
  const time = (t: number) => `${WEEK[Math.floor(t / 86400) % 7]}, dia ${Math.floor(t / 86400) + 1}, ${Math.floor((t % 86400) / 3600)}h${String(Math.floor((t % 3600) / 60)).padStart(2, '0')}`, tone = (was: number, now: number) => ['bom', '', 'ruim'][verdict({ was, now }) + 1];
  let n = M.length, rows = L.slice().reverse().map((e, i, R) => {
    if (e.kind === 'manha') { const m = R.slice(i + 1).find((x) => x.kind === 'mudou'), p = m?.kind === 'mudou' && m.now && R.slice(i + 1).indexOf(m) === 0 ? (m.range ? `previsto: ${s1(m.range[0]).replace(' s', '')} a ${s1(m.range[1])}` : `previsto: cerca de ${s1(m.now.all)}`) : ''; return `<li class="medida"><i>✓</i><div><b>Resultado oficial: ${s1(e.real)}</b><small>${time(e.t)}${p ? `. ${p[0].toUpperCase()}${p.slice(1)}` : ''}</small></div></li>`; }
    const k = n--, { was, now } = e;
    return `<li class="${was && now ? tone(was.all, now.all) : ''}"><i>${k}</i><div><b>${esc(e.title)}</b><small>${time(e.t)}${e.cost > 0 ? `, custou ${money(e.cost)}` : e.cost < 0 ? `, devolveu ${money(-e.cost)}` : ''}</small>${was && now ? `<span class="ad">Espera ${s1(was.all)} → <b class="${tone(was.all, now.all)}">${e.range ? `${s1(e.range[0]).replace(' s', '')} a ${s1(e.range[1])}` : s1(now.all)}</b></span>${now.sides.length > 1 ? `<span class="vias">${now.sides.map((x, j) => `<span>${badge(j)}${s1(was.sides[j])} → <b class="${tone(was.sides[j], x)}">${e.range ? '~' : ''}${s1(x)}</b></span>`).join('')}</span>` : ''}` : '<small>Sem manhã gravada para prever o efeito.</small>'}</div></li>`;
  });
  const all = rows.length; if (!v.allMoves) rows = rows.slice(0, SHOW);
  return `<h3 class="t" id="hist">Suas mudanças aqui</h3><p class="nota">A mais nova em cima. Cada uma compara com a situação logo antes dela.</p><ol class="hist">${rows.join('')}</ol>${all > SHOW ? `<button class="mais" data-act="todas" aria-expanded="${v.allMoves}">${v.allMoves ? 'Mostrar só as últimas' : `Ver o histórico todo (${all})`}</button>` : ''}`;
}

/** de onde vem quem segue para leste, norte, oeste, sul */
const FROM = ['do oeste', 'do sul', 'do leste', 'do norte'];
/** o cruzamento em linguagem de quem dirige: quem espera, quanto, e o que dá para mudar */
function junction(v: PanelView): Body {
  const ns = v.state.selectedNodes, { world: w, engine } = v.sim, g = w.graph, T = w.traffic, N = T.nodes, s = N.at[ns[0]], on = s >= 0, S = sidesOf(w, ns), E = S.flatMap((x) => x.edges), M = w.mandate, can = (t: Parameters<typeof M.can>[0]) => M.can(t);
  const last = M.s.calls.filter((c) => c.nodes.some((n) => ns.includes(n))).at(-1), c = last?.status === 'aberto' ? last : undefined, x = c && callText(w, c), F = c?.fix ?? '', done = !!c && M.acted(c), asks = c?.link !== undefined || F.endsWith('faixas'), more = !!c && !c.lesson && room(v, c) && (v.tip > 2 || M.short(c));
  const cab = `<span class="sit">${c ? `Chamado de trânsito · ${daysLeft(v, c)}` : !on ? 'Sem semáforo' : 'Com semáforo'}</span><span class="ruas">${S.map((z, k) => street(z.name, badge(k))).join('')}</span>${X}`;
  const now = T.meanWait(E), y = T.meanWait(E, 1), eff = last && !c ? null : outcome(v, ns, c), won = !!eff?.[2];
  let h = (done || eff ? '' : lesson(v, c)) + S.map((z, k) => (z.also.length ? `<p class="tambem">${badge(k)} do outro lado: ${esc(z.also.join(', '))}</p>` : '')).join('');
  // quem vai mexer de novo no tempo do sinal toca no mesmo botão, no alto, com o efeito logo abaixo
  const over = !c && last?.id === v.callId; // pedido encerrado: só o resultado
  const timer = () => {
    if (!on || S.length < 2 || !can('green') || over || (c?.lesson === 'faixas' && !v.more)) return ''; // na lição da faixa, só a rua importa
    const G = N.mainGreen(s), [lo, hi] = N.greenRange(s), B = CYCLE_S - 10 - G, top = G >= hi - 0.01, low = G <= lo + 0.01;
    return `${eff ? '' : '<h3 class="t">Tempo de sinal aberto</h3>'}<div class="ciclo"><span style="flex:${Math.round(G)} 1 0;background:var(--la)"><b>A ${num(G)} s</b></span><span style="flex:${Math.round(B)} 1 0;background:var(--lb)"><b>B ${num(B)} s</b></span></div>
      <div class="bts dois">${btn('verde:5', 'Mais tempo para A', '', top)}${btn('verde:-5', 'Mais tempo para B', 'lb', low)}</div>
      <p class="seg">${top ? 'A já tem o máximo. B precisa de pelo menos 15 s.' : low ? 'B já tem o máximo. A precisa de pelo menos 15 s.' : !N.manual[s] ? 'No automático: o sinal se ajusta sozinho ao movimento. Se você mexer, o tempo fica fixo.' : eff ? '' : `Você fixou este tempo. A cada ${CYCLE_S} segundos, as duas vias se revezam. O tempo que uma ganha, a outra perde.`}</p>`;
  };
  if (eff) h += timer() + eff[0] + (won && c && c.need > 1 && c.seen.length ? '<p class="dica">Falta mais uma manhã assim.</p>' : '');
  else if (c) h += big(num(done && c.seen.length ? c.now : c.base, c.goal < 15 ? 1 : 0), 's', 'parado, em média, das 7h às 9h', `<b class="meta">Meta: ${secs(c.goal, c.goal)}</b>${c.need > 1 ? 'por dois dias úteis seguidos' : ''}`);
  else if (last) h += ended(v, last);
  else h += big(num(now), 's', 'parado, em média, agora', Number.isNaN(y) ? '' : `Ontem, neste horário: ${sec(y)}`);
  const past = moves(v, ns, c?.goal ?? last?.goal); if (eff) h += past;
  // quem esperou mais na última manhã: é o que permite decidir sem pedir dica
  const Q = c && !eff ? v.waits(ns, S.map((z) => z.edges), c.base) : []; if (Q.length > 1 && Q.every((q) => !Number.isNaN(q))) h += `<h3 class="t">Quem esperou na última manhã</h3>${S.map((z, k) => kv(`${badge(k)}${short(z.name)}`, sec(Q[k]))).join('')}`;
  const main = asks || F.endsWith('faixas');
  if (!eff) h += timer() + past;
  const put = !on && can('signal') ? `<div class="bts">${btn('sinal:1', `Instalar semáforo por ${money(FISCAL.signalBuild)}`, `larga${c?.lesson === 'instalar' ? ' guia' : ''}`)}</div>` : ''; if (!asks) h += put;
  // alargar: na lição, a obra é feita na própria rua; nos demais, há também um atalho aqui
  const from = (e: number) => FROM[Math.round(heading(v, e) / (Math.PI / 2) + 4) % 4];
  const widen = (L: number[]) => L.map((l) => {
    const n = g.eLanes[g.linkFwd[l]], full = n >= v.iv.maxLanes(l), k = S.findIndex((z) => z.edges.some((e) => g.eLink[e] === l)), I = E.filter((e) => g.eLink[e] === l), m = c && !eff ? v.waits(ns, [I], c.base)[0] : NaN;
    return `<div class="passo"><span><b>${badge(Math.max(0, k))}${short(g.name(l))}${I.length === 1 ? `, vindo ${from(I[0])}` : ''}</b>${Number.isNaN(m) ? '' : `<small>na última manhã, esperou ${sec(m)}</small>`}<small>${full ? `${n} ${n > 1 ? 'faixas' : 'faixa'} por sentido; não cabe outra` : `de ${n} para ${n + 1} faixas por ${money(v.iv.lanesCost(l, n + 1))}`}</small></span>${btn(`alarga:${l}`, '+1 faixa', more && !full ? 'guia' : '', full)}</div>`;
  }).join('');
  const lanes = can('lanes') && c?.link === undefined ? [...new Set(E.map((e) => g.eLink[e]))] : null;
  if (c?.link !== undefined) h += `<h3 class="t">Faixas de quem chega</h3>${E.map((e) => { const n = g.eLanes[e], U = upstream(w, e, 260).slice(1), b = U.find((x) => g.eLanes[x] !== n), N = (x: number) => `${x} ${x > 1 ? 'faixas' : 'faixa'}`; return `<button class="apr" data-act="trecho:${g.eLink[e]}"><span></span>${arrow(heading(v, e))}<span>${badge(Math.max(0, S.findIndex((z) => z.edges.includes(e))))}${short(g.name(g.eLink[e]))}<small>${b === undefined ? `${N(n)} até a esquina` : `vem com ${N(g.eLanes[b])} e chega com ${N(n)}`}</small></span><b>${n}</b></button>`; }).join('')}<p>${done ? '' : 'Toque na rua, no mapa ou aqui, para ver e mudar as faixas dela.'}</p>`;
  if (lanes && main && !over) h += `<h3 class="t">Abrir mais uma faixa</h3><p class="nota">Em caixa: ${money(w.econ.budget.balance)}</p>${widen(lanes)}`;
  const off = on && can('unsignal') && !(M.rules.days && v.iv.needsSignal(ns)) ? btn('sinal:0', `Retirar o semáforo (${money(FISCAL.signalRemove)})`, 'perigo') : '';
  if (off && F.startsWith('sinal')) h += `<div class="bts">${off}</div>`;
  // depois de mexer, as dicas partem do que já foi feito
  const next = !on ? x?.hints : can('green') ? ['Dê um toque a mais para A. A espera média caiu ou subiu?', 'Se subiu, tente para B. Fique com o menor número.', c && room(v, c) && can('lanes') ? 'Chegou no menor número e não deu? Falta espaço: abra uma faixa.' : 'Perto da meta, vale esperar a manhã: a previsão é aproximada.'] : ['Agora é esperar: o resultado oficial sai às 9h.'];
  if (c && !won) h += tips(v, (eff ? next : x!.hints) ?? []);
  if (c?.lesson === 'verde') h += '<p class="nota">O tempo inicial deste sinal foi criado para a lição. A rua e o movimento seguem a simulação.</p>';
  // detalhes
  h += `<button class="mais" data-act="mais" aria-expanded="${v.more}">${v.more ? 'Menos opções' : 'Mais opções'}</button>`;
  if (v.more) {
    const t = T.shownTime(engine.clock.t, engine.lead), R = v.replayed?.preview ? v.replayed : null; // com o replay no ar, a lista conta os mesmos carros do mapa
    h += `<h3 class="t">Quem chega ${R ? 'no replay' : 'agora'}</h3>` + S.flatMap((z, k) => z.edges.map((e) => { const q = R ? R.preview!.queue([e]) : T.queued[e]; return `<button class="apr" data-act="trecho:${g.eLink[e]}">${lamp(on ? N.light(e, t) : N.yields(e) ? 'cede' : 'pref')}${arrow(heading(v, e))}<span>${badge(k)}${esc(g.name(g.eLink[e]))}<small>${num((R ? R.flow : T).inflow[e])} carros por hora, ${q >= 1 ? `fila de ${num(q)}${!R && T.spill[e] > 30 ? ', travada adiante' : ''}` : 'sem fila'}</small></span><b>${sec((R ? R.flow : T).wait[e])}</b></button>`; })).join('');
    if (lanes && !main) h += `<h3 class="t">Abrir mais uma faixa</h3><p class="nota">Em caixa: ${money(w.econ.budget.balance)}</p>${widen(lanes)}`;
    if (asks) h += put;
    if (on) h += `<div class="bts">${can('green') ? btn('verde:auto', 'Deixar no automático', 'sec', !N.manual[s]) : ''}${F.startsWith('sinal') ? '' : off}</div>`;
  }
  return [cab, h, (c ? done : last && last.id === v.callId) ? nextUp(v, last, c && !won ? 'larga sec' : undefined) : ''];
}
/** terrenos à venda: o que há em cada um, quem ele atende e quanto custa com a obra */
const plots = (v: PanelView, c?: Call) => {
  if (v.searching) return '<p class="dica">Procurando terrenos à venda…</p>'; const B = FISCAL.facilityBuild[v.offerType], days = FISCAL.facilityDays[v.offerType];
  const easy = c?.kind === 'escola' && v.offers.length > 1 && v.offers.every((_, i) => v.pupils(i).mine >= c.now);
  return `<p class="dica">${easy ? 'Compare preço e distância. ' : ''}${v.pick < 0 ? 'Os preços já incluem a obra. Escolha o terreno, no mapa ou aqui:' : 'O terreno escolhido está em branco no mapa.'}</p>` + v.offers.map((o, i) => {
    const far = c?.kind === 'cobertura' && o.served < c.goal, who = c?.kind === 'cobertura' ? `Atende ${pct(o.served)} da área${far ? `; a meta é ${pct(c.goal)}` : ''}.` : c?.kind === 'escola' ? ((q) => `Recebe ${num(Math.min(q.mine, c.now))} dos ${num(c.now)} sem vaga. Eles moram a ${num(Math.round(q.walk / 10) * 10)} m, em média.`)(v.pupils(i)) : `Mais ${num(o.gain)} moradores a pé.`;
    return `<button class="peca lote" data-act="terreno:${i}" aria-pressed="${i === v.pick}"><i>${i + 1}</i><span class="t">${o.tag}</span><b class="n">${money(o.land + B)}</b><small>${far ? `<em>${who}</em>` : who} ${o.gone ? `Derruba ${o.gone} ${o.gone > 1 ? 'construções' : 'construção'}` : 'Terreno vazio'}${o.lots > 1 ? `, ${o.lots} lotes` : ''}${o.street ? `, ${esc(o.street)}` : ''}.${i === v.pick ? ` Terreno ${money(o.land)} + obra ${money(B)}. Abre em ${days} ${days > 1 ? 'dias' : 'dia'}.` : ''}</small></button>`;
  }).join('') + '<p class="nota">Lotes reais da prefeitura. Preços e venda são inventados para o jogo.</p>';
};
const buyFoot = (v: PanelView) => (v.pick < 0 ? '' : btn('comprar', `Comprar e construir por ${money(v.offers[v.pick].land + FISCAL.facilityBuild[v.offerType])}`, 'larga guia'));
/** chamado de serviço ou de ônibus: o pedido, a dica e o botão de esperar o resultado */
function request(v: PanelView): Body {
  const w = v.sim.world, c = w.mandate.s.calls.find((c) => c.id === v.callId); if (!c) return calls(v); const x = callText(w, c), open = c.status === 'aberto',
  done = !open || w.mandate.acted(c);
  const F = w.city.facilities, lack = c.kind === 'escola' && open ? `<div class="vagas"><span><b class="t">${num(F.cap[c.facility])}</b>vagas</span><span><b class="t">${num(w.agents.enrolled(c.facility))}</b>alunos</span><span class="falta"><b class="t">${num(c.now)}</b>sem vaga</span></div>` : '';
  let h = !open ? ended(v, c) : (done || v.pick >= 0 ? '' : lesson(v, c) + `<p class="pedido">${x.ask}</p>`) + (c.kind === 'escola' ? lack : c.kind === 'onibus' || c.kind === 'cobertura' /* o pedido e a tabela já dizem quanto é hoje */ ? '' : bar(measured(c) || 'Progresso', '', progress(c)));
  if (!open) h += c.kind === 'cobertura' ? '<p>No mapa, azul é quem agora chega a pé.</p>' : '';
  else if (c.kind === 'onibus') {
    const l = w.transit.lines[c.line!], hw = l.headwayPeak, T = (c.tries ?? []).filter((t, i, A) => A.findIndex((u) => u[0] === t[0]) === i), h0 = c.headway ?? hw;
    h += `<div class="passo"><span><b>Passa a cada</b><small>no pico; fora dele, o dobro</small></span>${btn('hw-linha:-3', '−3', '', hw - 3 < 3, 'Diminuir o intervalo')}<output class="t">${num(hw)} min</output>${btn('hw-linha:3', '+3', '', hw + 3 > 60, 'Aumentar o intervalo')}</div>
      ${kv('Espera média no ponto', hw === h0 ? `${num(hw / 2, 1)} min` : `${num(h0 / 2, 1)} → ${num(hw / 2, 1)} min`)}${kv('Custo por dia útil', hw === h0 ? money(dayCost(v, l.id, hw)) : `${money(dayCost(v, l.id, h0))} → ${money(dayCost(v, l.id, hw))}`)}
      <h3 class="t">O que já deu</h3>${T.map((t) => bar(`A cada ${num(t[0])} min`, `${num(t[1])} embarques`, (t[1] / c.goal) * 100)).join('')}<p>${done && !T.some((t) => t[0] === hw) ? `A cada ${num(hw)} min ainda não foi testado: o resultado sai depois de um dia útil inteiro.` : `A meta é ${num(c.goal)}.`}</p>`;
  } else { const o = w.mandate.work(c); h += o ? `<p class="dica">Obra em andamento. Abre ${v.at(o.ready)}.${c.kind === 'escola' ? ' Os alunos mudam à meia-noite.' : ''}</p>` : done ? '<p class="dica">Escola pronta. Os alunos mudam para ela à meia-noite.</p>' : plots(v, c); }
  if (open && (!done || c.kind === 'onibus') && v.pick < 0) h += tips(v, x.hints);
  return [`<span class="sit">Chamado${open ? ` · ${daysLeft(v, c)}` : ''}</span><span class="t">${esc(x.title)}</span><span class="onde">${esc(x.place)}</span>${X}`, h, done ? nextUp(v, c) : c.kind === 'onibus' ? '' : buyFoot(v)];
}

function road(v: PanelView): Body {
  const l = v.state.selectedLink, w = v.sim.world, g = w.graph, T = w.traffic, N = T.nodes, e = g.linkFwd[l], eb = g.linkBwd[l], can = (t: Parameters<typeof w.mandate.can>[0]) => w.mandate.can(t), shut = g.closed[e] === 1, k = v.kmh(l), n = g.eLanes[e], W = v.stretch(l), maxV = v.iv.maxSpeed(l), maxL = Math.min(...W.map((x) => v.iv.maxLanes(x))), two = eb >= 0;
  const I = v.sample?.flow.inflow ?? T.inflow, flow = I[e] + (two ? I[eb] : 0), bl = g.busLane[e] === 1, BL = v.iv.busLaneLinks(l, !bl), lines = w.transit.lines.filter((x) => !x.back && w.transit.pair(x.id).some((p) => p.edges.includes(e) || (two && p.edges.includes(eb)))), t = T.shownTime(w.clock.t, v.sim.engine.lead);
  const ends = [e, eb].filter((x) => x >= 0).map((x) => { const q = T.queued[x]; return `<div class="apr">${lamp(N.sig[x] >= 0 ? N.light(x, t) : N.yields(x) ? 'cede' : 'pref')}${arrow(heading(v, x))}<span>${N.sig[x] >= 0 ? `Semáforo, verde ${num(N.green(x))} de ${CYCLE_S} s` : N.inner[x] ? 'Dentro do cruzamento' : N.yields(x) ? 'Dá a preferência' : 'Preferencial'}<small>${q >= 1 ? `fila de ${num(q)} carros (${num(Math.min(g.eLen[x], (q * JAM_M) / g.eLanes[x]))} m)${T.spill[x] > 0 ? ', barrada à frente' : ''}` : 'sem fila'}</small></span><b>${sec(T.wait[x])}</b></div>`; }).join('');
  const c = w.mandate.open.find((c) => c.id === v.callId && c.kind === 'transito'), eff = outcome(v, v.junction(l), c), done = !!c && w.mandate.acted(c), src = g.data.laneSrc?.[l], base = g.baseLanes[e];
  const lane = !can('lanes') ? '' : `<div class="passo"><span><b>Faixas por sentido</b><small>${n < maxL ? `mais uma custa ${money(v.iv.lanesCost(W, n + 1))}; em caixa, ${money(w.econ.budget.balance)}` : 'não cabe outra'}</small></span>${btn('faixa:-1', '−1', '', n <= 1, 'Tirar uma faixa')}<output class="t">${n}</output>${btn('faixa:1', '+1', '', n >= maxL, 'Abrir uma faixa')}</div><p class="nota">${n !== base ? `Antes de você: ${base}. ` : ''}${src === 0 ? 'Número de faixas registrado no OpenStreetMap.' : src === 1 ? 'Estimativa: no OpenStreetMap, só outros trechos desta rua têm o número de faixas.' : src === 2 ? 'Estimativa pelo tipo de rua: o OpenStreetMap não informa as faixas daqui.' : ''}</p>`;
  if (c) return [`<span class="sit">Chamado de trânsito · ${daysLeft(v, c)}</span><span class="ruas">${street(g.name(l))}</span>${X}`, `${eff ? eff[0] : ''}${lane}${moves(v, c.nodes, c.goal)}${kv(W.length > 1 ? 'Trecho estreito, até a esquina' : 'Comprimento do trecho', `${num(W.reduce((a, x) => a + g.data.len[x], 0))} m`)}${eff?.[2] ? '' : tips(v, c.lesson !== 'faixas' ? callText(w, c).hints : done ? ['A obra está feita. Agora é esperar: o resultado oficial sai às 9h.'] : ['Você já está no trecho estreito.', 'Abra uma faixa e veja se a espera cai.'])}<button class="mais" data-act="chamado:${c.id}">Voltar ao cruzamento</button>`, done ? nextUp(v, c, eff?.[2] ? undefined : 'larga sec') : ''];
  return [`<span class="sit">${ROAD_KIND[g.data.cls[l]].split(' ')[0] === g.name(l).split(' ')[0] ? 'Trecho de via' : ROAD_KIND[g.data.cls[l]]}</span><span class="ruas">${street(g.name(l))}</span>${X}`,
    `${big(shut ? '0' : num((v.sample ? g.eVf[e] * (1 - v.sample.flow.jam[e]) : T.vNow[e]) * 3.6), 'km/h', shut ? 'via fechada' : v.sample ? 'é a velocidade às 7h30' : 'é a velocidade agora', `${shut ? '' : `<b class="meta">Com a rua livre: ${num(g.eVf[e] * 3.6)} km/h</b>`}${num(flow)} carros por hora, ${num(g.data.len[l])} m, ${two ? 'mão dupla' : 'mão única'}`)}
    ${!can('speed') ? '' : `<div class="passo"><span><b>Limite</b><small>até ${maxV} km/h; mudar custa ${money(FISCAL.speedChange)}</small></span>${btn('limite:-10', '−10', '', k <= 10, 'Baixar 10 km/h')}<output class="t">${k}</output>${btn('limite:10', '+10', '', k + 10 > maxV, 'Subir 10 km/h')}</div>`}
    ${lane}${eff ? eff[0] : ''}${moves(v, v.junction(l))}
    ${can('buslane') && BL.includes(l) ? `<div class="passo"><span><b>Faixa só de ônibus</b><small>${bl ? 'os carros têm uma faixa a menos' : `${num(BL.reduce((a, x) => a + g.data.len[x], 0) / 1000, 1)} km desta via por ${money(v.iv.busLaneCost(BL))}`}</small></span>${btn(`so-onibus:${bl ? 0 : 1}`, bl ? 'Apagar' : 'Pintar')}</div>` : ''}
    <h3 class="t">Nas pontas</h3>${ends}<h3 class="t">Ônibus que passam aqui</h3>${lines.slice(0, 12).map((x) => lineRow(v, x.id)).join('') || '<p>Nenhuma linha.</p>'}
    ${can('close') ? `<div class="bts">${btn('fecha', shut ? 'Reabrir trecho' : 'Fechar trecho', shut ? '' : 'perigo')}</div>` : ''}`];
}

const lineName = (l: { ref: string; name: string }) => (l.name.startsWith(l.ref) ? l.name.slice(l.ref.length) : l.name).replace(/^[\s;:-]+/, '').replace(/ : /g, ': ');
const lineRow = (v: PanelView, id: number) => { const l = v.sim.world.transit.lines[id]; return `<button class="lin" data-act="linha:${id}"><span>${esc(l.ref ? `Linha ${l.ref}` : 'Linha')}<small>${esc(lineName(l))}</small></span><b>${l.active ? `${num(l.headwayPeak)} min` : 'retirada'}</b></button>`; };
/** custo diário por linha e intervalo: a conta percorre o dia todo, então fica guardada */
const costs = new WeakMap<object, Map<number, number>>();
function dayCost(v: PanelView, id: number, m: number) { const T = v.sim.world.transit, l = T.lines[id]; let M = costs.get(l.edges); if (!M) costs.set(l.edges, (M = new Map())); let c = M.get(m); if (c === undefined) M.set(m, (c = T.pair(id).reduce((a, p) => a + T.kmPerDay(p, m), 0) * FISCAL.busPerKm)); return c; }
function busLine(v: PanelView): Body {
  const T = v.sim.world.transit, l = T.lines[v.lineId]; if (!l) return buses(v); const h = l.headwayPeak, day = (m: number) => dayCost(v, l.id, m);
  return [head(l.custom ? 'Linha criada por você' : 'Linha do OpenStreetMap', esc(l.ref ? `Linha ${l.ref}` : 'Linha'), true),
    `<p style="margin-top:0">${esc(lineName(l))}</p>${!v.sim.world.mandate.can('headway') ? kv('Intervalo no pico', `${num(h)} min`) : `<div class="passo"><span><b>Intervalo no pico</b><small>fora do pico, o dobro</small></span>${btn('hw-linha:-3', '−3', '', h - 3 < 3 || !l.active, 'Diminuir o intervalo')}<output class="t">${num(h)} min</output>${btn('hw-linha:3', '+3', '', h + 3 > 60 || !l.active, 'Aumentar o intervalo')}</div>`}
    ${kv('Custo por dia útil', l.active ? money(day(h)) : 'nenhum')}${h - 3 >= 3 && l.active ? kv(`Se passar a cada ${num(h - 3)} min`, money(day(h - 3))) : ''}${kv('Embarques até agora', num(T.pair(l.id).reduce((a, p) => a + p.boardings, 0)))}${kv('Paradas', String(l.stopX.length))}${kv('Extensão', num(l.cumDist[l.cumDist.length - 1] / 1000, 1) + ' km')}
    <p>O passageiro conta metade do intervalo como espera. O OpenStreetMap não informa horários: o intervalo inicial é suposto.</p>${v.sim.world.mandate.can('bus') ? `<div class="bts">${l.active ? btn('liga-linha:0', 'Retirar linha', 'perigo') : btn('liga-linha:1', 'Religar linha')}</div>` : ''}`];
}

function building(v: PanelView): Body {
  const { cell: c, b } = v.building!, e = c.heightSrc[b], area = ringArea(c, b), lot = v.lots.areaAt(c.cx + (c.box[b * 4] + c.box[b * 4 + 2]) / 2, c.cy + (c.box[b * 4 + 1] + c.box[b * 4 + 3]) / 2);
  return [head('Prédio', esc(v.store.name(c, b) || 'Sem nome'), true), big(`${e === 0 ? '' : '~'}${num(c.height[b])}`, 'm', 'de altura', HEIGHT_SRC[e]) + kv('Uso', USES[c.use[b]]) + kv('Área do contorno', num(area) + ' m²') + (lot ? kv('Área do lote', num(lot) + ' m²') : '') + kv('Contorno', GEOM_SRC[c.geomSrc[b]])];
}

/** o que há num bairro: gente e serviços dentro do contorno */
const hoods = new WeakMap<object, Map<string, number[]>>();
function hood(v: PanelView): Body {
  const w = v.sim.world, P = w.city.places!, b = v.bairro, F = w.city.facilities, key = `${b}|${w.services.version}|${w.clock.day}`; let M = hoods.get(w); if (!M) hoods.set(w, (M = new Map())); let q = M.get(key);
  if (!q) { if (M.size > 50) M.clear(); q = [0, 0, 0, 0, 0]; const R = w.pop.places; for (let i = 0; i < R.x.length; i++) if (R.residents[i] > 0 && inBairro(P, b, R.x[i], R.y[i])) q[0] += R.residents[i]; for (let f = 0; f < F.x.length; f++) if (F.type[f] < 3 && inBairro(P, b, F.x[f], F.y[f])) q[1 + F.type[f]]++; M.set(key, q); }
  return [head('Bairro', esc(P.name[b]), true), big(num(q[0]), '', 'moradores, na simulação', `${num(P.km2[b], 2)} km²`) + kv('Escolas', num(q[1])) + kv('Unidades de saúde', num(q[2])) + kv('Segurança', num(q[3])) + `<p class="nota">Contorno e nome: Prefeitura de Maringá, em ${P.date.split('-').reverse().join('/')}. São loteamentos: um bairro grande pode ter vários.</p>`];
}

// ---------------- mandato ----------------
function callCard(v: PanelView, c: Call) {
  const x = callText(v.sim.world, c), open = c.status === 'aberto', acted = open && v.sim.world.mandate.acted(c), last = open && c.due - v.sim.engine.clock.day <= 1, goal = c.kind === 'transito' ? `${secs(c.base, c.goal)} → ${secs(c.goal, c.goal)} de espera` : c.kind === 'escola' ? `${num(c.base)} alunos além das vagas` : c.kind === 'onibus' ? `${num(c.base)} → ${num(c.goal)} embarques por dia` : `${pct(c.base)} → ${pct(c.goal)} com acesso a pé`;
  return `<button class="peca cham ${c.status}" data-act="chamado:${c.id}"><span class="t">${esc(x.title)}</span><span class="prazo ${c.status === 'vencido' || last ? 'r' : c.status === 'resolvido' ? 'v' : ''}">${open ? daysLeft(v, c) : c.status}</span><span class="txt">${esc(x.place)}<b>${goal}</b>${open ? measured(c) : ''}</span>${open ? `<span class="barra"><i style="width:${Math.round(Math.max(0, Math.min(100, progress(c))))}%"></i></span><span class="ir">${acted ? (v.sim.world.mandate.work(c) ? `Em obra. Abre ${v.at(v.sim.world.mandate.work(c)!.ready)}.` : v.sim.world.mandate.short(c) ? 'Ainda fora da meta. Tente outra mudança.' : 'Obra feita. Esperando o resultado.') : 'Mostrar no mapa'}</span>` : ''}</button>`;
}
function calls(v: PanelView): Body {
  const m = v.sim.world.mandate, s = m.s, clock = v.sim.engine.clock, left = m.rules.days - clock.day, open = m.open, past = s.calls.filter((c) => c.status !== 'aberto').reverse(), w = s.weeks.at(-1), fresh = !m.rules.weeks && open.some((c) => c.opened === clock.day);
  const todo = waiting(v), pts = todo[0] ?? open[0], vote = m.rules.weeks && s.stage2 && m.on;
  let h = tabs(v) + big(num(s.approval), '%', 'de aprovação', s.outcome ? END[s.outcome][0] : `Eleição em ${left} ${left === 1 ? 'dia' : 'dias'}. Abaixo de ${RULES.lose}%, o mandato acaba.`);
  h += `<div class="apro" role="img" aria-label="Aprovação ${num(s.approval)}%; ${RULES.win}% reelege"><i class="${s.approval < RULES.win ? 'r' : ''}" style="width:${s.approval}%"></i><u style="left:${RULES.win}%"><small>reelege: ${RULES.win}</small></u></div>`;
  if (m.rules.busShare) h += bar('Viagens de ônibus em dia útil', s.busShare ? `${pct(s.busShare, 1)} de ${pct(m.rules.busShare)}` : `meta ${pct(m.rules.busShare)}`, (s.busShare / m.rules.busShare) * 100);
  if (vote && open.length) h += '<p class="dica">Agora vale voto: cada pedido resolvido soma ' + RULES.vote + ' pontos. ' + (s.approval >= RULES.win ? 'Você já tem o bastante para se reeleger.' : ((n) => (n > 1 ? `Faltam ${num(n)} pontos para se reeleger.` : 'Falta 1 ponto para se reeleger.'))(Math.ceil(RULES.win - s.approval))) + '</p>';
  if (w) h += `<p><b>Semana ${w.n}: ${sign(w.total)}.</b> Trânsito ${sign(w.traffic)}, serviços ${sign(w.services)}, contas ${sign(w.cash)}.</p>`;
  if (!s.outcome || open.length) h += `<h3 class="t">${open.length ? 'O que a cidade pede' : past.some((c) => c.status === 'vencido') ? 'Nenhum pedido aberto' : 'Tudo atendido'}</h3>${open.map((c) => callCard(v, c)).join('') || `<p>${m.rules.weeks ? (m.canVote ? 'Não há mais pedidos. Você já pode ir para a eleição.' : 'O próximo pedido chega amanhã.') : 'Os próximos chamados chegam na segunda-feira.'}</p>${m.on && !m.rules.weeks ? `<div class="bts">${btn('segunda', 'Passar até segunda-feira', 'larga')}</div>` : ''}`}`;
  if (open.length) h += `<p class="nota">${m.rules.weeks && open.some((c) => c.lesson) && open.some((c) => !c.lesson) ? `Pedido que ensina: +${RULES.lesson}, sem risco. Pedido que vale voto: +${RULES.vote}, ou −${RULES.vote} se vencer.` : `Resolver: +${m.gain(pts)}. Deixar vencer: ${m.loss(pts) ? `−${m.loss(pts)}` : 'não tira pontos'}.`} São problemas da simulação, não dados reais destes lugares.</p>`;
  if (past.length) h += `<h3 class="t">Encerrados</h3>${past.slice(0, 12).map((c) => callCard(v, c)).join('')}`;
  return [head(m.rules.name, 'Chamados'), h, fresh && clock.paused && m.on ? btn('comecar', 'Começar a semana', 'larga') : m.on ? nextUp(v) : ''];
}
function works(v: PanelView): Body {
  const L = v.sim.world.mandate.s.works.slice().reverse();
  return [head('Antes e depois', 'Obras'), tabs(v) + (L.length ? '' : '<p>Nenhuma obra viária ainda. Mexa num semáforo, numa faixa ou num limite: depois de dois dias úteis, o placar aparece aqui.</p>') + L.map((k) => {
    const d = k.after - k.before;
    return `<h3 class="t">${esc(k.label)}</h3>${k.done ? big(num(k.after), 's', d < -0.5 ? `Melhorou ${sec(-d)}` : d > 0.5 ? `Piorou ${sec(d)}` : 'Não mudou', `Espera no pico. Antes: ${sec(k.before)}`, d > 0.5 ? 'pior' : '') : `<p>Medindo: ${k.seen.length} de 2 dias úteis. Antes: ${sec(k.before)} de espera no pico.</p>`}${kv('Custo', k.cost ? money(k.cost) : 'nenhum')}${k.worst ? kv('Quem perdeu', `${sec(k.worst.before)} → ${sec(k.worst.after)}`) + `<p>${esc(k.worst.label)}${v.sim.world.mandate.harm(k) ? `. −${v.sim.world.mandate.harm(k)} de aprovação` : ''}</p>` : ''}`;
  }).join('')];
}
/** Maringá do início × a do jogador */
export function compareTable(v: PanelView): string {
  const w = v.sim.world, m = w.mandate, s = m.s, V = w.services.cityCoverage, rows: [string, string, string, number][] = [];
  if (s.lastPeak && s.peak0) rows.push(['Viagem de carro no pico', num(s.peak0, 1) + ' min', num(s.lastPeak, 1) + ' min', s.peak0 - s.lastPeak > 0.3 ? 1 : s.lastPeak - s.peak0 > 0.3 ? -1 : 0]);
  rows.push(...busRows(w));
  [0, 1, 2].forEach((t) => rows.push([`${SERVICE_LABEL[t]} a pé`, pct(s.cov0[t], 1), pct(V[t], 1), Math.sign(Math.round((V[t] - s.cov0[t]) * 1000))]));
  rows.push(['Caixa', money(m.rules.balance ?? FISCAL.startBalance), money(w.econ.budget.balance), 0]);
  return `<table class="cmp"><thead><tr><th></th><th>No início</th><th>Agora</th></tr></thead><tbody>${rows.map((r) => `<tr><td>${r[0]}</td><td>${r[1]}</td><td class="${r[3] > 0 ? 'bom' : r[3] < 0 ? 'ruim' : ''}">${r[2]}</td></tr>`).join('')}</tbody></table>${m.rules.days ? `<p>${s.calls.filter((c) => c.status === 'resolvido').length} de ${s.calls.length} chamados resolvidos.</p>` : ''}<p class="nota">Os dois lados são da simulação. O trânsito não foi calibrado com contagens reais.</p>`;
}

// ---------------- cidade ----------------
function traffic(v: PanelView): Body {
  const { world: w, engine } = v.sim, m = w.metrics, s = m.snapshot(), A = w.agents, cs = A.countByState(), y = m.vsYesterday(engine.clock.minuteOfDay), D = m.delaySeries; let max = 0.06; for (const a of [D.today, D.yesterday]) for (const x of a) if (x > max) max = x;
  const mark = m.interventions.filter((i) => Math.floor(i.simTime / 86400) === engine.clock.day).map((i) => `<path d="M${(((i.simTime % 86400) / 86400) * 340).toFixed(1)} 0V94" stroke="#ad2f18" stroke-width="2"/>`).join('');
  const chart = `<svg viewBox="0 0 340 112" width="100%" role="img" aria-label="Lentidão ao longo do dia, hoje e ontem">${[0, 6, 12, 18].map((h) => `<path d="M${(h / 24) * 340 + 0.5} 0V94" stroke="#d3c9dd"/><text x="${(h / 24) * 340 + 3}" y="109" font-size="13" fill="#584a68">${h}h</text>`).join('')}${mark}<path d="${line(D.yesterday, 340, 94, max)}" fill="none" stroke="#7d6c8e" stroke-width="2" stroke-dasharray="5 4"/><path d="${line(D.today, 340, 94, max)}" fill="none" stroke="#57178a" stroke-width="4"/></svg>`;
  const last = Number.isNaN(y.tripNow) ? '' : `Última hora: ${num(y.tripNow, 1)} min${Number.isNaN(y.tripY) ? '' : ` (ontem ${num(y.tripY, 1)})`}`;
  return [head('Maringá', 'Trânsito'), tabs(v) + big(s.avgCarMin ? num(s.avgCarMin, 1) : '–', 'min', 'é a viagem média de carro', last) + `<h3 class="t">Lentidão ao longo do dia</h3>${chart}<p class="nota">Cheio: hoje. Tracejado: ontem. Vermelho: suas mudanças.</p>
    <h3 class="t">Vias mais lentas</h3>${m.topCongested(7).map((r) => `<button class="lenta" data-act="ver:${r.link}">${bar(esc(r.name), num(r.kmh) + ' km/h', r.ratio * 100, r.ratio < 0.3)}</button>`).join('') || '<p>Nenhuma via lenta agora.</p>'}<p class="nota">Toque numa via para ir até ela. A barra mostra quanto resta da velocidade livre.</p>
    ${kv('Carros em movimento', num((w.traffic.carsMoving * A.scale) / 1.3))}${kv('Avenidas lentas', `${num(m.congestedKm, 1)} de ${num(m.arterialKm)} km`)}${kv('Filas barradas à frente', num(w.traffic.spillbacks))}${kv('Pessoas a pé', num((cs[2] + cs[3] + cs[6]) * A.scale))}${kv('Desvios de rota', num(A.stats.rerouted))}`];
}
function buses(v: PanelView): Body {
  const w = v.sim.world, s = w.metrics.snapshot(), L = w.transit.lines.filter((l) => !l.back), mine = L.filter((l) => l.custom && l.active), top = L.filter((l) => !l.custom).sort((a, b) => b.boardings - a.boardings).slice(0, 12);
  return [head('Maringá', 'Ônibus'), tabs(v) + big(num(s.modeShare.bus * 100, 1), '%', 'das viagens são de ônibus', `Carro ${pct(s.modeShare.car)}, a pé ${pct(s.modeShare.walk)}`) + kv('Ônibus rodando', num(s.busesRunning)) + kv('Esperando no ponto', num(s.waitingBus) + ' pessoas') + `<h3 class="t">Suas linhas</h3>${mine.map((l) => lineRow(v, l.id)).join('') || '<p>Nenhuma. Use a ferramenta Linha de ônibus.</p>'}<h3 class="t">Mais usadas</h3>${top.map((l) => lineRow(v, l.id)).join('')}`];
}
function finances(v: PanelView): Body {
  const b = v.sim.world.econ.budget, m = Math.max(b.revenueDay, b.expenseDay, 1);
  return [head('Maringá', 'Contas'), tabs(v) + `<div class="gr"><span class="t n menor">${money(b.balance)}</span><div><b>em caixa</b></div></div>` + (b.revenueDay ? `<h3 class="t">Ontem</h3>${bar('Receita', money(b.revenueDay), (b.revenueDay / m) * 100)}${bar('Despesa', money(b.expenseDay), (b.expenseDay / m) * 100, true)}${kv('Saldo do dia', money(b.revenueDay - b.expenseDay))}<p>No fim de semana rodam menos ônibus e a despesa cai.</p>` : '<p>As contas fecham à meia-noite.</p>')
    + `<h3 class="t">Quanto custa</h3>${kv('Obra de escola', money(FISCAL.facilityBuild[0]))}${kv('Obra de saúde', money(FISCAL.facilityBuild[1]))}${kv('Obra de segurança', money(FISCAL.facilityBuild[2]))}${kv('Terreno, por m²', `R$ ${num(FISCAL.landMin)} a ${num(FISCAL.landMin + FISCAL.landTop)}`)}${kv('Faixa nova, por km e sentido', money(FISCAL.laneBuildKm))}${kv('Semáforo', money(FISCAL.signalBuild))}${kv('Linha de ônibus', money(FISCAL.busLineBuild))}${kv('Mudar limite de velocidade', money(FISCAL.speedChange))}${kv('Via fechada, por dia', money(FISCAL.closedPerDay))}<p class="nota">Valores inventados para o jogo ter equilíbrio. Não são o orçamento real.</p>`];
}
function services(v: PanelView): Body {
  const w = v.sim.world, V = w.services.cityCoverage, F = w.city.facilities; let ex = 0, n = 0; for (let f = 0; f < F.x.length; f++) { const x = w.agents.schoolExcess(f); if (x) { ex += x; n++; } }
  return [head('Maringá', 'Serviços'), tabs(v) + '<p style="margin-top:0">Moradores que chegam a pé, pela rua:</p>' + ['800 m', '1 km', '1,5 km'].map((d, t) => bar(`${SERVICE_LABEL[t]} a até ${d}`, pct(V[t], 1), V[t] * 100)).join('') + `<h3 class="t">Ver no mapa</h3><div class="bts" style="margin-top:0">${[0, 1, 2].map((t) => btn(`cob:${t}`, SERVICE_LABEL[t], 'sec')).join('')}</div>${kv('Escolas acima das vagas', num(n))}${kv('Alunos excedentes', num(ex))}<h3 class="t">Moradores</h3>${kv('População', num(w.agents.population))}${kv('Viagens hoje', num(w.metrics.tripsToday * w.agents.scale))}<p class="nota">As vagas por escola são estimadas: o OpenStreetMap não informa.</p>`];
}
function demand(v: PanelView): Body {
  const e = v.sim.world.econ, d = e.demand, r = (k: string, x: number) => bar(k, sign(x * 100), Math.abs(x) * 100, x < 0);
  return [head('Maringá', 'Demanda'), tabs(v) + r('Moradia', d.R) + r('Comércio', d.C) + r('Indústria', d.I) + `<p>Roxo: falta oferta. Vermelho: sobra. Bairros com bons serviços e trânsito leve atraem mais gente.</p>${kv('Empregos', num(e.totals.jobs))}${kv('Trabalhadores', num(e.totals.labor))}${kv('Moradores novos', num(e.growth.added - e.growth.removed))}`];
}
/** no celular o rodapé só tem os nomes; o texto completo fica aqui */
const CREDITS = '<h3 class="t">Créditos</h3><p>Ruas e prédios: © OpenStreetMap contributors e Overture Maps (ODbL). Prédios: © Google Open Buildings (CC BY 4.0) e Microsoft. Lotes, zoneamento, bairros e pontos conhecidos: Prefeitura de Maringá. População: © IBGE, Censo 2022. O trânsito é 100% simulado, não é dado real.</p>';
const m0 = (v: PanelView) => (v.sim.world.mandate.on ? `<div class="bts">${btn('tutorial', 'Rever tutorial', 'sec')}</div>` : '');
function menu(v: PanelView): Body {
  const s = v.state, ck = (a: string, t: string, on: boolean) => `<label class="campo">${t}<input type="checkbox" data-act="${a}"${on ? ' checked' : ''}></label>`, C: [ColorMode, string][] = [['realista', 'realista'], ['uso', 'por uso'], ['altura', 'por altura'], ['origem', 'origem da altura']];
  return [head('Cidade-Sim', 'Menu'), ck('agentes', 'Mostrar carros e pessoas', s.showAgents) + ck('lotes', 'Mostrar prédios e lotes', s.showLots) + (v.sim.world.city.zones ? ck('zonas', 'Zoneamento ao afastar o mapa', s.showZones) : '') + ck('som', 'Som', v.sound.on) + `<label class="campo">Cor dos prédios<select data-act="cor">${C.map(([k, t]) => `<option value="${k}"${k === v.bcolor ? ' selected' : ''}>${t}</option>`).join('')}</select></label><div class="bts">${btn('salvar', 'Salvar')}${btn('carregar', 'Carregar', 'sec')}${btn('nova', 'Nova partida', 'sec')}</div>${v.sim.world.mandate.s.taught.length ? `<h3 class="t">O que você já viu</h3>${v.sim.world.mandate.s.taught.map((l) => `<p><b>${LESSON_TEXT[l][0]}.</b> ${LESSON_TEXT[l][1]}</p>`).join('')}` : ''}${m0(v)}${v.sim.world.mandate.guided ? `<div class="bts">${btn('libera', 'Já sei jogar: liberar tudo', 'sec')}</div>` : ''}${CREDITS}<h3 class="t">Suas decisões</h3><div id="reg">${v.log.slice(0, 60).map((l) => `<div>${esc(l)}</div>`).join('') || 'Nenhuma ainda.'}</div>`];
}
