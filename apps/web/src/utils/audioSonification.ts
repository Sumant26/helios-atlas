/**
 * Lightweight zero-dependency Web Audio API sonification for pulsar spin rates
 * and orbital radio Doppler pass sweeps. Safe under SSR and jsdom tests.
 */

function getAudioContextCtor(): (new () => AudioContext) | null {
  if (typeof window === 'undefined') return null;
  const w = window as unknown as {
    AudioContext?: new () => AudioContext;
    webkitAudioContext?: new () => AudioContext;
  };
  return w.AudioContext ?? w.webkitAudioContext ?? null;
}

export function playPulsarSound(
  freqHz: number,
  durationSec = 4,
  onEnded?: () => void,
): () => void {
  const Ctx = getAudioContextCtor();
  if (!Ctx) {
    onEnded?.();
    return () => undefined;
  }

  const ctx = new Ctx();
  const clampedFreq = Math.max(1.2, Math.min(48, freqHz));
  const periodSec = 1 / clampedFreq;

  const master = ctx.createGain();
  master.gain.setValueAtTime(0.18, ctx.currentTime);
  master.connect(ctx.destination);

  let stopped = false;
  const start = ctx.currentTime + 0.02;
  const totalBeats = Math.min(200, Math.floor(durationSec / periodSec));

  for (let i = 0; i < totalBeats; i++) {
    const t = start + i * periodSec;
    const osc = ctx.createOscillator();
    const g = ctx.createGain();
    osc.type = 'triangle';
    osc.frequency.setValueAtTime(clampedFreq > 20 ? 320 : 210, t);
    g.gain.setValueAtTime(0.001, t);
    g.gain.exponentialRampToValueAtTime(0.45, t + 0.008);
    g.gain.exponentialRampToValueAtTime(0.001, t + Math.min(0.06, periodSec * 0.7));
    osc.connect(g);
    g.connect(master);
    osc.start(t);
    osc.stop(t + Math.min(0.07, periodSec * 0.75));
  }

  const timer = window.setTimeout(() => {
    if (!stopped) {
      stopped = true;
      void ctx.close().catch(() => undefined);
      onEnded?.();
    }
  }, durationSec * 1000 + 120);

  return () => {
    if (stopped) return;
    stopped = true;
    window.clearTimeout(timer);
    void ctx.close().catch(() => undefined);
    onEnded?.();
  };
}

export function playDopplerSweep(
  maxShiftKhz = 3.2,
  durationSec = 3.8,
  onEnded?: () => void,
): () => void {
  const Ctx = getAudioContextCtor();
  if (!Ctx) {
    onEnded?.();
    return () => undefined;
  }

  const ctx = new Ctx();
  const now = ctx.currentTime + 0.02;
  const osc = ctx.createOscillator();
  const gain = ctx.createGain();

  const shiftHz = Math.max(40, Math.min(450, Math.abs(maxShiftKhz) * 75));
  osc.type = 'sine';
  osc.frequency.setValueAtTime(680 + shiftHz, now);
  osc.frequency.exponentialRampToValueAtTime(680, now + durationSec * 0.5);
  osc.frequency.exponentialRampToValueAtTime(Math.max(120, 680 - shiftHz), now + durationSec);

  gain.gain.setValueAtTime(0.001, now);
  gain.gain.exponentialRampToValueAtTime(0.14, now + 0.25);
  gain.gain.setValueAtTime(0.14, now + durationSec - 0.35);
  gain.gain.exponentialRampToValueAtTime(0.001, now + durationSec);

  osc.connect(gain);
  gain.connect(ctx.destination);
  osc.start(now);
  osc.stop(now + durationSec + 0.05);

  let stopped = false;
  const timer = window.setTimeout(() => {
    if (!stopped) {
      stopped = true;
      void ctx.close().catch(() => undefined);
      onEnded?.();
    }
  }, durationSec * 1000 + 100);

  return () => {
    if (stopped) return;
    stopped = true;
    window.clearTimeout(timer);
    void ctx.close().catch(() => undefined);
    onEnded?.();
  };
}
