/* Web Audio 合成音效引擎：坦克开火 / 弹射 / 爆炸 / 地雷 / 道具 / 回合提示 */
(() => {
  'use strict';
  const KEY = 'wy-tank-sound';
  let ctx = null;
  let master = null;
  let enabled = true;
  try {
    const v = localStorage.getItem(KEY);
    if (v === '0') enabled = false;
  } catch (e) { /* 忽略 */ }

  function ensure() {
    const AC = window.AudioContext || window.webkitAudioContext;
    if (!AC) return false;
    if (!ctx) {
      ctx = new AC();
      master = ctx.createGain();
      master.gain.value = enabled ? 0.85 : 0.0001;
      const comp = ctx.createDynamicsCompressor();
      comp.threshold.value = -18;
      comp.ratio.value = 3.5;
      master.connect(comp);
      comp.connect(ctx.destination);
    }
    if (ctx.state === 'suspended') ctx.resume();
    return true;
  }

  let noiseBuf = null;
  function getNoise() {
    if (noiseBuf) return noiseBuf;
    const len = Math.floor(ctx.sampleRate * 1.2);
    noiseBuf = ctx.createBuffer(1, len, ctx.sampleRate);
    const d = noiseBuf.getChannelData(0);
    for (let i = 0; i < len; i += 1) d[i] = Math.random() * 2 - 1;
    return noiseBuf;
  }

  function tone(o) {
    if (!enabled || !ctx) return;
    const t0 = ctx.currentTime + (o.delay || 0);
    const dur = o.dur || 0.1;
    const osc = ctx.createOscillator();
    const g = ctx.createGain();
    osc.type = o.type || 'sine';
    osc.frequency.setValueAtTime(o.f || 440, t0);
    if (o.to) osc.frequency.exponentialRampToValueAtTime(Math.max(20, o.to), t0 + dur);
    g.gain.setValueAtTime(0.0001, t0);
    g.gain.exponentialRampToValueAtTime(o.gain || 0.06, t0 + (o.attack || 0.005));
    g.gain.exponentialRampToValueAtTime(0.0001, t0 + dur);
    osc.connect(g);
    g.connect(master);
    osc.start(t0);
    osc.stop(t0 + dur + 0.04);
  }

  function noise(o) {
    if (!enabled || !ctx) return;
    const t0 = ctx.currentTime + (o.delay || 0);
    const dur = o.dur || 0.2;
    const src = ctx.createBufferSource();
    src.buffer = getNoise();
    const f = ctx.createBiquadFilter();
    f.type = o.filter || 'lowpass';
    f.frequency.setValueAtTime(o.freq || 900, t0);
    if (o.toFreq) f.frequency.exponentialRampToValueAtTime(o.toFreq, t0 + dur);
    f.Q.value = o.q || 0.8;
    const g = ctx.createGain();
    g.gain.setValueAtTime(o.gain || 0.08, t0);
    g.gain.exponentialRampToValueAtTime(0.0001, t0 + dur);
    src.connect(f);
    f.connect(g);
    g.connect(master);
    src.start(t0);
    src.stop(t0 + dur + 0.05);
  }

  function unlock() {
    if (ensure() && enabled && master.gain.value < 0.1) {
      master.gain.setTargetAtTime(0.85, ctx.currentTime, 0.1);
    }
  }

  document.addEventListener('pointerdown', unlock, true);
  document.addEventListener('keydown', unlock, true);

  const lastBounceAt = { t: 0 };
  window.TankAudio = {
    get enabled() { return enabled; },
    toggle() {
      enabled = !enabled;
      try { localStorage.setItem(KEY, enabled ? '1' : '0'); } catch (e) { /* 忽略 */ }
      if (ensure()) master.gain.setTargetAtTime(enabled ? 0.85 : 0.0001, ctx.currentTime, 0.06);
      return enabled;
    },
    unlock,
    click() { if (ensure()) tone({ f: 640, to: 920, dur: 0.06, type: 'triangle', gain: 0.04 }); },
    shoot() {
      if (!ensure() || !enabled) return;
      tone({ f: 180, to: 52, dur: 0.14, type: 'sawtooth', gain: 0.09 });
      noise({ dur: 0.11, freq: 1600, toFreq: 280, gain: 0.1 });
    },
    bounce() {
      if (!ensure() || !enabled) return;
      const now = performance.now();
      if (now - lastBounceAt.t < 45) return;
      lastBounceAt.t = now;
      const f = 1500 + Math.random() * 600;
      tone({ f, to: f * 0.8, dur: 0.06, type: 'square', gain: 0.022 });
      tone({ f: f * 1.7, dur: 0.04, gain: 0.016 });
    },
    explode(big) {
      if (!ensure() || !enabled) return;
      noise({ dur: big ? 0.75 : 0.38, freq: big ? 1100 : 900, toFreq: 80, gain: big ? 0.22 : 0.12 });
      tone({ f: 110, to: 28, dur: big ? 0.55 : 0.3, type: 'sine', gain: big ? 0.14 : 0.08 });
    },
    mineBeep(fast) {
      if (!ensure() || !enabled) return;
      tone({ f: fast ? 2200 : 1600, dur: 0.035, type: 'sine', gain: 0.022 });
    },
    mineDrop() {
      if (!ensure() || !enabled) return;
      tone({ f: 380, to: 190, dur: 0.09, type: 'square', gain: 0.04 });
    },
    shield() {
      if (!ensure() || !enabled) return;
      tone({ f: 320, to: 980, dur: 0.22, type: 'sine', gain: 0.05 });
    },
    pickup() {
      if (!ensure() || !enabled) return;
      [660, 880, 1320].forEach((f, i) => tone({ f, dur: 0.12, type: 'triangle', gain: 0.05, delay: i * 0.05 }));
    },
    count(go) {
      if (!ensure() || !enabled) return;
      if (go) {
        tone({ f: 660, to: 880, dur: 0.26, type: 'triangle', gain: 0.08 });
        tone({ f: 1320, dur: 0.2, gain: 0.04, delay: 0.05 });
      } else {
        tone({ f: 440, dur: 0.11, type: 'triangle', gain: 0.06 });
      }
    },
    llm() {
      if (!ensure() || !enabled) return;
      tone({ f: 980, to: 1420, dur: 0.09, gain: 0.03 });
      tone({ f: 1420, dur: 0.08, gain: 0.02, delay: 0.09 });
    },
    win() {
      if (!ensure() || !enabled) return;
      [523.25, 659.25, 783.99, 1046.5].forEach((f, i) => {
        tone({ f, dur: 0.45, type: 'triangle', gain: 0.06, delay: i * 0.1 });
      });
    }
  };
})();
