/** O que aconteceu com os pedidos e obras do jogador. Tudo o que chega junto vira UM aviso. */
export interface News {
  kind: 'vencido' | 'falta' | 'resolvido' | 'manha' | 'obra' | 'pronta';
  /** pedido ou obra de que se fala: uma notícia nova sobre o mesmo assunto substitui a anterior */
  about: string;
  title: string; text: string;
  /** a mesma notícia em uma linha, para quando há várias */
  brief: string;
  points: number; ok: boolean; service?: number; act?: [string, string]; secs?: number;
}
export interface Digest { title: string; text: string; cls: string; stay: boolean; secs?: number; act?: [string, string] }
/** o que pede ação ou custou voto vem primeiro */
const ORDER = ['vencido', 'falta', 'resolvido', 'manha', 'obra', 'pronta'];
const MAX = 4;
const pts = (n: number) => (n ? `<b>${n > 0 ? '+' : '−'}${Math.abs(n)} de aprovação</b>` : '');

/** sem repetição: só a última notícia de cada assunto, e a obra pronta some quando o pedido que ela resolve já está na lista */
export function tidy(L: News[]): News[] {
  const M = new Map<string, News>(); for (const n of L) { M.delete(n.about); M.set(n.about, n); }
  const R = [...M.values()]; return R.filter((n) => n.kind !== 'pronta' || !R.some((r) => r.kind === 'resolvido' && r.service === n.service)).sort((a, b) => ORDER.indexOf(a.kind) - ORDER.indexOf(b.kind));
}
export function digest(all: News[]): Digest | null {
  const L = tidy(all); if (!L.length) return null; const sum = L.reduce((a, n) => a + n.points, 0), ok = L.every((n) => n.ok);
  if (L.length === 1) { const n = L[0]; return { title: n.title, text: [n.text, pts(sum)].filter(Boolean).join('<br>'), cls: ok ? 'ok' : '', stay: !n.secs, secs: n.secs, act: n.act }; }
  const same = L.every((n) => n.kind === 'resolvido'), show = L.slice(0, L.length > MAX ? MAX - 1 : MAX), rest = L.length - show.length;
  return { title: same ? `${L.length} pedidos resolvidos` : `${L.length} novidades`, text: [...show.map((n) => (same ? n.brief : `<b>${n.title}.</b> ${n.brief}`)), rest ? `E mais ${rest}.` : '', pts(sum)].filter(Boolean).join('<br>'), cls: ok ? 'ok' : '', stay: true, act: ['aba:chamados', 'Ver os pedidos'] };
}
