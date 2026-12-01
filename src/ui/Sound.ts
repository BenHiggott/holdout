// Sound effects, synthesised with the Web Audio API (no audio files yet).
// Like the renderer, this only watches the mission: new tracers become gunshots, blasts become
// explosions and crashes, speech becomes a radio blip, and the helicopter's state drives a rotor
// loop. Sounds off to one side of the view are panned that way and get quieter with distance.

import type { Mission } from '../sim/Mission';
import type { Blast, Tracer } from '../core/entities';
import { TOP_H, VIEW_H, VIEW_W } from './layout';

const STORAGE_KEY = 'holdout.sound.v1';
const MAX_SHOTS_PER_FRAME = 4;

export class Sound {
  private ctx: AudioContext | null = null;
  private out!: GainNode;
  private noise!: AudioBuffer;
  private rotor: { gain: GainNode; stop: () => void } | null = null;
  private heard = new WeakSet<object>();
  private lastSpeech = new WeakMap<object, string>();
  private lastPhase = '';
  private lastChopper = '';
  private _muted = readMuted();

  get muted() { return this._muted; }

  toggleMute() {
    this._muted = !this._muted;
    try { localStorage.setItem(STORAGE_KEY, this._muted ? 'off' : 'on'); } catch { /* storage blocked */ }
    if (this.ctx) this.out.gain.setTargetAtTime(this._muted ? 0 : 0.55, this.ctx.currentTime, 0.05);
    return this._muted;
  }

  /** Call once per frame with the camera's scroll position. */
  update(m: Mission, scrollX: number, scrollY: number, paused: boolean) {
    if (!this.ensure()) return;
    const ctx = this.ctx!;
    if (ctx.state === 'suspended') void ctx.resume();
    const view = { x: scrollX + VIEW_W / 2, y: scrollY + TOP_H + VIEW_H / 2 };
    const place = (x: number, y: number) => {
      const dx = x - view.x, dy = y - view.y;
      const d = Math.hypot(dx, dy);
      return { gain: Math.max(0.12, Math.min(1, 1 - (d - 450) / 1500)), pan: Math.max(-0.9, Math.min(0.9, dx / 800)) };
    };

    let shots = 0;
    for (const t of m.tracers) {
      if (this.heard.has(t)) continue;
      this.heard.add(t);
      if (shots++ < MAX_SHOTS_PER_FRAME) this.shot(t, place(t.x1, t.y1));
    }
    for (const b of m.blasts) {
      if (this.heard.has(b)) continue;
      this.heard.add(b);
      this.blast(b, place(b.x, b.y));
    }
    for (const s of m.soldiers) {
      const text = s.speech?.text ?? '';
      if (text && this.lastSpeech.get(s) !== text) this.radio(place(s.x, s.y));
      this.lastSpeech.set(s, text);
    }
    if (m.phase !== this.lastPhase) {
      if (m.phase === 'wave') this.klaxon();
      if (m.phase === 'extract') this.radio({ gain: 1, pan: 0 }, true);
      this.lastPhase = m.phase;
    }
    if (m.chopper !== this.lastChopper && m.chopper === 'landed') this.radio({ gain: 1, pan: 0 }, true);
    this.lastChopper = m.chopper;
    this.updateRotor(m, place, paused);
  }

  destroy() {
    this.rotor?.stop();
    this.rotor = null;
    void this.ctx?.close();
    this.ctx = null;
  }

  // ───────────────────────────── setup ─────────────────────────────

