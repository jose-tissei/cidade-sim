/** Barramento pub/sub tipado. Subsistemas NÃO se chamam diretamente quando um evento resolve: emitem e escutam. */
export type Mode = 'car' | 'bus' | 'walk';
export type Purpose = 'work' | 'school' | 'errand' | 'leisure' | 'home';

export interface SimEvents {
  /** a cada passo fixo de simulação (depois de todos os systems.update) */
  'step': { simTime: number; dt: number };
  'minute': { simTime: number; minuteOfDay: number; day: number };
  'hour': { simTime: number; hour: number; day: number };
  /** virada do dia (00:00); day = novo dia */
  'day': { day: number; weekday: number };
  'month': { month: number };
  'speed': { speed: number };
  'trip:start': { agent: number; mode: Mode; purpose: Purpose; distM: number };
  'trip:end': { agent: number; mode: Mode; purpose: Purpose; minutes: number; distM: number };
  /** malha viária alterada (fechar/abrir, velocidade, faixas): roteamento e serviços devem invalidar caches */
  'road:changed': { links: number[]; kind: 'close' | 'open' | 'speed' | 'lanes' };
  /** semáforo instalado, removido ou com tempo alterado nestes nós */
  'signals:changed': { nodes: number[] };
  'facility:added': { id: number; type: number; x: number; y: number };
  /** obra terminada: a unidade `id` abriu */
  'facility:ready': { id: number; type: number };
  'busline:added': { line: number };
  'population:changed': { sector: number; delta: number };
  'budget:day': { revenue: number; expense: number; balance: number };
  'services:updated': { coverage: number[] };
  /** ação do jogador; `nodes` = onde (vazio quando não é uma obra viária) */
  'intervention': { label: string; simTime: number; nodes: number[]; cost: number };
  'intervention:undone': { label: string };
  /** o jogador voltou um lugar ao que era */
  'intervention:reverted': { label: string; nodes: number[] };
  'mandate:call': { id: number; status: 'aberto' | 'medido' | 'resolvido' | 'vencido' };
  'mandate:week': { n: number };
  'mandate:end': { outcome: string };
  /** placar de obra viária pronto */
  'work:result': { index: number };
  'loaded': {};
  /** internos tráfego↔agentes↔transporte */
  'vehicle:arrived': { vehicle: number; owner: number; kind: number };
  'vehicle:blocked': { vehicle: number; owner: number; kind: number };
  'vehicle:stuck': { vehicle: number; owner: number; kind: number };
  'vehicle:busEdge': { vehicle: number; pathIdx: number };
  'transit:alighted': { agent: number };
  'transit:boarded': { agent: number };
}

type Handler<T> = (payload: T) => void;

export class EventBus<E extends object = SimEvents> {
  private handlers = new Map<keyof E, Set<Handler<any>>>();
  on<K extends keyof E>(type: K, fn: Handler<E[K]>): () => void {
    let s = this.handlers.get(type);
    if (!s) this.handlers.set(type, (s = new Set()));
    s.add(fn);
    return () => s!.delete(fn);
  }
  emit<K extends keyof E>(type: K, payload: E[K]): void {
    const s = this.handlers.get(type);
    if (s) for (const fn of s) fn(payload);
  }
  /** nº de ouvintes (útil em testes) */
  count<K extends keyof E>(type: K): number { return this.handlers.get(type)?.size ?? 0; }
}
