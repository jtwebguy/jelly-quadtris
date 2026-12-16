// Tiny WebAudio synth for squishy jelly sounds. No assets needed.
let ctx = null;
let master = null;
let muted = false;
try { muted = localStorage.getItem('jq-muted') === '1'; } catch (e) { /* storage unavailable */ }

function ensure() {
  if (!ctx) {
    const AC = window.AudioContext || window.webkitAudioContext;
    if (!AC) return null;
    ctx = new AC();
    master = ctx.createGain();
    master.gain.value = muted ? 0 : 0.35;
    master.connect(ctx.destination);
  }
  if (ctx.state === 'suspended') ctx.resume();
  return ctx;
}

// Shared context + master volume for the music module.
export function audioOut() {
  const c = ensure();
  return c ? { ctx: c, master } : null;
}

function blip({ f0 = 440, f1 = f0, dur = 0.08, type = 'sine', vol = 0.5, delay = 0 }) {
  const c = ensure();
  if (!c || muted) return;
  const t = c.currentTime + delay;
  const o = c.createOscillator();
  const g = c.createGain();
  o.type = type;
  o.frequency.setValueAtTime(f0, t);
  o.frequency.exponentialRampToValueAtTime(Math.max(20, f1), t + dur);
  g.gain.setValueAtTime(0.0001, t);
  g.gain.exponentialRampToValueAtTime(vol, t + 0.008);
  g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
  o.connect(g).connect(master);
  o.start(t);
  o.stop(t + dur + 0.02);
}

export const sfx = {
  unlock: () => ensure(),
  move: () => blip({ f0: 620, f1: 560, dur: 0.04, type: 'triangle', vol: 0.15 }),
  rotate: () => blip({ f0: 500, f1: 820, dur: 0.07, type: 'sine', vol: 0.25 }),
  spin: () => { blip({ f0: 220, f1: 660, dur: 0.18, type: 'sine', vol: 0.3 }); blip({ f0: 330, f1: 990, dur: 0.16, type: 'triangle', vol: 0.12, delay: 0.03 }); },
  blocked: () => blip({ f0: 160, f1: 120, dur: 0.12, type: 'square', vol: 0.12 }),
  lock: () => blip({ f0: 300, f1: 90, dur: 0.12, type: 'sine', vol: 0.45 }),
  drop: () => { blip({ f0: 900, f1: 120, dur: 0.14, type: 'sine', vol: 0.35 }); blip({ f0: 140, f1: 60, dur: 0.18, type: 'triangle', vol: 0.4, delay: 0.05 }); },
  clear: (n) => {
    const notes = [523, 659, 784, 1047, 1319];
    for (let i = 0; i < Math.min(n + 1, 5); i++) blip({ f0: notes[i], f1: notes[i] * 1.01, dur: 0.18, type: 'triangle', vol: 0.3, delay: i * 0.07 });
  },
  stale: () => { blip({ f0: 180, f1: 70, dur: 0.35, type: 'sawtooth', vol: 0.18 }); blip({ f0: 90, f1: 50, dur: 0.4, type: 'square', vol: 0.1, delay: 0.05 }); },
  level: () => [392, 523, 659, 784].forEach((f, i) => blip({ f0: f, dur: 0.15, type: 'square', vol: 0.1, delay: i * 0.08 })),
  over: () => [392, 330, 262, 196].forEach((f, i) => blip({ f0: f, f1: f * 0.97, dur: 0.3, type: 'triangle', vol: 0.3, delay: i * 0.16 })),
  toggle() {
    muted = !muted;
    try { localStorage.setItem('jq-muted', muted ? '1' : '0'); } catch (e) { /* ignore */ }
    if (master) master.gain.value = muted ? 0 : 0.35;
    return muted;
  },
  get muted() { return muted; },
};
