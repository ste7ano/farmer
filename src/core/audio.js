// Procedural WebAudio engine: synthesized SFX + layered ambient zones
// (wind, birds, water, rain). No audio assets; everything is generated.

export class AudioEngine {
  constructor() {
    this.ctx = null;
    this.master = null;
    this.sfxGain = null;
    this.ambGain = null;
    this.volume = 0.8;
    this.layers = {};        // ambient layer gains
    this.birdTimer = 0;
    this.cricketTimer = 0;
    this.noiseBuf = null;
    this.lastStep = 0;
  }

  ensure() {
    if (this.ctx) return true;
    try {
      this.ctx = new (window.AudioContext || window.webkitAudioContext)();
      this.master = this.ctx.createGain();
      this.master.gain.value = this.volume;
      this.master.connect(this.ctx.destination);
      this.sfxGain = this.ctx.createGain();
      this.sfxGain.connect(this.master);
      this.ambGain = this.ctx.createGain();
      this.ambGain.gain.value = 0.55;
      this.ambGain.connect(this.master);
      this.noiseBuf = this.makeNoise();
      this.startAmbientLayers();
      return true;
    } catch { return false; }
  }

  setVolume(v) {
    this.volume = v;
    if (this.master) this.master.gain.value = v;
  }

  makeNoise() {
    const len = this.ctx.sampleRate * 2;
    const buf = this.ctx.createBuffer(1, len, this.ctx.sampleRate);
    const d = buf.getChannelData(0);
    for (let i = 0; i < len; i++) d[i] = Math.random() * 2 - 1;
    return buf;
  }

  noiseSource(loop = true) {
    const s = this.ctx.createBufferSource();
    s.buffer = this.noiseBuf;
    s.loop = loop;
    return s;
  }

  // ---- ambient layers: constant sources whose gains are driven per-frame ----
  startAmbientLayers() {
    const mk = (build) => {
      const g = this.ctx.createGain();
      g.gain.value = 0;
      g.connect(this.ambGain);
      build(g);
      return g;
    };
    // wind: pink-ish noise through wandering lowpass
    this.layers.wind = mk((g) => {
      const src = this.noiseSource();
      const lp = this.ctx.createBiquadFilter();
      lp.type = 'lowpass'; lp.frequency.value = 420; lp.Q.value = 0.4;
      const lfo = this.ctx.createOscillator();
      const lfoG = this.ctx.createGain();
      lfo.frequency.value = 0.13; lfoG.gain.value = 190;
      lfo.connect(lfoG); lfoG.connect(lp.frequency);
      src.connect(lp); lp.connect(g);
      src.start(); lfo.start();
    });
    // water: soft brook — low rumble + gentle high hush (not harsh radio static)
    this.layers.water = mk((g) => {
      // soft low body (stream undercurrent)
      const srcLo = this.noiseSource();
      const lp = this.ctx.createBiquadFilter();
      lp.type = 'lowpass'; lp.frequency.value = 380; lp.Q.value = 0.5;
      const loG = this.ctx.createGain();
      loG.gain.value = 0.55;
      srcLo.connect(lp); lp.connect(loG); loG.connect(g);
      srcLo.start();
      // quiet high trickle
      const srcHi = this.noiseSource();
      const bp = this.ctx.createBiquadFilter();
      bp.type = 'bandpass'; bp.frequency.value = 2400; bp.Q.value = 0.55;
      const hiG = this.ctx.createGain();
      hiG.gain.value = 0.22;
      // slow gentle sway — not a warble
      const lfo = this.ctx.createOscillator();
      const lfoG = this.ctx.createGain();
      lfo.type = 'sine'; lfo.frequency.value = 0.18; lfoG.gain.value = 180;
      lfo.connect(lfoG); lfoG.connect(bp.frequency);
      srcHi.connect(bp); bp.connect(hiG); hiG.connect(g);
      srcHi.start(); lfo.start();
    });
    // rain: broadband noise, highpassed
    this.layers.rain = mk((g) => {
      const src = this.noiseSource();
      const hp = this.ctx.createBiquadFilter();
      hp.type = 'highpass'; hp.frequency.value = 1400;
      const lp = this.ctx.createBiquadFilter();
      lp.type = 'lowpass'; lp.frequency.value = 7200;
      src.connect(hp); hp.connect(lp); lp.connect(g);
      src.start();
    });
    // engine: low sawtooth hum, pitch follows speed via detune
    this.layers.engine = mk((g) => {
      const osc = this.ctx.createOscillator();
      osc.type = 'sawtooth'; osc.frequency.value = 55;
      const lp = this.ctx.createBiquadFilter();
      lp.type = 'lowpass'; lp.frequency.value = 260;
      osc.connect(lp); lp.connect(g);
      osc.start();
      this.engineOsc = osc;
    });
  }

