import { describe, expect, it } from 'vitest';
import { digest, type News } from '../src/render/news.ts';
import { busRows } from '../src/render/call-text.ts';
import type { World } from '../src/sim/world.ts';

const n = (kind: News['kind'], about: string, points = 0, more: Partial<News> = {}): News => ({ kind, about, title: kind, text: `texto ${about}`, brief: `linha ${about}`, points, ok: kind !== 'vencido' && kind !== 'falta', ...more });

describe('avisos: tudo o que chega junto vira um só', () => {
  it('sem novidade, não há aviso', () => expect(digest([])).toBeNull());
  it('uma novidade mantém o texto e o botão dela', () => { const d = digest([n('falta', 'p1', 0, { title: 'Ainda não chegou lá', act: ['chamado:1', 'Voltar ao chamado'] })])!; expect(d.title).toBe('Ainda não chegou lá'); expect(d.text).toBe('texto p1'); expect(d.act).toEqual(['chamado:1', 'Voltar ao chamado']); expect(d.stay).toBe(true); });
  it('pedidos resolvidos juntos somam os pontos', () => { const d = digest([n('resolvido', 'p1', 10), n('resolvido', 'p2', 3)])!; expect(d.title).toBe('2 pedidos resolvidos'); expect(d.text).toContain('+13 de aprovação'); expect(d.cls).toBe('ok'); });
  it('o que custou voto vem antes do que deu certo, e a conta desconta', () => { const d = digest([n('resolvido', 'p1', 3), n('manha', 'p2'), n('vencido', 'p3', -10)])!; expect(d.title).toBe('3 novidades'); expect(d.text.indexOf('linha p3')).toBeLessThan(d.text.indexOf('linha p1')); expect(d.text).toContain('−7 de aprovação'); expect(d.cls).toBe(''); });
  it('a notícia nova sobre o mesmo pedido substitui a velha', () => { const d = digest([n('manha', 'p1'), n('resolvido', 'p1', 10, { title: 'Pedido resolvido' })])!; expect(d.title).toBe('Pedido resolvido'); expect(d.text).toContain('+10'); });
  it('a obra pronta não repete o pedido que ela resolveu', () => { expect(digest([n('pronta', 'u5', 0, { service: 1 }), n('resolvido', 'p1', 3, { service: 1, title: 'Pedido resolvido' })])!.title).toBe('Pedido resolvido'); expect(digest([n('pronta', 'u5', 0, { service: 0 }), n('resolvido', 'p1', 3, { service: 1 })])!.title).toBe('2 novidades'); });
  it('nunca passa de quatro linhas de notícia', () => { const d = digest(Array.from({ length: 7 }, (_, i) => n('manha', `p${i}`)))!; expect(d.text.split('<br>')).toHaveLength(4); expect(d.text).toContain('E mais 4.'); });
});

describe('tela final: ônibus no começo e agora', () => {
  const w = (bus0: number, busShare: number, goal?: number, calls: object[] = []) => ({ mandate: { rules: { busShare: goal }, s: { bus0, busShare, calls } }, transit: { lines: [{ ref: '222' }] } }) as unknown as World;
  it('a oscilação normal de um dia para outro não aparece como queda', () => { const [r] = busRows(w(0.107, 0.106)); expect(r[2]).toBe('igual'); expect(r[3]).toBe(0); });
  it('uma queda ou alta de verdade aparece', () => { expect(busRows(w(0.107, 0.1))[0].slice(2)).toEqual(['10,0%', -1]); expect(busRows(w(0.107, 0.115))[0].slice(2)).toEqual(['11,5%', 1]); });
  it('quando a parcela é a meta do mandato, o número exato continua na tela', () => expect(busRows(w(0.107, 0.106, 0.12))[0][2]).toBe('10,6%'));
  it('a linha que o jogador melhorou aparece com os embarques', () => expect(busRows(w(0.107, 0.106, undefined, [{ kind: 'onibus', line: 0, seen: [2592], base: 1014, now: 2592 }]))[1]).toEqual(['Linha 222, embarques por dia', '1.014', '2.592', 1]));
});
