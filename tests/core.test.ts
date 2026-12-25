import { describe, it, expect } from 'vitest';
import { EventBus } from '../src/core/events.ts';
import { Engine } from '../src/core/engine.ts';
import { GameClock } from '../src/core/clock.ts';

describe('core/engine', () => {
  it('pub/sub entrega e permite cancelar', () => {
    const b = new EventBus(); let n = 0;
    const off = b.on('speed', () => n++);
    b.emit('speed', { speed: 1 }); off(); b.emit('speed', { speed: 2 });
    expect(n).toBe(1);
  });
  it('relógio: dia/semana/formatação', () => {
    const c = new GameClock(23.5); c.t += 3600;
    expect(c.day).toBe(1); expect(c.weekday).toBe(1); expect(c.format()).toContain('00:30');
  });
  it('engine emite minute/hour/day e respeita pausa', () => {
    const e = new Engine({}, 1, 23.9);
    const seen = { m: 0, h: 0, d: 0 };
    e.bus.on('minute', () => seen.m++); e.bus.on('hour', () => seen.h++); e.bus.on('day', () => seen.d++);
    e.setSpeed(0); expect(e.advance(1)).toBe(0);
    e.setSpeed(60);
    for (let i = 0; i < 60 * 6; i++) e.step(10); // 1 h
    expect(seen.d).toBe(1); expect(seen.h).toBeGreaterThanOrEqual(1); expect(seen.m).toBeGreaterThanOrEqual(59);
  });
  it('systems rodam na ordem de registro', () => {
    const order: string[] = [];
    const e = new Engine({});
    e.register({ name: 'a', update: () => order.push('a') }).register({ name: 'b', update: () => order.push('b') });
    e.step(10); expect(order).toEqual(['a', 'b']);
  });
});
