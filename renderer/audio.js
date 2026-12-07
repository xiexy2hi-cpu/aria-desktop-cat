// 极简合成音效：不依赖任何音频资源文件
export class Sound {
  constructor() {
    this.muted = false;
    this.ctx = null;
    this.master = null;
    this.noiseBuf = null;
  }

  ensure() {
    if (this.ctx) return;
    const AC = window.AudioContext || window.webkitAudioContext;
    if (!AC) return;
    this.ctx = new AC();
    this.master = this.ctx.createGain();
    this.master.gain.value = 0.55;
    this.master.connect(this.ctx.destination);

    const len = Math.floor(this.ctx.sampleRate * 1.0);
    const buf = this.ctx.createBuffer(1, len, this.ctx.sampleRate);
    const d = buf.getChannelData(0);
    for (let i = 0; i < len; i++) d[i] = Math.random() * 2 - 1;
    this.noiseBuf = buf;
  }

  play(kind) {
    if (this.muted) return;
    try {
      this.ensure();
      if (!this.ctx) return;
      if (this.ctx.state === 'suspended') this.ctx.resume();
      const fn = this['_' + kind];
      if (fn) fn.call(this);
    } catch (e) {
      /* 静默失败，不影响宠物 */
    }
  }

  _env(gainNode, t, peak, attack, hold, release) {
    const g = gainNode.gain;
    g.cancelScheduledValues(t);
    g.setValueAtTime(0.0001, t);
    g.linearRampToValueAtTime(peak, t + attack);
    g.setValueAtTime(peak, t + attack + hold);
    g.exponentialRampToValueAtTime(0.0001, t + attack + hold + release);
  }

  _purr() {
    const t = this.ctx.currentTime;
    const src = this.ctx.createBufferSource();
    src.buffer = this.noiseBuf;
    src.loop = true;
    const lp = this.ctx.createBiquadFilter();
    lp.type = 'lowpass';
    lp.frequency.value = 280;
    const g = this.ctx.createGain();
    this._env(g, t, 0.16, 0.15, 1.0, 0.5);
    const lfo = this.ctx.createOscillator();
    lfo.frequency.value = 23;
    const lg = this.ctx.createGain();
    lg.gain.value = 0.07;
    lfo.connect(lg).connect(g.gain);
    src.connect(lp).connect(g).connect(this.master);
    src.start(t);
    lfo.start(t);
    src.stop(t + 1.7);
    lfo.stop(t + 1.7);
  }

  _meow() {
    const t = this.ctx.currentTime;
    const o = this.ctx.createOscillator();
    o.type = 'sawtooth';
    o.frequency.setValueAtTime(560, t);
    o.frequency.linearRampToValueAtTime(720, t + 0.06);
    o.frequency.exponentialRampToValueAtTime(330, t + 0.32);
    const f = this.ctx.createBiquadFilter();
    f.type = 'lowpass';
    f.frequency.value = 1600;
    const g = this.ctx.createGain();
    this._env(g, t, 0.1, 0.03, 0.12, 0.18);
    o.connect(f).connect(g).connect(this.master);
    o.start(t);
    o.stop(t + 0.4);
  }

  _chirp() {
    const t = this.ctx.currentTime;
    const o = this.ctx.createOscillator();
    o.type = 'sine';
    o.frequency.setValueAtTime(880, t);
    o.frequency.exponentialRampToValueAtTime(1400, t + 0.08);
    const g = this.ctx.createGain();
    this._env(g, t, 0.05, 0.01, 0.04, 0.1);
    o.connect(g).connect(this.master);
    o.start(t);
    o.stop(t + 0.2);
  }

  _crunch() {
    const t = this.ctx.currentTime;
    const src = this.ctx.createBufferSource();
    src.buffer = this.noiseBuf;
    const bp = this.ctx.createBiquadFilter();
    bp.type = 'bandpass';
    bp.frequency.value = 1800;
    bp.Q.value = 1.2;
    const g = this.ctx.createGain();
    this._env(g, t, 0.09, 0.005, 0.02, 0.06);
    src.connect(bp).connect(g).connect(this.master);
    src.start(t);
    src.stop(t + 0.15, 0.15);
  }

  _hop() {
    const t = this.ctx.currentTime;
    const o = this.ctx.createOscillator();
    o.type = 'sine';
    o.frequency.setValueAtTime(260, t);
    o.frequency.exponentialRampToValueAtTime(620, t + 0.12);
    const g = this.ctx.createGain();
    this._env(g, t, 0.07, 0.01, 0.05, 0.1);
    o.connect(g).connect(this.master);
    o.start(t);
    o.stop(t + 0.22);
  }

  _thud() {
    const t = this.ctx.currentTime;
    const o = this.ctx.createOscillator();
    o.type = 'sine';
    o.frequency.setValueAtTime(120, t);
    o.frequency.exponentialRampToValueAtTime(60, t + 0.16);
    const g = this.ctx.createGain();
    this._env(g, t, 0.13, 0.005, 0.03, 0.14);
    o.connect(g).connect(this.master);
    o.start(t);
    o.stop(t + 0.25);
  }

  _catch() {
    this._chirp();
    setTimeout(() => this.play('crunch'), 220);
  }
}