  private ensure(): boolean {
    if (this.ctx) return true;
    const AC = window.AudioContext ?? (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
    if (!AC) return false;
    try { this.ctx = new AC(); } catch { return false; }
    const ctx = this.ctx;
    const comp = ctx.createDynamicsCompressor();
    comp.threshold.value = -18;
    comp.ratio.value = 6;
    comp.connect(ctx.destination);
    this.out = ctx.createGain();
    this.out.gain.value = this._muted ? 0 : 0.55;
    this.out.connect(comp);
    this.noise = ctx.createBuffer(1, ctx.sampleRate, ctx.sampleRate);
    const data = this.noise.getChannelData(0);
    for (let i = 0; i < data.length; i++) data[i] = Math.random() * 2 - 1;
    return true;
  }

  /** A route from a sound to the speakers: volume and left/right position. */
  private bus(gain: number, pan: number): AudioNode {
    const ctx = this.ctx!;
    const g = ctx.createGain();
    g.gain.value = gain;
    const p = ctx.createStereoPanner();
    p.pan.value = pan;
    g.connect(p).connect(this.out);
    return g;
  }

  /** Filtered noise with a fast attack and an exponential decay. */
  private burst(dest: AudioNode, o: { dur: number; type: BiquadFilterType; freq: number; freqEnd?: number; q?: number; gain: number; delay?: number }) {
    const ctx = this.ctx!;
    const t0 = ctx.currentTime + (o.delay ?? 0);
    const src = ctx.createBufferSource();
    src.buffer = this.noise;
    src.playbackRate.value = 0.8 + Math.random() * 0.4;
    const f = ctx.createBiquadFilter();
    f.type = o.type;
    f.frequency.setValueAtTime(o.freq, t0);
    if (o.freqEnd) f.frequency.exponentialRampToValueAtTime(o.freqEnd, t0 + o.dur);
    f.Q.value = o.q ?? 0.8;
    const g = ctx.createGain();
    g.gain.setValueAtTime(0.0001, t0);
    g.gain.exponentialRampToValueAtTime(o.gain, t0 + 0.004);
    g.gain.exponentialRampToValueAtTime(0.0001, t0 + o.dur);
    src.connect(f).connect(g).connect(dest);
    src.start(t0, Math.random() * 0.5);
    src.stop(t0 + o.dur + 0.05);
  }

  /** A tone sliding from one pitch to another. */
  private tone(dest: AudioNode, o: { type: OscillatorType; freq: number; freqEnd?: number; dur: number; gain: number; delay?: number }) {
    const ctx = this.ctx!;
    const t0 = ctx.currentTime + (o.delay ?? 0);
    const osc = ctx.createOscillator();
    osc.type = o.type;
    osc.frequency.setValueAtTime(o.freq, t0);
    if (o.freqEnd) osc.frequency.exponentialRampToValueAtTime(o.freqEnd, t0 + o.dur);
    const g = ctx.createGain();
    g.gain.setValueAtTime(0.0001, t0);
    g.gain.exponentialRampToValueAtTime(o.gain, t0 + 0.005);
    g.gain.exponentialRampToValueAtTime(0.0001, t0 + o.dur);
    osc.connect(g).connect(dest);
    osc.start(t0);
    osc.stop(t0 + o.dur + 0.05);
  }

  // ───────────────────────────── the sounds ─────────────────────────────

  private shot(t: Tracer, at: { gain: number; pan: number }) {
    const heavy = t.width >= 1.8; // sniper rounds and the like draw a thicker tracer
    const d = this.bus(at.gain * (t.hostile ? 0.5 : 0.6), at.pan);
    if (t.hostile) {
      this.burst(d, { dur: 0.12, type: 'bandpass', freq: 900, freqEnd: 400, q: 1.2, gain: 0.9 });
    } else {
      this.burst(d, { dur: heavy ? 0.28 : 0.09, type: 'bandpass', freq: heavy ? 1300 : 2000, freqEnd: heavy ? 300 : 700, q: 0.9, gain: 1 });
      this.tone(d, { type: 'triangle', freq: heavy ? 150 : 130, freqEnd: 50, dur: heavy ? 0.2 : 0.07, gain: 0.5 });
    }
  }

  private blast(b: Blast, at: { gain: number; pan: number }) {
    const d = this.bus(at.gain, at.pan);
    switch (b.kind) {
      case 'explosion':
        this.burst(d, { dur: 1.1, type: 'lowpass', freq: 900, freqEnd: 80, gain: 1 });
        this.tone(d, { type: 'sine', freq: 70, freqEnd: 28, dur: 0.7, gain: 0.9 });
        break;
      case 'flash':
        this.burst(d, { dur: 0.35, type: 'highpass', freq: 1500, gain: 0.8 });
        this.tone(d, { type: 'sine', freq: 3200, freqEnd: 2600, dur: 1.2, gain: 0.12 });
        break;
      case 'breach':
        this.burst(d, { dur: 0.35, type: 'highpass', freq: 2200, freqEnd: 900, gain: 0.8 });
        this.burst(d, { dur: 0.25, type: 'lowpass', freq: 500, gain: 0.6, delay: 0.02 });
        break;
      case 'built':
        this.burst(d, { dur: 0.08, type: 'lowpass', freq: 700, gain: 0.5 });
        this.burst(d, { dur: 0.08, type: 'lowpass', freq: 600, gain: 0.45, delay: 0.12 });
        break;
      case 'heal':
        this.tone(d, { type: 'sine', freq: 520, freqEnd: 880, dur: 0.35, gain: 0.18 });
        break;
      case 'ping':
        this.tone(d, { type: 'sine', freq: 1400, dur: 0.12, gain: 0.1 });
        break;
    }
  }

  /** A squelch of static and a two-note beep: someone keying the radio. */
  private radio(at: { gain: number; pan: number }, important = false) {
    const d = this.bus(Math.max(0.35, at.gain) * (important ? 0.5 : 0.3), at.pan * 0.5);
    this.burst(d, { dur: 0.09, type: 'bandpass', freq: 2500, q: 2, gain: 0.5 });
    this.tone(d, { type: 'square', freq: important ? 1300 : 1100, dur: 0.05, gain: 0.12, delay: 0.06 });
    this.tone(d, { type: 'square', freq: important ? 1700 : 850, dur: 0.06, gain: 0.12, delay: 0.12 });
  }

  /** A wave is starting. */
  private klaxon() {
    const d = this.bus(0.35, 0);
    for (let i = 0; i < 3; i++) {
      this.tone(d, { type: 'sawtooth', freq: 440, dur: 0.22, gain: 0.25, delay: i * 0.5 });
      this.tone(d, { type: 'sawtooth', freq: 330, dur: 0.22, gain: 0.25, delay: i * 0.5 + 0.25 });
    }
  }

  /** The helicopter: chopping low noise, louder as it comes in, fading as it leaves. */
  private updateRotor(m: Mission, place: (x: number, y: number) => { gain: number; pan: number }, paused: boolean) {
    const ctx = this.ctx!;
    let level = 0;
    if (m.chopper === 'inbound') level = 0.15 + 0.85 * Math.max(0, 1 - m.chopperEta / 25);
    else if (m.chopper === 'landed') level = 1;
    else if (m.chopper === 'departing') level = Math.max(0, m.chopperDepart / 6);
    if (paused) level *= 0.3;
    if (level > 0 && !this.rotor) this.rotor = this.startRotor();
    if (!this.rotor) return;
    const lz = m.grid.lzCenter();
    const at = place(lz.x, lz.y);
    this.rotor.gain.gain.setTargetAtTime(level * at.gain * 0.45, ctx.currentTime, 0.2);
    if (level === 0 && m.chopper === 'none') {
      const r = this.rotor;
      this.rotor = null;
      setTimeout(() => r.stop(), 1500);
    }
  }

  private startRotor() {
    const ctx = this.ctx!;
    const src = ctx.createBufferSource();
    src.buffer = this.noise;
    src.loop = true;
    const f = ctx.createBiquadFilter();
    f.type = 'lowpass';
    f.frequency.value = 260;
    const chop = ctx.createGain();
    chop.gain.value = 0.5;
    const lfo = ctx.createOscillator();
    lfo.type = 'square';
    lfo.frequency.value = 11;
    const depth = ctx.createGain();
    depth.gain.value = 0.45;
    lfo.connect(depth).connect(chop.gain);
    const gain = ctx.createGain();
    gain.gain.value = 0;
    src.connect(f).connect(chop).connect(gain).connect(this.out);
    src.start();
    lfo.start();
    return { gain, stop: () => { try { src.stop(); lfo.stop(); } catch { /* already stopped */ } } };
  }
}

function readMuted(): boolean {
  try { return localStorage.getItem(STORAGE_KEY) === 'off'; } catch { return false; }
}
