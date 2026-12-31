import type { World } from '../sim/world.ts';
import { upstream } from '../trafego/previa.ts';
import type { Site } from '../servicos/services-system.ts';

export type LayerId = 'trafego' | 'populacao' | 'cobertura' | 'atratividade' | 'bairros';
/** o que a interface pede para o mapa mostrar */
export interface RenderState {
  /** nós do cruzamento sob o cursor e do selecionado (ferramenta de semáforo) */
  hoverNodes: number[]; selectedNodes: number[];
  layer: LayerId; coverageType: number;
  hoverLink: number; selectedLink: number;
  /** trechos seguidos que mudam juntos na mesma obra, quando o escolhido é um deles */
  stretch: number[];
  /** pontos da linha de ônibus em criação */
  draftStops: [number, number][];
  ghost: { x: number; y: number; type: number } | null;
  /** terrenos à venda; `on` = o escolhido */
  plots: { site: Site; on: boolean }[];
  /** avanço mostrado nas obras (0 a 1) quando o tutorial acelera uma; −1 = o avanço real */
  rush: number;
  /** trechos das duas vias do cruzamento em foco: A (principal) e B (transversal) */
  sides: [number[], number[]] | null;
  /** área pedida por um chamado de serviço */
  zone: { x: number; y: number; r: number } | null;
  /** linha de ônibus em destaque */
  line: number;
  showAgents: boolean; showLots: boolean;
  /** de longe, trocar o chão pelo zoneamento */
  showZones: boolean;
}
/** cores das vias A e B no mapa; amarelo, laranja e vermelho já significam lentidão */
export const SIDE_COLOR = ['#c98bff', '#4cd3f5'];

/** uma cor por grupo de ZONES: claras, para o verde, o amarelo e o vermelho do trânsito saltarem por cima */
export const ZONE_COLOR = ['#f3e3ad', '#efb98a', '#d79a6c', '#e8638c', '#f4a6bd', '#b3a0e0', '#9fc4ea', '#86c58d'];

/** círculo que envolve os nós de um cruzamento */
export function junctionCircle(g: { nodeX: Float32Array; nodeY: Float32Array }, ns: number[]) {
  let x = 0, y = 0, r = 0; for (const n of ns) { x += g.nodeX[n] / ns.length; y += g.nodeY[n] / ns.length; } for (const n of ns) r = Math.max(r, Math.hypot(g.nodeX[n] - x, g.nodeY[n] - y)); return { x, y, r: r + 14 };
}
export function ramp(t: number): string { // 0..1 → azul-escuro→amarelo→vermelho
  t = Math.max(0, Math.min(1, t));
  const r = Math.round(30 + 225 * Math.min(1, t * 1.6)), g = Math.round(40 + 190 * (t < 0.6 ? t / 0.6 : 1 - (t - 0.6) * 1.4)), b = Math.round(90 * (1 - t));
  return `rgb(${r},${Math.max(30, g)},${b})`;
}

/** serviço a pé: laranja = longe, claro = parte dos moradores, azul vivo = perto. Azul-escuro parecia sombra. */
export const COVER = { far: '#ff8420', part: '#f4e4c1', near: '#1fa2ff' };
/** cor do setor para uma parcela atendida (0..1) */
export function coverColor(c: number): string {
  const h = (x: string) => [1, 3, 5].map((i) => parseInt(x.slice(i, i + 2), 16)), t = Math.max(0, Math.min(1, c)) * 2, [a, b] = t < 1 ? [h(COVER.far), h(COVER.part)] : [h(COVER.part), h(COVER.near)], f = t < 1 ? t : t - 1;
  return `rgb(${a.map((x, i) => Math.round(x + (b[i] - x) * f)).join()})`;
}

export interface Side { edges: number[]; name: string; /** outros nomes da mesma via, do outro lado */ also: string[]; links: number[]; /** onde pôr a placa */ x: number; y: number }
/** as vias de um cruzamento, separadas por quem passa junto (com ou sem semáforo) */
export function sidesOf(w: World, nodes: number[]): Side[] {
  const g = w.graph, N = w.traffic.nodes, s = N.at[nodes[0]], E = (s >= 0 ? N.approaches[s] : N.entering(nodes)).slice(); if (!E.length) return [];
  const head = (e: number) => Math.atan2(g.nodeY[g.eTo[e]] - g.nodeY[g.eFrom[e]], g.nodeX[g.eTo[e]] - g.nodeX[g.eFrom[e]]);
  E.sort((a, b) => g.eCls[a] - g.eCls[b] || g.baseLanes[b] - g.baseLanes[a] /* as de origem: A e B não trocam quando o jogador muda uma faixa */ || a - b); const h0 = head(E[0]), side = (e: number) => (s >= 0 ? N.phase[e] : Math.abs(Math.sin(head(e) - h0)) > Math.SQRT1_2 ? 1 : 0);
  // sem semáforo, vias de nomes diferentes na mesma direção ainda são duas vias
  let G = [0, 1].map((k) => E.filter((e) => side(e) === k)); if (!G[1].length && s < 0) { const n0 = g.name(g.eLink[E[0]]); G = [E.filter((e) => g.name(g.eLink[e]) === n0), E.filter((e) => g.name(g.eLink[e]) !== n0)]; }
  const first = new Set(G[0].map((e) => g.name(g.eLink[e])));
  return G.filter((L) => L.length).map((L, k) => {
    let names = [...new Set(L.filter((e) => g.data.nameIdx[g.eLink[e]] >= 0).map((e) => g.name(g.eLink[e])))]; if (k && names.some((n) => !first.has(n))) names = names.filter((n) => !first.has(n));
    const links = new Set<number>(); let x = 0, y = 0;
    L.forEach((e, i) => { // recua 180 m pela mesma via
      let d = 0; for (const c of upstream(w, e, 180)) { links.add(g.eLink[c]); const p: [number, number] = [0, 0]; if (!i && d < 80) { g.pointAt(c, Math.max(0, g.eLen[c] - (80 - d)), p); x = p[0]; y = p[1]; } d += g.eLen[c]; }
    });
    return { edges: L, name: names[0] ?? 'Via sem nome', also: names.slice(1), links: [...links], x, y };
  });
}
