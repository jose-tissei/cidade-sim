import type { Interventions } from '../sim/interventions.ts';

/** mecânica ensinada por um chamado guiado, uma por vez */
export type Lesson = 'saude' | 'instalar' | 'verde' | 'escola' | 'faixas' | 'onibus' | 'seguranca';
/** o que o jogador pode usar */
export type Tool = 'service0' | 'service1' | 'service2' | 'signal' | 'green' | 'unsignal' | 'lanes' | 'speed' | 'buslane' | 'headway' | 'bus' | 'close';
export type Step = 't' | 's' | '?' | Lesson;
/** lição → o que ela libera e, no trânsito, o cruzamento conferido (o conserto ensinado basta em 3 dias úteis, com 2 sementes) */
export const LESSONS: Record<Lesson, { frees: Tool; node?: number; link?: number; /** começa com o sinal fixo neste verde (s), e a espera medida assim */ green?: number; wait?: number }> = {
  saude: { frees: 'service1' }, instalar: { frees: 'signal', node: 11042 }, verde: { frees: 'green', node: 10535, green: 15, wait: 28 }, escola: { frees: 'service0' },
  faixas: { frees: 'lanes', node: 3085, link: 27170 }, onibus: { frees: 'headway' }, seguranca: { frees: 'service2' },
};
export type ScenarioId = 'mandato' | 'completo' | 'colombo' | 'onibus' | 'curto' | 'livre';
export interface Scenario {
  id: ScenarioId; name: string; text: string;
  /** dias até a eleição; 0 = sem mandato */
  days: number;
  /** aprovação no primeiro dia (sem isto, 50%) */
  start?: number;
  balance?: number; transfer?: number;
  /** chamados da semana: t = trânsito, s = serviço, ? = sorteado */
  calls: Step[];
  /** partida guiada: [lições, na ordem em que as mecânicas são apresentadas, uma por vez; chamados da segunda etapa, todos juntos] */
  weeks?: Step[][];
  /** cruzamentos preferidos nos chamados de trânsito comuns */
  nodes?: number[];
  /** só cruzamentos cujo nome contém isto (completa com outros se faltar) */
  street?: string;
  blocked?: Interventions['blocked'];
  /** meta extra: parcela de viagens de ônibus (0..1) no último dia útil */
  busShare?: number;
}
export const SCENARIOS: Scenario[] = [
  { id: 'mandato', name: 'Primeiro Mandato', text: 'Comece por aqui. 14 dias até a eleição, com uma ferramenta nova de cada vez.', days: 14, start: 40, calls: [],
    weeks: [['saude', 'instalar', 'verde', 'escola', 'faixas', 'onibus', 'seguranca'], ['t', 't', 's']], nodes: [1461, 1010] },
  { id: 'completo', name: 'Mandato completo', text: 'Para quem já sabe jogar. Tudo liberado e três chamados por semana.', days: 28, calls: ['t', 's', '?'] },
  { id: 'colombo', name: 'Destravar a Colombo', text: '14 dias só com chamados de trânsito, a começar pela Avenida Colombo.', days: 14, calls: ['t', 't', 't'], street: 'Colombo' },
  { id: 'onibus', name: 'Só ônibus', text: '14 dias sem mexer em faixa, velocidade ou semáforo. A meta é levar mais gente de ônibus.', days: 14, calls: ['s', 's'], busShare: 0.12,
    blocked: { lanes: 'Neste cenário não se mexe em faixas.', speed: 'Neste cenário não se mexe em velocidade.', signal: 'Neste cenário não se mexe em semáforos.' } },
  { id: 'curto', name: 'Orçamento curto', text: 'O mandato completo com dois terços do caixa. Não dá para fazer tudo: escolha e guarde uma reserva.', days: 28, start: 55, balance: 20_000_000, calls: ['t', 's', '?'] },
  { id: 'livre', name: 'Livre', text: 'Sem chamados, sem eleição. A cidade é sua.', days: 0, calls: [] },
];
export const scenario = (id?: string) => SCENARIOS.find((s) => s.id === id) ?? SCENARIOS[SCENARIOS.length - 1];
