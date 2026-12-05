// Touchscreen and mouse: a tap presses the touched item (like Ⓐ), a drag
// scrolls lists with inertia, sliders follow the finger and a tap outside a
// dialog closes it. Edge swipes (home, control center, back) are system
// gestures handled by the server, so they also work inside apps.

import * as focus from "./focus.js";
import { noteActivity, saverActive } from "./overlays/screensaver.js";
import { topLayer } from "./ui.js";

const SLOP = 12;
let down = null;

function scroller(el, axis) {
  for (let p = el; p && p !== document.body; p = p.parentElement) {
    if (p.dataset && p.dataset.scroll === axis) return p;
  }
  return null;
}

function target(el) {
  const f = el && el.closest && el.closest(".focusable");
  return f && focus.focusables().includes(f) ? f : null;
}

function setSlider(d, x) {
  const r = d.slider.getBoundingClientRect();
  d.el.setRatio(Math.min(1, Math.max(0, (x - r.left) / r.width)));
}

function fling(sc, axis, velocity) {
  let v = velocity * 16;
  const step = () => {
    if (Math.abs(v) < 0.6) { sc.style.scrollBehavior = ""; return; }
    if (axis === "x") sc.scrollLeft -= v; else sc.scrollTop -= v;
    v *= 0.94;
    requestAnimationFrame(step);
  };
  requestAnimationFrame(step);
}

export function initTouch() {
  // Activation goes through focus.activate(); real clicks would press twice.
  document.addEventListener("click", (e) => { if (e.isTrusted) { e.preventDefault(); e.stopPropagation(); } }, true);
  document.addEventListener("contextmenu", (e) => e.preventDefault());

  document.addEventListener("pointerdown", (e) => {
    if (e.pointerType === "mouse" && e.button !== 0) return;
    if (saverActive()) { noteActivity(); down = { consumed: true }; return; }
    noteActivity();
    const el = target(e.target);
    const W = innerWidth, H = innerHeight;
    down = {
      x: e.clientX, y: e.clientY, el, raw: e.target, moved: false, axis: null, sc: null,
      lastPos: 0, lastT: performance.now(), v: 0, slider: null,
      edge: e.pointerType === "touch" && (e.clientX < W * 0.04 || e.clientY < H * 0.04 || e.clientY > H * 0.96),
    };
    if (el && el.setRatio) {
      const bar = el.querySelector(".slider");
      if (bar) { down.slider = bar; setSlider(down, e.clientX); }
    }
    if (el) el.classList.add("touching");
  });

  document.addEventListener("pointermove", (e) => {
    if (e.pointerType === "mouse") {
      document.body.classList.add("pointer-mode");
      if (!down) {
        const el = target(e.target);
        if (el && el !== focus.focused()) focus.focus(el, { silent: true });
      }
    }
    const d = down;
    if (!d || d.consumed) return;
    if (d.slider) { setSlider(d, e.clientX); d.moved = true; return; }
    const dx = e.clientX - d.x, dy = e.clientY - d.y;
    if (!d.moved && Math.hypot(dx, dy) > SLOP) {
      d.moved = true;
      if (d.el) d.el.classList.remove("touching");
      if (d.edge) return;
      d.axis = Math.abs(dx) > Math.abs(dy) ? "x" : "y";
      d.sc = scroller(e.target, d.axis);
      if (d.sc) {
        d.sc.style.scrollBehavior = "auto";
        d.start = d.axis === "x" ? d.sc.scrollLeft : d.sc.scrollTop;
        d.lastPos = d.axis === "x" ? e.clientX : e.clientY;
      }
    }
    if (d.moved && d.sc) {
      const pos = d.axis === "x" ? e.clientX : e.clientY;
      const now = performance.now();
      d.v = (pos - d.lastPos) / Math.max(1, now - d.lastT);
      d.lastPos = pos;
      d.lastT = now;
      if (d.axis === "x") d.sc.scrollLeft = d.start - dx; else d.sc.scrollTop = d.start - dy;
    }
  });

  document.addEventListener("pointerup", (e) => {
    const d = down;
    down = null;
    if (!d || d.consumed) return;
    if (d.el) d.el.classList.remove("touching");
    if (d.slider) return;
    if (d.moved) {
      if (d.sc) {
        if (performance.now() - d.lastT < 80) fling(d.sc, d.axis, d.v);
        else d.sc.style.scrollBehavior = "";
      }
      return;
    }
    if (d.el) {
      focus.focus(d.el, { silent: true });
      d.el.classList.add("pressed");
      setTimeout(() => d.el.classList.remove("pressed"), 140);
      focus.activate(d.el);
      return;
    }
    const layer = topLayer();
    const cls = d.raw && d.raw.classList;
    if (layer && cls && (cls.contains("scrim") || cls.contains("dialog-wrap") || cls.contains("layer"))) {
      if (layer.onBack) layer.onBack(); else layer.close();
    }
  });

  document.addEventListener("pointercancel", () => {
    if (down && down.el) down.el.classList.remove("touching");
    down = null;
  });
}
