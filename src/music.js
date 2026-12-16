// "Jelly Bounce" — an original, happy chiptune generated live with WebAudio.
// Pulse-wave lead, 12.5% pulse arpeggio, triangle bass and noise drums,
// scheduled ahead of time so it stays in time even when frames drop.
import { audioOut } from './audio.js?v=2';

const NOTE = { C: 0, 'C#': 1, D: 2, 'D#': 3, E: 4, F: 5, 'F#': 6, G: 7, 'G#': 8, A: 9, 'A#': 10, B: 11 };
function freq(name) {
  const m = /^([A-G]#?)(\d)$/.exec(name);
  const midi = (+m[2] + 1) * 12 + NOTE[m[1]];
  return 440 * Math.pow(2, (midi - 69) / 12);
}

// Melody in eighth notes: note name, '-' holds the previous note, '.' is a rest.
const A = [
  'E5 . G5 . C6 - B5 G5',
  'D5 . G5 . B5 - A5 G5',
  'C5 . E5 . A5 - G5 E5',
  'F5 . A5 G5 F5 E5 D5 .',
  'E5 . G5 . C6 - B5 G5',
  'D5 . G5 . B5 - D6 B5',
  'C6 - A5 - E5 G5 A5 B5',
  'C6 - G5 - E5 - . .',
];
const B = [
  'E5 G5 E5 C5 D5 E5 G5 .',
  'B4 D5 G5 D5 B4 D5 G5 A5',
  'C6 - A5 - E5 - A5 B5',
  'A5 - F5 - G5 - - .',
  'E5 G5 E5 C5 D5 E5 G5 .',
  'B4 D5 G5 A5 B5 - D6 -',
  'C6 B5 A5 G5 F5 E5 D5 E5',
  'C5 - - . G4 - . .',
];
// One chord per bar (root + triad) for bass and arpeggio.
const CHORDS_A = ['C', 'G', 'Am', 'F', 'C', 'G', 'Am', 'C'];
const CHORDS_B = ['C', 'G', 'Am', 'F', 'C', 'G', 'F', 'C'];
const TRIADS = {
  C: ['C', 'E', 'G'], G: ['G', 'B', 'D'], Am: ['A', 'C', 'E'], F: ['F', 'A', 'C'],
};

function parseBars(bars) {
  const steps = [];
  for (const bar of bars) for (const t of bar.split(/\s+/)) steps.push(t);
  return steps;
}
const SONG = [
  { mel: parseBars(A), chords: CHORDS_A },
  { mel: parseBars(B), chords: CHORDS_B },
];

let pulse25 = null, pulse12 = null, noiseBuf = null;
function pulseWave(ctx, duty) {
  const n = 32, real = new Float32Array(n), imag = new Float32Array(n);
  for (let i = 1; i < n; i++) {
    real[i] = Math.sin(2 * Math.PI * i * duty) / (i * Math.PI);
    imag[i] = (1 - Math.cos(2 * Math.PI * i * duty)) / (i * Math.PI);
  }
  return ctx.createPeriodicWave(real, imag);
}

let bus = null;
let enabled = true;
try { enabled = localStorage.getItem('jq-music') !== '0'; } catch (e) { /* storage unavailable */ }
let playing = false;
let timer = null;
let step = 0;            // 16th-note counter within the whole song
let nextTime = 0;
let bpm = 140;

function setup() {
  const out = audioOut();
  if (!out) return null;
  const { ctx, master } = out;
  if (!bus) {
    bus = ctx.createGain();
    bus.gain.value = 0.85;
    bus.connect(master);
    pulse25 = pulseWave(ctx, 0.25);
    pulse12 = pulseWave(ctx, 0.125);
    noiseBuf = ctx.createBuffer(1, ctx.sampleRate * 0.5, ctx.sampleRate);
    const d = noiseBuf.getChannelData(0);
    for (let i = 0; i < d.length; i++) d[i] = Math.random() * 2 - 1;
  }
  return ctx;
}

function tone(ctx, { f, t, dur, wave, type = 'square', vol, decayTo = 0.6, vibrato = 0 }) {
  const o = ctx.createOscillator();
  const g = ctx.createGain();
  if (wave) o.setPeriodicWave(wave); else o.type = type;
  o.frequency.setValueAtTime(f, t);
  if (vibrato) {
    const lfo = ctx.createOscillator(), lg = ctx.createGain();
    lfo.frequency.value = 6; lg.gain.value = f * vibrato;
    lfo.connect(lg).connect(o.frequency);
    lfo.start(t + Math.min(0.12, dur * 0.5)); lfo.stop(t + dur + 0.05);
  }
  g.gain.setValueAtTime(0.0001, t);
  g.gain.exponentialRampToValueAtTime(vol, t + 0.005);
  g.gain.exponentialRampToValueAtTime(vol * decayTo, t + Math.min(dur * 0.6, 0.15));
  g.gain.setValueAtTime(vol * decayTo, t + Math.max(0.01, dur - 0.03));
  g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
  o.connect(g).connect(bus);
  o.start(t);
  o.stop(t + dur + 0.02);
}

function drum(ctx, kind, t) {
  if (kind === 'kick') {
    const o = ctx.createOscillator(), g = ctx.createGain();
    o.type = 'sine';
    o.frequency.setValueAtTime(150, t);
    o.frequency.exponentialRampToValueAtTime(45, t + 0.12);
    g.gain.setValueAtTime(0.7, t);
    g.gain.exponentialRampToValueAtTime(0.0001, t + 0.16);
    o.connect(g).connect(bus);
    o.start(t); o.stop(t + 0.18);
    return;
  }
  const s = ctx.createBufferSource();
  s.buffer = noiseBuf;
  const f = ctx.createBiquadFilter();
  const g = ctx.createGain();
  const snare = kind === 'snare';
  f.type = snare ? 'bandpass' : 'highpass';
  f.frequency.value = snare ? 1800 : 7000;
  const len = snare ? 0.13 : 0.035;
  g.gain.setValueAtTime(snare ? 0.35 : 0.12, t);
  g.gain.exponentialRampToValueAtTime(0.0001, t + len);
  s.connect(f).connect(g).connect(bus);
  s.start(t); s.stop(t + len + 0.01);
}

function scheduleStep(ctx, t) {
  const sixteenth = 60 / bpm / 4;
  const stepsPerSection = 8 * 16;
  const section = SONG[Math.floor(step / stepsPerSection) % SONG.length];
  const s = step % stepsPerSection;
  const bar = Math.floor(s / 16);
  const inBar = s % 16;
  const chord = section.chords[bar];
  const triad = TRIADS[chord];

  // Lead: eighth notes on even 16ths.
  if (inBar % 2 === 0) {
    const i = s / 2;
    const n = section.mel[i];
    if (n !== '-' && n !== '.') {
      let len = 1;
      while (section.mel[i + len] === '-') len++;
      tone(ctx, { f: freq(n), t, dur: len * 2 * sixteenth * 0.92, wave: pulse25, vol: 0.16, vibrato: len > 1 ? 0.012 : 0 });
    }
  }

  // Arpeggio: chord tones bouncing up and down every 16th.
  const arpOrder = [0, 1, 2, 1];
  const an = triad[arpOrder[inBar % 4]];
  const aOct = inBar % 8 < 4 ? 4 : 5;
  tone(ctx, { f: freq(an + aOct), t, dur: sixteenth * 0.8, wave: pulse12, vol: 0.045, decayTo: 0.3 });

  // Bass: bouncy root/octave on eighths, fifth on the "and" of beat 4.
  if (inBar % 2 === 0) {
    const root = triad[0];
    const name = inBar === 14 ? triad[2] + '3' : (inBar % 4 === 0 ? root + '2' : root + '3');
    tone(ctx, { f: freq(name), t, dur: sixteenth * 1.7, type: 'triangle', vol: 0.32, decayTo: 0.8 });
  }

  // Drums
  if (inBar === 0 || inBar === 8 || inBar === 10) drum(ctx, 'kick', t);
  if (inBar === 4 || inBar === 12) drum(ctx, 'snare', t);
  if (inBar % 2 === 1 || (section === SONG[1] && inBar % 2 === 0 && inBar % 4 !== 0)) drum(ctx, 'hat', t);
  // little fill at the end of every 4 bars
  if (bar % 4 === 3 && inBar >= 13) drum(ctx, 'snare', t);
}

function pump() {
  const ctx = setup();
  if (!ctx || !playing) return;
  while (nextTime < ctx.currentTime + 0.15) {
    scheduleStep(ctx, nextTime);
    nextTime += 60 / bpm / 4;
    step++;
  }
}

export const music = {
  start(fromTop = false) {
    if (fromTop) step = 0;
    if (!enabled || playing) return;
    const ctx = setup();
    if (!ctx) return;
    playing = true;
    bus.gain.cancelScheduledValues(ctx.currentTime);
    bus.gain.setValueAtTime(0.85, ctx.currentTime);
    nextTime = ctx.currentTime + 0.06;
    pump();
    timer = setInterval(pump, 25);
  },
  stop() {
    playing = false;
    clearInterval(timer);
    timer = null;
    if (bus) {
      const ctx = bus.context;
      bus.gain.cancelScheduledValues(ctx.currentTime);
      bus.gain.setValueAtTime(bus.gain.value, ctx.currentTime);
      bus.gain.linearRampToValueAtTime(0.0001, ctx.currentTime + 0.15);
    }
  },
  setLevel(level) {
    bpm = Math.min(184, 140 + (level - 1) * 4);
  },
  toggle() {
    enabled = !enabled;
    try { localStorage.setItem('jq-music', enabled ? '1' : '0'); } catch (e) { /* ignore */ }
    return enabled;
  },
  get enabled() { return enabled; },
};
