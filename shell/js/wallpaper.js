// Live wallpaper: domain-warped noise rendered by a WebGL fragment shader.
// It is drawn at a fraction of the screen resolution and stretched by CSS,
// which keeps it soft and very cheap even on small mini-PCs.

export const THEMES = {
  glacier: { colors: ["#03091a", "#0c2c52", "#3fb6e8", "#d8f1ff"], tint: ["rgba(90,190,255,.32)", "rgba(190,230,255,.18)"] },
  aurora: { colors: ["#03060f", "#0a3a3a", "#22e3a6", "#8f63ff"], tint: ["rgba(60,230,170,.25)", "rgba(140,100,255,.22)"] },
  ocean: { colors: ["#010513", "#082a63", "#1d7fe0", "#00e0ff"], tint: ["rgba(30,130,230,.3)", "rgba(0,220,255,.18)"] },
  sunset: { colors: ["#100310", "#4c0d2e", "#ff6a3d", "#ffc477"], tint: ["rgba(255,110,70,.28)", "rgba(255,190,120,.18)"] },
  graphite: { colors: ["#050506", "#1b1c20", "#575a66", "#c4c6d2"], tint: ["rgba(200,205,220,.14)", "rgba(140,145,160,.12)"] },
  forest: { colors: ["#020d08", "#0b3320", "#2ba868", "#c9ec6c"], tint: ["rgba(60,190,110,.24)", "rgba(200,236,110,.14)"] },
};

const VERT = `attribute vec2 p; void main(){ gl_Position = vec4(p, 0.0, 1.0); }`;

const FRAG = `
precision mediump float;
uniform vec2 res;
uniform float t;
uniform vec3 c0, c1, c2, c3;
uniform float energy;

float hash(vec2 p) { p = fract(p * vec2(123.34, 456.21)); p += dot(p, p + 45.32); return fract(p.x * p.y); }
float noise(vec2 p) {
  vec2 i = floor(p), f = fract(p);
  vec2 u = f * f * (3.0 - 2.0 * f);
  return mix(mix(hash(i), hash(i + vec2(1.0, 0.0)), u.x),
             mix(hash(i + vec2(0.0, 1.0)), hash(i + vec2(1.0, 1.0)), u.x), u.y);
}
float fbm(vec2 p) {
  float v = 0.0, a = 0.5;
  mat2 m = mat2(1.6, 1.2, -1.2, 1.6);
  for (int i = 0; i < 5; i++) { v += a * noise(p); p = m * p; a *= 0.5; }
  return v;
}
void main() {
  vec2 uv = gl_FragCoord.xy / res;
  vec2 p = (gl_FragCoord.xy - 0.5 * res) / res.y * 1.7;
  float tt = t * 0.022 * energy;
  vec2 q = vec2(fbm(p + vec2(0.0, tt)), fbm(p + vec2(5.2, 1.3) - tt));
  vec2 r = vec2(fbm(p + 3.2 * q + vec2(1.7, 9.2) + 1.3 * tt), fbm(p + 3.2 * q + vec2(8.3, 2.8) - 1.1 * tt));
  float f = fbm(p + 2.6 * r);
  vec3 col = mix(c0, c1, smoothstep(0.1, 0.85, f));
  col = mix(col, c2, smoothstep(0.42, 1.05, length(q)) * 0.85);
  col = mix(col, c3, smoothstep(0.62, 0.98, r.y) * 0.55);
  // liquid caustics: thin bright ridges where the warp folds
  float ridge = 1.0 - abs(sin((f + r.x) * 9.0 + tt * 6.0));
  col += c3 * pow(ridge, 14.0) * 0.022;
  // keep the bottom (where the shelves are) calmer and darker
  col *= mix(0.62, 1.0, smoothstep(0.0, 0.75, uv.y));
  col *= 0.82 + 0.3 * smoothstep(1.25, 0.15, length(uv - vec2(0.62, 0.7)));
  gl_FragColor = vec4(col, 1.0);
}`;

function hex(c) {
  const n = parseInt(c.slice(1), 16);
  return [(n >> 16) / 255, ((n >> 8) & 255) / 255, (n & 255) / 255];
}

