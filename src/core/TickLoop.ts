import { performance } from 'node:perf_hooks';

export type TickCallback = (deltaMs: number) => void;

/**
 * Boucle de ticks haute précision à 20 TPS (50 ms par défaut) avec compensation
 * automatique de dérive temporelle basée sur `performance.now()`.
 */
export class TickLoop {
  private readonly intervalMs: number;
  private running: boolean = false;
  private timer: NodeJS.Timeout | null = null;
  private nextTickTime: number = 0;
  private lastTickTime: number = 0;
  private readonly listeners: Set<TickCallback> = new Set();

  constructor(tps: number = 20) {
    if (tps <= 0) {
      throw new RangeError('Le nombre de TPS doit être strictement positif.');
    }
    this.intervalMs = 1000 / tps;
  }

  public isRunning(): boolean {
    return this.running;
  }

  /**
   * Ajoute un callback appelé à chaque tick (50 ms).
   */
  public onTick(callback: TickCallback): () => void {
    this.listeners.add(callback);
    return () => this.listeners.delete(callback);
  }

  /**
   * Démarre la boucle à compensation de dérive.
   */
  public start(): void {
    if (this.running) return;
    this.running = true;

    const now = performance.now();
    this.lastTickTime = now;
    this.nextTickTime = now + this.intervalMs;

    this.scheduleNext();
  }

  /**
   * Arrête proprement la boucle de ticks.
   */
  public stop(): void {
    this.running = false;
    if (this.timer !== null) {
      clearTimeout(this.timer);
      this.timer = null;
    }
  }

  private scheduleNext(): void {
    if (!this.running) return;

    const now = performance.now();
    const delay = Math.max(0, this.nextTickTime - now);

    this.timer = setTimeout(() => this.step(), delay);
  }

  private step(): void {
    if (!this.running) return;

    const now = performance.now();
    const deltaMs = now - this.lastTickTime;
    this.lastTickTime = now;

    for (const listener of this.listeners) {
      try {
        listener(deltaMs);
      } catch (err) {
        console.error('[TickLoop] Erreur lors de l’exécution d’un tick:', err);
      }
    }

    this.nextTickTime += this.intervalMs;

    // Protection contre un rattrapage en rafale si l'event loop a subi un blocage important (> 5 ticks)
    const afterStep = performance.now();
    if (afterStep - this.nextTickTime > this.intervalMs * 5) {
      this.nextTickTime = afterStep + this.intervalMs;
    }

    this.scheduleNext();
  }
}