  // levels: {wind, water, rain, birds, crickets} all 0..1
  updateAmbience(levels, dt) {
    if (!this.ctx) return;
    const t = this.ctx.currentTime;
    const set = (layer, v, s = 0.8) => {
      if (this.layers[layer]) this.layers[layer].gain.setTargetAtTime(v, t, s);
    };
    set('wind', 0.028 + levels.wind * 0.10);
    // keep water quiet — a distant brook, never a roar
    set('water', levels.water * 0.045, 1.2);
    set('rain', levels.rain * 0.30);
    // engine hum while driving (levels.engine = 0..1 speed fraction)
    const eng = levels.engine || 0;
    set('engine', eng > 0 ? 0.05 + eng * 0.06 : 0, 0.12);
    if (this.engineOsc && eng > 0) this.engineOsc.frequency.setTargetAtTime(48 + eng * 60, t, 0.15);

    // birds: scheduled chirps
    this.birdTimer -= dt;
    if (levels.birds > 0.02 && this.birdTimer <= 0) {
      this.chirp(levels.birds);
      this.birdTimer = 0.7 + Math.random() * (4.5 - levels.birds * 3.2);
    }
    this.cricketTimer -= dt;
    if (levels.crickets > 0.02 && this.cricketTimer <= 0) {
      this.cricket(levels.crickets);
      this.cricketTimer = 0.35 + Math.random() * 1.4;
    }
  }

  chirp(level) {
    const t = this.ctx.currentTime;
    const n = 2 + Math.floor(Math.random() * 3);
    const base = 2400 + Math.random() * 1800;
    for (let i = 0; i < n; i++) {
      const o = this.ctx.createOscillator();
      const g = this.ctx.createGain();
      o.type = 'sine';
      const st = t + i * (0.09 + Math.random() * 0.05);
      o.frequency.setValueAtTime(base + Math.random() * 500, st);
      o.frequency.exponentialRampToValueAtTime(base * (0.75 + Math.random() * 0.4), st + 0.07);
      g.gain.setValueAtTime(0, st);
      g.gain.linearRampToValueAtTime(0.014 * level * (0.6 + Math.random() * 0.6), st + 0.015);
      g.gain.exponentialRampToValueAtTime(0.0001, st + 0.1);
      o.connect(g); g.connect(this.ambGain);
      o.start(st); o.stop(st + 0.12);
    }
  }

  cricket(level) {
    const t = this.ctx.currentTime;
    const o = this.ctx.createOscillator();
    const g = this.ctx.createGain();
    o.type = 'triangle';
    o.frequency.value = 4200 + Math.random() * 600;
    const n = 4 + Math.floor(Math.random() * 4);
    g.gain.setValueAtTime(0, t);
    for (let i = 0; i < n; i++) {
      const st = t + i * 0.05;
      g.gain.setValueAtTime(0.0001, st);
      g.gain.linearRampToValueAtTime(0.006 * level, st + 0.01);
      g.gain.linearRampToValueAtTime(0.0001, st + 0.04);
    }
    o.connect(g); g.connect(this.ambGain);
    o.start(t); o.stop(t + n * 0.05 + 0.05);
  }

  // ------------------------------------------------------------------- SFX
  env(dur, peak = 0.2, a = 0.01) {
    const g = this.ctx.createGain();
    const t = this.ctx.currentTime;
    g.gain.setValueAtTime(0, t);
    g.gain.linearRampToValueAtTime(peak, t + a);
    g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
    g.connect(this.sfxGain);
    return g;
  }

  thud(freq = 90, dur = 0.14, peak = 0.3) {
    if (!this.ctx) return;
    const o = this.ctx.createOscillator();
    o.type = 'sine';
    const t = this.ctx.currentTime;
    o.frequency.setValueAtTime(freq, t);
    o.frequency.exponentialRampToValueAtTime(freq * 0.45, t + dur);
    o.connect(this.env(dur, peak));
    o.start(t); o.stop(t + dur + 0.02);
  }

  noiseBurst(dur, filterFreq, peak = 0.18, type = 'lowpass', q = 0.8) {
    if (!this.ctx) return;
    const s = this.noiseSource(false);
    const f = this.ctx.createBiquadFilter();
    f.type = type; f.frequency.value = filterFreq; f.Q.value = q;
    s.connect(f); f.connect(this.env(dur, peak, 0.004));
    const t = this.ctx.currentTime;
    s.start(t); s.stop(t + dur + 0.02);
  }

  tone(freq, dur, peak = 0.1, type = 'triangle', slide = 1) {
    if (!this.ctx) return;
    const o = this.ctx.createOscillator();
    o.type = type;
    const t = this.ctx.currentTime;
    o.frequency.setValueAtTime(freq, t);
    if (slide !== 1) o.frequency.exponentialRampToValueAtTime(freq * slide, t + dur);
    o.connect(this.env(dur, peak));
    o.start(t); o.stop(t + dur + 0.02);
  }

