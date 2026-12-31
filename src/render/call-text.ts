import type { World } from '../sim/world.ts';
import type { Call } from '../mandato/mandate-system.ts';
import type { Lesson } from '../mandato/scenarios.ts';
import { SERVICE_LABEL } from '../servicos/services-system.ts';
import { sidesOf } from './state.ts';
import { num, pct } from './ui-kit.ts';

/** artigo pelo tipo de via: "a Avenida", "o Contorno" */
const fem = (n: string) => !/^(Contorno|Viaduto|Anel|Trevo|Largo|Parque)/.test(n), da = (n: string) => (fem(n) ? 'da ' : 'do ') + n, na = (n: string) => (fem(n) ? 'na ' : 'no ') + n, a = (n: string) => (fem(n) ? 'a ' : 'o ') + n;
const cap = (s: string) => s[0].toUpperCase() + s.slice(1), bare = (n: string) => { const s = n.replace(/^(Avenida|Rua|Praça) /, ''); return s.length > 18 ? s.split(' ').slice(-2).join(' ') : s; };
/** segundos com uma casa quando a meta é pequena: 10,4 → 8,3 não pode virar "10 → 8" */
export const secs = (v: number, goal: number) => (Number.isFinite(v) ? num(v, goal < 15 ? 1 : 0) + ' s' : 'sem dado');

/** uma mecânica nova: nome e uma ideia só */
export const LESSON_TEXT: Record<Lesson, [string, string]> = {
  saude: ['Construir perto', 'A unidade de saúde atende quem chega a pé. No mapa, laranja está longe de uma; azul está perto.'],
  instalar: ['Semáforo', 'Sem semáforo, quem vem da rua menor espera uma brecha. Com ele, cada via tem a sua vez.'],
  verde: ['Tempo do semáforo', 'Enquanto uma via passa, a outra espera. Dá para mudar quanto tempo cada uma recebe.'],
  escola: ['Vagas na escola', 'Cada escola tem um limite de alunos. Uma escola nova por perto recebe quem ficou sem vaga.'],
  faixas: ['Mais uma faixa', 'Onde a rua perde uma faixa, os carros se apertam e a fila começa. A obra é na rua, não no cruzamento.'],
  onibus: ['Intervalo do ônibus', 'Quando o ônibus passa mais vezes, espera-se menos e mais gente escolhe ir de ônibus.'],
  seguranca: ['Segurança por perto', 'Funciona como a saúde: conta quem chega a pé.'],
};
/** ajuda em três passos, só quando o jogador pede: onde olhar, o que procurar, o que tentar. Nunca o número da resposta. */
const HINTS: Record<Lesson, string[]> = {
  saude: ['Onde o mapa está mais laranja?', 'Toque nos terrenos e compare quem cada um atende.', 'Escolha um que cubra o meio da área laranja.'],
  instalar: ['Olhe o mapa: em qual via os carros estão parados?', 'Por que ela não anda enquanto a outra passa?', 'Ela precisa de uma vez só dela.'],
  verde: ['Quem ainda tem fila quando o sinal fecha?', 'Dê um pouco mais de tempo a essa via e veja se a previsão melhora.', 'Se a outra fila cresceu demais, você passou do ponto.'],
  escola: ['Ache no mapa a etiqueta vermelha da escola cheia.', 'As bolinhas são as casas dos alunos. De que lado mora a maioria?', 'Compare quantos alunos cada terreno recebe e quanto eles andam.'],
  faixas: ['Siga a fila até onde ela começa.', 'Compare quantas faixas a rua tem antes e depois.', 'Toque na rua, no ponto em que ela fica estreita.'],
  onibus: ['Quanto tempo a pessoa espera no ponto?', 'Mude um passo, veja o custo e teste por um dia útil.', 'Subiu, mas não chegou? Diminua mais um pouco o intervalo.'],
  seguranca: ['Você já resolveu um pedido parecido.', 'Procure o laranja no mapa.', 'Compare quem cada terreno atende.'],
};
export interface CallText { title: string; /** onde, na segunda linha */ place: string; ask: string; hints: string[]; /** etiqueta no mapa */ pin: string }

