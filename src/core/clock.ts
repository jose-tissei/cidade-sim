/** Relógio do jogo: segundos simulados desde 00:00 do dia 0 (segunda-feira). */
export const DAY_S = 86400;
export const SPEEDS = [0, 1, 10, 60, 300, 900] as const;

export class GameClock {
  /** segundos simulados totais */
  t = 0;
  speed = 60;
  paused = true;
  constructor(startHour = 5.5) { this.t = startHour * 3600; }
  get day() { return Math.floor(this.t / DAY_S); }
  /** 0 = segunda … 6 = domingo */
  get weekday() { return this.day % 7; }
  get isWeekend() { return this.weekday >= 5; }
  get secOfDay() { return this.t - this.day * DAY_S; }
  get minuteOfDay() { return Math.floor(this.secOfDay / 60); }
  get hour() { return this.secOfDay / 3600; }
  /** simulados por segundo real */
  get rate() { return this.paused ? 0 : this.speed; }
  format(): string {
    const m = this.minuteOfDay;
    const wd = ['seg', 'ter', 'qua', 'qui', 'sex', 'sáb', 'dom'][this.weekday];
    return `dia ${this.day + 1} · ${wd} · ${String(Math.floor(m / 60)).padStart(2, '0')}:${String(m % 60).padStart(2, '0')}`;
  }
}