export class Wallpaper {
  constructor(canvas) {
    this.canvas = canvas;
    this.theme = "glacier";
    this.from = THEMES.glacier.colors.map(hex);
    this.to = this.from;
    this.mix = 1;
    this.energy = 1;
    this.paused = false;
    this.fps = 30;
    this.last = 0;
    this.t0 = performance.now() - 120000 * Math.random();
    this.gl = canvas.getContext("webgl", { antialias: false, alpha: false, powerPreference: "low-power" });
    if (!this.gl) {
      canvas.style.background = "radial-gradient(80% 80% at 70% 20%, #1b4a7a, #050a18)";
      return;
    }
    this.init();
    this.resize();
    window.addEventListener("resize", () => this.resize());
    requestAnimationFrame((ts) => this.frame(ts));
  }

  init() {
    const gl = this.gl;
    const compile = (type, src) => {
      const s = gl.createShader(type);
      gl.shaderSource(s, src);
      gl.compileShader(s);
      if (!gl.getShaderParameter(s, gl.COMPILE_STATUS)) console.error(gl.getShaderInfoLog(s));
      return s;
    };
    const prog = gl.createProgram();
    gl.attachShader(prog, compile(gl.VERTEX_SHADER, VERT));
    gl.attachShader(prog, compile(gl.FRAGMENT_SHADER, FRAG));
    gl.linkProgram(prog);
    gl.useProgram(prog);
    const buf = gl.createBuffer();
    gl.bindBuffer(gl.ARRAY_BUFFER, buf);
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 3, -1, -1, 3]), gl.STATIC_DRAW);
    const loc = gl.getAttribLocation(prog, "p");
    gl.enableVertexAttribArray(loc);
    gl.vertexAttribPointer(loc, 2, gl.FLOAT, false, 0, 0);
    this.u = Object.fromEntries(["res", "t", "c0", "c1", "c2", "c3", "energy"].map((n) => [n, gl.getUniformLocation(prog, n)]));
  }

  resize() {
    const scale = 0.22;
    this.canvas.width = Math.max(160, Math.round(innerWidth * scale));
    this.canvas.height = Math.max(90, Math.round(innerHeight * scale));
    if (this.gl) this.gl.viewport(0, 0, this.canvas.width, this.canvas.height);
  }

  setTheme(name) {
    if (!THEMES[name]) name = "glacier";
    if (name === this.theme && this.mix >= 1) return;
    const current = this.colors();
    this.theme = name;
    this.from = current;
    this.to = THEMES[name].colors.map(hex);
    this.mix = 0;
    const [a, b] = THEMES[name].tint;
    document.documentElement.style.setProperty("--theme-tint-a", a);
    document.documentElement.style.setProperty("--theme-tint-b", b);
  }

  colors() {
    const k = Math.min(1, this.mix);
    const e = k * k * (3 - 2 * k);
    return this.from.map((c, i) => c.map((v, j) => v + (this.to[i][j] - v) * e));
  }

  setEnergy(v) { this.energy = v; }
  setPaused(v) { this.paused = v; }
  setFps(v) { this.fps = v; }

  frame(ts) {
    requestAnimationFrame((t) => this.frame(t));
    if (this.paused || document.hidden) return;
    if (ts - this.last < 1000 / this.fps) return;
    this.last = ts;
    if (this.mix < 1) this.mix += 0.025;
    const gl = this.gl;
    const cols = this.colors();
    gl.uniform2f(this.u.res, this.canvas.width, this.canvas.height);
    gl.uniform1f(this.u.t, (ts - this.t0) / 1000);
    gl.uniform1f(this.u.energy, this.energy);
    ["c0", "c1", "c2", "c3"].forEach((n, i) => gl.uniform3fv(this.u[n], cols[i]));
    gl.drawArrays(gl.TRIANGLES, 0, 3);
  }
}

/** CSS preview of a theme (settings cards, onboarding). */
export function themePreview(name) {
  const c = (THEMES[name] || THEMES.glacier).colors;
  return `radial-gradient(70% 80% at 70% 25%, ${c[2]}cc, transparent 65%),
          radial-gradient(60% 60% at 20% 80%, ${c[3]}55, transparent 70%),
          linear-gradient(160deg, ${c[1]}, ${c[0]})`;
}
