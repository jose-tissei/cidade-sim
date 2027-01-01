import type { World } from '../sim/world.ts';

/** controle de um cruzamento num instante: semáforo; verde da via A (s) e se ele é automático; faixas de cada trecho, com o nome da rua */
export interface Setup { light: boolean; green: number; auto: boolean; lanes: [number, number, string][] }
/** esperas previstas (s por carro): no total e em cada via */
export interface Waits { all: number; sides: number[] }
/** uma mudança do jogador (com a espera prevista antes e depois dela, se havia manhã gravada) ou uma manhã medida */
export type Entry =
  | { kind: 'mudou'; t: number; title: string; cost: number; was?: Waits; now?: Waits; /** semáforo novo ou retirado: [menor, maior] espera provável */ range?: [number, number] }
  | { kind: 'manha'; t: number; real: number };
/** tudo o que o jogador fez num cruzamento, em ordem. Continua depois de "Voltar como estava". Vai no jogo salvo. */
export interface Diary { nodes: number[]; names: string[]; entries: Entry[] }

const KEEP = 40, PLACES = 60;
export const diaryOf = (L: Diary[], nodes: number[]) => L.find((d) => d.nodes.some((n) => nodes.includes(n)));

export function setupOf(w: World, nodes: number[], links: number[]): Setup {
  const N = w.traffic.nodes, g = w.graph, s = N.at[nodes[0]];
  return { light: s >= 0, green: s >= 0 ? Math.round(N.mainGreen(s)) : 0, auto: s >= 0 && !N.manual[s], lanes: links.map((l) => [l, g.eLanes[g.linkFwd[l]], g.name(l)]) };
}
/** o que mudou, em palavras; '' = nada. `total`: segundos que as duas vias dividem */
export function describe(a: Setup, b: Setup, total: number): string {
  const out: string[] = [];
  if (a.light !== b.light) out.push(b.light ? 'Instalou semáforo' : 'Retirou o semáforo');
  else if (b.light && b.auto && !a.auto) out.push('Sinal no automático');
  else if (b.light && !b.auto && (a.auto || a.green !== b.green)) out.push(a.green === b.green ? `Fixou o sinal: A ${b.green} s, B ${total - b.green} s` : `Sinal: A ${a.green} → ${b.green} s, B ${total - a.green} → ${total - b.green} s`);
  const seen = new Set<string>(); for (const [l, n, name] of b.lanes) { const was = a.lanes.find((x) => x[0] === l)?.[1]; if (was === undefined || was === n) continue; const t = `${name}: ${was} → ${n} ${n > 1 ? 'faixas' : 'faixa'} por sentido`; if (!seen.has(t)) { seen.add(t); out.push(t); } }
  return out.join('. ');
}
export function note(L: Diary[], nodes: number[], names: string[], e: Entry) {
  let d = diaryOf(L, nodes); if (!d) { L.push((d = { nodes: [...nodes], names, entries: [] })); if (L.length > PLACES) L.shift(); }
  d.names = names; for (const n of nodes) if (!d.nodes.includes(n)) d.nodes.push(n); d.entries.push(e); if (d.entries.length > KEEP) d.entries.shift();
}
/** fecha a manhã: anota a espera medida onde o jogador mexeu antes de o pico começar. Sem mudança nova, só enquanto há pedido aberto ali. */
export function morning(L: Diary[], t: number, start: number, calls: { nodes: number[] }[], wait: (nodes: number[]) => number) {
  for (const d of L) {
    const last = d.entries.at(-1), c = calls.find((c) => c.nodes.some((n) => d.nodes.includes(n))); if (!last || (last.kind === 'mudou' ? last.t > start : !c)) continue; // mudou no meio do pico: a medida mistura as duas situações
    const real = wait(c?.nodes ?? d.nodes); if (Number.isFinite(real)) { d.entries.push({ kind: 'manha', t, real }); if (d.entries.length > KEEP) d.entries.shift(); }
  }
}
