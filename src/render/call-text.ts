import type { World } from '../sim/world.ts';
import { RULES, type Call } from '../mandato/mandate-system.ts';
import type { Lesson } from '../mandato/scenarios.ts';
import { FISCAL } from '../economia/params.ts';
import { SERVICE_LABEL } from '../servicos/services-system.ts';
import { sidesOf } from './state.ts';
import { money, num, pct } from './ui-kit.ts';

/** artigo pelo tipo de via: "a Avenida", "o Contorno" */
const fem = (n: string) => !/^(Contorno|Viaduto|Anel|Trevo|Largo|Parque)/.test(n), da = (n: string) => (fem(n) ? 'da ' : 'do ') + n, na = (n: string) => (fem(n) ? 'na ' : 'no ') + n, a = (n: string) => (fem(n) ? 'a ' : 'o ') + n;
const cap = (s: string) => s[0].toUpperCase() + s.slice(1), bare = (n: string) => { const s = n.replace(/^(Avenida|Rua|Praça) /, ''); return s.length > 18 ? s.split(' ').slice(-2).join(' ') : s; };
/** segundos com uma casa quando a meta é pequena: 10,4 → 8,3 não pode virar "10 → 8" */
export const secs = (v: number, goal: number) => (Number.isFinite(v) ? num(v, goal < 15 ? 1 : 0) + ' s' : 'sem dado');

/** uma mecânica nova: nome e uma ideia só */
export const LESSON_TEXT: Record<Lesson, [string, string]> = {
  saude: ['Construir perto de quem precisa', 'Uma unidade de saúde atende quem chega a pé. No mapa, laranja é quem está longe de uma; azul é quem está perto.'],
  instalar: ['Semáforo', 'Sem semáforo, quem vem da rua menor espera uma brecha. Com ele, cada via tem a sua vez.'],
  verde: ['Tempo do semáforo', 'Enquanto uma via passa, a outra espera. Dê mais tempo a quem tem mais fila.'],
  escola: ['Vagas na escola', 'Cada escola tem um limite de alunos. Uma escola nova por perto recebe quem ficou sem vaga.'],
  faixas: ['Mais uma faixa', 'Com mais uma faixa, passam mais carros enquanto o caminho está livre.'],
  onibus: ['Intervalo do ônibus', 'Quando o ônibus passa mais vezes, espera-se menos e mais gente escolhe ir de ônibus.'],
  seguranca: ['Segurança por perto', 'Funciona como a saúde: conta quem chega a pé.'],
};
export interface CallText { title: string; /** onde, na segunda linha */ place: string; ask: string; hint: string; /** etiqueta no mapa */ pin: string }

export function callText(w: World, c: Call): CallText {
  if (c.kind === 'transito') {
    const [A, B] = sidesOf(w, c.nodes).map((s) => s.name), where = B ? `No cruzamento com ${a(B)}` : 'Neste cruzamento', pin = bare(A);
    const ask = `Das 7h às 9h, cada carro fica ${secs(c.base, c.goal)} parado, em média. Baixe para ${secs(c.goal, c.goal)}${c.need > 1 ? ' por dois dias úteis seguidos' : ''}.`;
    if (c.lesson === 'instalar') return { title: `Fila para entrar ${na(A)}`, place: where, ask, hint: `Instale um semáforo para dar a vez a quem está parado. Custa ${money(FISCAL.signalBuild)}.`, pin };
    if (c.lesson === 'verde') return { title: `O sinal ${da(A)} abre pouco`, place: where, ask, hint: (() => { const N = w.traffic.nodes, G = N.mainGreen(N.at[c.nodes[0]]); return G < RULES.green ? `A via A só tem ${num(G)} s de sinal aberto. Toque em “Mais tempo para A” até chegar a ${RULES.green} s.` : `Agora o sinal abre ${num(G)} segundos para a via A. Veja o que muda na manhã.`; })(), pin };
    if (c.lesson === 'faixas') { const n = w.graph.name(c.link!), other = n === A && B ? B : A; return { title: `${cap(a(n))} afunila`, place: `Ao chegar ${na(other)}`, ask, hint: 'Abra mais uma faixa no trecho marcado.', pin: bare(n) }; }
    const f = c.fix ?? '', tips = [f.startsWith('sinal') ? (w.traffic.nodes.at[c.nodes[0]] >= 0 ? 'retirar o semáforo' : 'instalar um semáforo') : '', f.startsWith('verde+') ? 'dar mais tempo de sinal à via A' : f.startsWith('verde-') ? 'dar mais tempo de sinal à via B' : '', f.endsWith('faixas') ? 'abrir mais uma faixa nas chegadas' : ''].filter(Boolean);
    return { title: `Fila ${na(A)}`, place: where, ask, hint: tips.length ? `Quando medimos este cruzamento, funcionou ${tips.join(' e ')}.` : 'Veja quem espera mais.', pin };
  }
  if (c.kind === 'escola') return { title: 'Falta vaga na escola', place: c.title, ask: `Há ${num(c.base)} alunos além das vagas. Zere o excedente.`, hint: `Toque no losango amarelo para construir outra escola ali. Custa ${money(FISCAL.facilityBuild[0])}.`, pin: 'Escola' };
  if (c.kind === 'onibus') { const l = w.transit.lines[c.line!]; return { title: `${c.title} demora demais`, place: 'Marcada em rosa no mapa', ask: `Num dia útil, ${num(c.base)} pessoas embarcam. Chegue a ${num(c.goal)}.`, hint: `Hoje passa a cada ${num(l.headwayPeak)} min. Toque em −3 até chegar a ${RULES.headway} min. Mais ônibus na rua custam mais por dia.`, pin: c.title }; }
  const s = c.service; return { title: s === 1 ? 'Falta saúde por perto' : 'O bairro pede segurança', place: c.title.replace(/^[^:]+: /, ''), ask: `${c.base < 0.005 ? 'Ninguém na área chega' : `Só ${pct(c.base)} dos moradores da área chegam`} a pé a uma unidade. Leve a ${pct(c.goal)}.`, hint: `Toque no losango amarelo para construir ali. Custa ${money(FISCAL.facilityBuild[s])}.`, pin: SERVICE_LABEL[s] };
}
/** [antes, agora, meta] com unidade, na medida do próprio chamado */
export const figures = (c: Call): [string, string, string] => (c.kind === 'transito' ? [secs(c.base, c.goal), secs(c.now, c.goal), secs(c.goal, c.goal)] : c.kind === 'cobertura' ? [pct(c.base), pct(c.now), pct(c.goal)] : c.kind === 'escola' ? [`${num(c.base)} sem vaga`, num(c.now), 'zero'] : [num(c.base), num(c.now), `${num(c.goal)} embarques`]);
/** progresso até a meta, 0–100 */
export const progress = (c: Call) => (c.kind === 'cobertura' ? c.now / c.goal : c.kind === 'escola' ? (c.base - c.now) / c.base : c.kind === 'onibus' ? (c.now - c.base) / (c.goal - c.base) : (c.base - c.now) / (c.base - c.goal)) * 100;
/** última medida em uma frase */
export const measured = (c: Call) => (c.kind === 'cobertura' ? `Agora: ${pct(c.now)}.` : c.kind === 'escola' ? `Agora: ${num(c.now)} além das vagas.` : !c.seen.length ? '' : c.kind === 'onibus' ? `Último dia útil: ${num(c.now)}.` : `Última manhã: ${secs(c.now, c.goal)}.${c.need > 1 && c.now <= c.goal && c.status === 'aberto' ? ' Falta mais uma manhã assim.' : ''}`);
