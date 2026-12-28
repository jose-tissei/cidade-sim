/** Sons do jogo, todos sintetizados na hora (sem arquivos): trânsito ao fundo e avisos curtos. Os navegadores só tocam depois de um toque ou clique. */
export type Cue = 'resolvido' | 'pronta' | 'obra' | 'vencido';
/** [frequência (Hz), começo (s), duração (s)] */
const CUES: Record<Cue, { wave: OscillatorType; vol: number; notes: [number, number, number][] }> = {
  resolvido: { wave: 'triangle', vol: 0.16, notes: [[659, 0, 0.16], [988, 0.12, 0.45]] },
  pronta: { wave: 'triangle', vol: 0.15, notes: [[523, 0, 0.16], [659, 0.13, 0.16], [784, 0.26, 0.16], [1047, 0.39, 0.6]] },
  obra: { wave: 'square', vol: 0.05, notes: [[180, 0, 0.05], [150, 0.16, 0.05], [180, 0.32, 0.05], [120, 0.55, 0.1]] },
  vencido: { wave: 'sine', vol: 0.16, notes: [[330, 0, 0.25], [247, 0.22, 0.5]] },
};
const KEY = 'cidade-sim:mudo';

export class Sound {
  private ctx: AudioContext | null = null; private road!: GainNode; private tone!: BiquadFilterNode; private last = 0;
  on = (() => { try { return !localStorage.getItem(KEY); } catch { return true; } })();
  constructor() {
    for (const e of ['pointerup', 'keydown'] as const) window.addEventListener(e, () => this.wake(), { passive: true });
    document.addEventListener('visibilitychange', () => { if (document.hidden) void this.ctx?.suspend(); else this.wake(); });
  }
  private wake() {
    if (!this.on || document.hidden) return;
    try { if (!this.ctx) this.start(); else if (this.ctx.state === 'suspended') void this.ctx.resume(); } catch { this.on = false; /* aparelho sem áudio */ }
  }
  /** ruído grave em laço: pneus e motores ao longe */
  private start() {
    const c = (this.ctx = new AudioContext()), n = c.sampleRate * 4, b = c.createBuffer(1, n, c.sampleRate), d = b.getChannelData(0); let v = 0;
    for (let i = 0; i < n; i++) { v = (v + 0.02 * (Math.random() * 2 - 1)) / 1.02; d[i] = v * 3.5; } for (let i = 0; i < 4000; i++) { const t = i / 4000; d[i] = d[i] * t + d[n - 4000 + i] * (1 - t); } // emenda sem estalo
    const s = c.createBufferSource(); s.buffer = b; s.loop = true; s.loopEnd = (n - 4000) / c.sampleRate; this.tone = c.createBiquadFilter(); this.tone.type = 'lowpass'; this.tone.frequency.value = 300; this.road = c.createGain(); this.road.gain.value = 0; s.connect(this.tone).connect(this.road).connect(c.destination); s.start();
  }
  /** `near` 0 = cidade toda, 1 = na calçada; `busy` 0 a 1 = movimento nas ruas */
  ambience(near: number, busy: number, paused: boolean) {
    const now = performance.now(), c = this.ctx; if (!c || now - this.last < 250) return; this.last = now;
    this.road.gain.setTargetAtTime(this.on ? (0.02 + 0.16 * near) * (0.25 + 0.75 * busy) * (paused ? 0.2 : 1) : 0, c.currentTime, 0.4); this.tone.frequency.setTargetAtTime(220 + 900 * near, c.currentTime, 0.4);
  }
  play(k: Cue) {
    const c = this.ctx; if (!this.on || !c || c.state !== 'running') return; const { wave, vol, notes } = CUES[k];
    for (const [f, at, len] of notes) { const o = c.createOscillator(), g = c.createGain(), t = c.currentTime + at; o.type = wave; o.frequency.value = f; g.gain.setValueAtTime(0, t); g.gain.linearRampToValueAtTime(vol, t + 0.012); g.gain.exponentialRampToValueAtTime(0.0005, t + len); o.connect(g).connect(c.destination); o.start(t); o.stop(t + len + 0.05); }
  }
  set(on: boolean) { this.on = on; try { if (on) localStorage.removeItem(KEY); else localStorage.setItem(KEY, '1'); } catch { /* sem armazenamento */ } if (on) this.wake(); this.last = 0; if (on) this.play('resolvido'); }
}
