// Interface sounds, synthesised with WebAudio (no audio files needed).

let ctx = null;
let master = null;
let enabled = true;

export function setSoundEnabled(v) { enabled = v; }

function audio() {
  if (!ctx) {
    try {
      ctx = new AudioContext({ latencyHint: "interactive" });
      master = ctx.createGain();
      master.gain.value = 0.5;
      const comp = ctx.createDynamicsCompressor();
      master.connect(comp).connect(ctx.destination);
    } catch {
      return null;
    }
  }
  if (ctx.state === "suspended") ctx.resume();
  return ctx;
}

function tone({ freq = 880, to = null, type = "sine", dur = 0.06, gain = 0.08, delay = 0, attack = 0.004 }) {
  const ac = audio();
  if (!ac) return;
  const t0 = ac.currentTime + delay;
  const osc = ac.createOscillator();
  const g = ac.createGain();
  osc.type = type;
  osc.frequency.setValueAtTime(freq, t0);
  if (to) osc.frequency.exponentialRampToValueAtTime(to, t0 + dur);
  g.gain.setValueAtTime(0.0001, t0);
  g.gain.exponentialRampToValueAtTime(gain, t0 + attack);
  g.gain.exponentialRampToValueAtTime(0.0001, t0 + dur);
  osc.connect(g).connect(master);
  osc.start(t0);
  osc.stop(t0 + dur + 0.02);
}

function noise({ dur = 0.3, from = 400, to = 3000, gain = 0.05 }) {
  const ac = audio();
  if (!ac) return;
  const len = Math.floor(ac.sampleRate * dur);
  const buf = ac.createBuffer(1, len, ac.sampleRate);
  const data = buf.getChannelData(0);
  for (let i = 0; i < len; i++) data[i] = (Math.random() * 2 - 1) * (1 - i / len);
  const src = ac.createBufferSource();
  src.buffer = buf;
  const filter = ac.createBiquadFilter();
  filter.type = "bandpass";
  filter.Q.value = 1.4;
  const t0 = ac.currentTime;
  filter.frequency.setValueAtTime(from, t0);
  filter.frequency.exponentialRampToValueAtTime(to, t0 + dur);
  const g = ac.createGain();
  g.gain.setValueAtTime(gain, t0);
  g.gain.exponentialRampToValueAtTime(0.0001, t0 + dur);
  src.connect(filter).connect(g).connect(master);
  src.start();
}

const SOUNDS = {
  move: () => tone({ freq: 1750, to: 1250, type: "triangle", dur: 0.045, gain: 0.035 }),
  edge: () => tone({ freq: 260, to: 200, type: "sine", dur: 0.08, gain: 0.05 }),
  select: () => { tone({ freq: 780, type: "sine", dur: 0.07, gain: 0.07 }); tone({ freq: 1170, type: "sine", dur: 0.1, gain: 0.06, delay: 0.045 }); },
  back: () => tone({ freq: 900, to: 520, type: "sine", dur: 0.09, gain: 0.06 }),
  open: () => { tone({ freq: 523, type: "sine", dur: 0.12, gain: 0.05 }); tone({ freq: 784, type: "sine", dur: 0.16, gain: 0.05, delay: 0.06 }); },
  launch: () => { noise({ dur: 0.45, from: 300, to: 4200, gain: 0.04 }); tone({ freq: 660, to: 1320, type: "sine", dur: 0.35, gain: 0.04 }); },
  toggle: () => tone({ freq: 1400, type: "square", dur: 0.025, gain: 0.02 }),
  error: () => { tone({ freq: 220, type: "triangle", dur: 0.12, gain: 0.07 }); tone({ freq: 196, type: "triangle", dur: 0.16, gain: 0.07, delay: 0.1 }); },
  toast: () => { tone({ freq: 1046, type: "sine", dur: 0.1, gain: 0.04 }); tone({ freq: 1568, type: "sine", dur: 0.14, gain: 0.035, delay: 0.07 }); },
  type: () => tone({ freq: 2200, to: 1800, type: "triangle", dur: 0.02, gain: 0.025 }),
};

export function play(name) {
  if (!enabled) return;
  const fn = SOUNDS[name];
  if (fn) fn();
}