  // named game sounds --------------------------------------------------------
  play(name) {
    if (!this.ctx) return;
    switch (name) {
      case 'hoe': this.noiseBurst(0.12, 500, 0.2); this.thud(120, 0.12, 0.24); break;
      case 'water': this.noiseBurst(0.28, 1300, 0.1, 'bandpass', 1.6); break;
      case 'plant': this.noiseBurst(0.08, 900, 0.08); this.tone(520, 0.08, 0.05, 'sine', 1.3); break;
      case 'harvest': this.tone(660, 0.09, 0.09, 'triangle', 1.5); this.noiseBurst(0.06, 2400, 0.05, 'highpass'); break;
      case 'chop': this.noiseBurst(0.1, 800, 0.22); this.thud(180, 0.1, 0.2); break;
      case 'chopFall': this.noiseBurst(0.5, 400, 0.22); this.thud(70, 0.4, 0.28); break;
      case 'mine': this.noiseBurst(0.08, 2600, 0.16, 'highpass'); this.thud(220, 0.08, 0.16); break;
      case 'rockBreak': this.noiseBurst(0.3, 1800, 0.2, 'highpass'); this.thud(100, 0.2, 0.2); break;
      case 'coin': this.tone(880, 0.07, 0.07, 'square'); this.tone(1320, 0.12, 0.06, 'square'); break;
      case 'buy': this.tone(660, 0.08, 0.06, 'square'); this.tone(990, 0.1, 0.06, 'square'); break;
      case 'error': this.tone(180, 0.15, 0.08, 'square', 0.8); break;
      case 'click': this.tone(1200, 0.035, 0.05, 'square'); break;
      case 'open': this.noiseBurst(0.09, 700, 0.07); this.tone(440, 0.08, 0.04, 'sine', 1.2); break;
      case 'eat': this.noiseBurst(0.1, 600, 0.1); this.tone(330, 0.1, 0.05, 'sine', 0.8); break;
      case 'place': this.thud(240, 0.09, 0.14); break;
      case 'pickup': this.tone(740, 0.06, 0.06, 'sine', 1.4); break;
      case 'egg': this.tone(560, 0.06, 0.06, 'sine', 1.25); this.tone(840, 0.09, 0.05, 'sine', 1.1); break;
      case 'sleep': this.tone(320, 0.5, 0.06, 'sine', 0.5); break;
      case 'chime': this.tone(1046, 0.3, 0.05, 'sine'); this.tone(1568, 0.5, 0.03, 'sine'); break;
      case 'moo': this.tone(160, 0.5, 0.09, 'sawtooth', 0.72); break;
      case 'baa': this.tone(420, 0.35, 0.07, 'sawtooth', 0.85); break;
      case 'oink': this.noiseBurst(0.12, 400, 0.12, 'bandpass', 2.5); this.tone(190, 0.12, 0.07, 'sawtooth', 0.8); break;
      case 'cluck': this.tone(900, 0.05, 0.06, 'square', 0.7); this.tone(620, 0.07, 0.04, 'square', 0.9); break;
      case 'refill': this.noiseBurst(0.35, 900, 0.1, 'bandpass', 1.8); this.tone(300, 0.3, 0.04, 'sine', 1.6); break;
      case 'craft': this.thud(300, 0.07, 0.12); this.tone(620, 0.09, 0.05, 'triangle', 1.3); this.tone(930, 0.12, 0.04, 'triangle', 1.15); break;
      case 'rustle': this.noiseBurst(0.14, 1100, 0.1, 'bandpass', 1.4); break;
      case 'doorOpen': this.thud(200, 0.08, 0.1); this.noiseBurst(0.08, 900, 0.05); break;
      case 'thud': this.thud(90, 0.18, 0.24); this.noiseBurst(0.12, 500, 0.14); break;
      case 'furnaceLight': this.noiseBurst(0.4, 600, 0.1, 'bandpass', 1.2); this.tone(140, 0.3, 0.05, 'sawtooth', 0.8); break;
    }
  }

  footstep(surface, running) {
    if (!this.ctx) return;
    const now = this.ctx.currentTime;
    if (now - this.lastStep < (running ? 0.21 : 0.3)) return;
    this.lastStep = now;
    switch (surface) {
      case 'grass': this.noiseBurst(0.05, 900, 0.05); break;
      case 'path': this.noiseBurst(0.05, 1600, 0.06, 'bandpass', 1.2); break;
      case 'soil': this.noiseBurst(0.06, 500, 0.06); break;
      default: this.noiseBurst(0.05, 1100, 0.05); break;
    }
  }
}