export function callText(w: World, c: Call): CallText {
  if (c.kind === 'transito') {
    const [A, B] = sidesOf(w, c.nodes).map((s) => s.name), where = B ? `No cruzamento com ${a(B)}` : 'Neste cruzamento', pin = bare(A);
    const ask = `Das 7h às 9h, cada carro fica ${secs(c.base, c.goal)} parado, em média. Baixe para ${secs(c.goal, c.goal)}${c.need > 1 ? ' por dois dias úteis seguidos' : ''}.`;
    if (c.lesson === 'instalar') return { title: `Fila para entrar ${na(A)}`, place: where, ask, hints: HINTS.instalar, pin };
    if (c.lesson === 'verde') return { title: `Fila no sinal ${da(A)}`, place: where, ask, hints: HINTS.verde, pin };
    if (c.lesson === 'faixas') { const n = w.graph.name(c.link!), other = n === A && B ? B : A; return { title: `Fila ${na(n)}`, place: `Ao chegar ${na(other)}`, ask, hints: HINTS.faixas, pin: bare(n) }; }
    const f = c.fix ?? '', last = f.startsWith('sinal') && w.traffic.nodes.at[c.nodes[0]] >= 0 ? 'O movimento é pequeno para ter semáforo?' : f.endsWith('faixas') && f !== 'faixas' ? 'Uma mudança só pode não bastar: o controle e o espaço contam juntos.' : f.endsWith('faixas') ? 'Se as duas vias têm fila, o problema é espaço.' : f.startsWith('sinal') ? 'Quem espera uma brecha precisa de uma vez só dele.' : 'O tempo do sinal pode estar mal dividido.';
    return { title: `Fila ${na(A)}`, place: where, ask, hints: ['Quem esperou mais na última manhã?', 'Mude uma coisa, veja se a previsão melhora. Se piorar, volte como estava.', last], pin };
  }
  if (c.kind === 'escola') return { title: 'Falta vaga na escola', place: c.title, ask: `Há ${num(c.base)} alunos além das vagas. Zere o excedente.`, hints: HINTS.escola, pin: 'Escola' };
  if (c.kind === 'onibus') return { title: `${c.title} demora demais`, place: 'Marcada em rosa no mapa', ask: `Num dia útil, ${num(c.base)} pessoas embarcam na linha. Chegue a ${num(c.goal)}.`, hints: HINTS.onibus, pin: c.title };
  const s = c.service; return { title: s === 1 ? 'Falta saúde por perto' : 'O bairro pede segurança', place: c.title.replace(/^[^:]+: /, ''), ask: `${c.base < 0.005 ? 'Ninguém na área chega' : `Só ${pct(c.base)} dos moradores da área chegam`} a pé a uma unidade. Leve a ${pct(c.goal)}.`, hints: s === 1 ? HINTS.saude : HINTS.seguranca, pin: SERVICE_LABEL[s] };
}
/** [antes, agora, meta] com unidade, na medida do próprio chamado */
export const figures = (c: Call): [string, string, string] => (c.kind === 'transito' ? [secs(c.base, c.goal), secs(c.now, c.goal), secs(c.goal, c.goal)] : c.kind === 'cobertura' ? [pct(c.base), pct(c.now), pct(c.goal)] : c.kind === 'escola' ? [`${num(c.base)} sem vaga`, num(c.now), 'zero'] : [num(c.base), num(c.now), `${num(c.goal)} embarques`]);
/** progresso até a meta, 0–100 */
export const progress = (c: Call) => (c.kind === 'cobertura' ? c.now / c.goal : c.kind === 'escola' ? (c.base - c.now) / c.base : c.kind === 'onibus' ? (c.now - c.base) / (c.goal - c.base) : (c.base - c.now) / (c.base - c.goal)) * 100;
/** última medida em uma frase */
export const measured = (c: Call) => (c.kind === 'cobertura' ? `Agora: ${pct(c.now)}.` : c.kind === 'escola' ? `Agora: ${num(c.now)} além das vagas.` : !c.seen.length ? '' : c.kind === 'onibus' ? `Último dia útil: ${num(c.now)}.` : `Última manhã: ${secs(c.now, c.goal)}.${c.need > 1 && c.now <= c.goal && c.status === 'aberto' ? ' Falta mais uma manhã assim.' : ''}`);

/** A parcela de viagens de ônibus na cidade muda até 0,25 ponto de um dia para outro sem ninguém mexer em nada (medido: 10,35% a 10,58% em 5 dias). Menos que isto não é efeito do jogador. */
const BUS_NOISE = 0.003;
/** ônibus no começo e agora: a cidade e as linhas dos pedidos. [nome, antes, agora, 1 melhorou / 0 igual / −1 piorou] */
export function busRows(w: World): [string, string, string, number][] {
  const s = w.mandate.s, d = s.busShare - s.bus0, R: [string, string, string, number][] = [], same = Math.abs(d) < BUS_NOISE && !w.mandate.rules.busShare;
  if (s.busShare) R.push(['Viagens de ônibus na cidade', pct(s.bus0, 1), same ? 'igual' : pct(s.busShare, 1), same ? 0 : Math.sign(d)]);
  for (const c of s.calls) if (c.kind === 'onibus' && c.seen.length) R.push([`Linha ${w.transit.lines[c.line!].ref}, embarques por dia`, num(c.base), num(c.now), Math.abs(c.now - c.base) < c.base * 0.1 ? 0 : Math.sign(c.now - c.base)]);
  return R;
}
