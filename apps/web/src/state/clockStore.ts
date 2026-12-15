type Listener = (timeMs: number) => void;

class SimulationClockStore {
  private timeMs = Date.now();
  private playbackRate = 1;
  private playing = true;
  private live = true;
  private rafId: number | null = null;
  private lastTickPerf = 0;
  private visibilityBound = false;
  private readonly listeners = new Set<Listener>();
  private readonly stateListeners = new Set<() => void>();

  getSnapshot(): {
    timeMs: number;
    playbackRate: number;
    playing: boolean;
    live: boolean;
  } {
    return {
      timeMs: this.timeMs,
      playbackRate: this.playbackRate,
      playing: this.playing,
      live: this.live,
    };
  }

  subscribeTime(fn: Listener): () => void {
    this.listeners.add(fn);
    this.bindVisibility();
    this.ensureLoop();
    return () => {
      this.listeners.delete(fn);
      if (this.listeners.size === 0 && this.rafId !== null) {
        cancelAnimationFrame(this.rafId);
        this.rafId = null;
      }
    };
  }

  subscribeState(fn: () => void): () => void {
    this.stateListeners.add(fn);
    return () => {
      this.stateListeners.delete(fn);
    };
  }

  setPlaying(playing: boolean): void {
    this.playing = playing;
    if (!playing) this.live = false;
    this.lastTickPerf = performance.now();
    this.notifyState();
  }

  setPlaybackRate(rate: number): void {
    this.playbackRate = rate;
    this.live = rate === 1 && this.playing && Math.abs(this.timeMs - Date.now()) < 5000;
    this.notifyState();
  }

  setTimeMs(timeMs: number): void {
    this.timeMs = timeMs;
    this.live = false;
    this.notifyTime();
    this.notifyState();
  }

  resetToLive(): void {
    this.timeMs = Date.now();
    this.playbackRate = 1;
    this.playing = true;
    this.live = true;
    this.lastTickPerf = performance.now();
    this.notifyTime();
    this.notifyState();
  }

  private bindVisibility(): void {
    if (this.visibilityBound || typeof document === 'undefined') return;
    this.visibilityBound = true;
    document.addEventListener('visibilitychange', () => {
      if (document.hidden) {
        if (this.rafId !== null) {
          cancelAnimationFrame(this.rafId);
          this.rafId = null;
        }
      } else if (this.listeners.size > 0) {
        this.lastTickPerf = performance.now();
        this.ensureLoop();
      }
    });
  }

  private ensureLoop(): void {
    if (typeof window === 'undefined' || this.rafId !== null) return;
    if (typeof document !== 'undefined' && document.hidden) return;
    this.lastTickPerf = performance.now();

    const loop = (now: number) => {
      const dtMs = Math.min(100, Math.max(0, now - this.lastTickPerf));
      this.lastTickPerf = now;

      if (this.playing) {
        if (this.live && this.playbackRate === 1) {
          this.timeMs = Date.now();
        } else {
          this.timeMs += dtMs * this.playbackRate;
        }
        this.notifyTime();
      }
      this.rafId = requestAnimationFrame(loop);
    };

    this.rafId = requestAnimationFrame(loop);
  }

  private notifyTime(): void {
    for (const fn of this.listeners) {
      fn(this.timeMs);
    }
  }

  private notifyState(): void {
    for (const fn of this.stateListeners) {
      fn();
    }
  }
}

export const clockStore = new SimulationClockStore();
