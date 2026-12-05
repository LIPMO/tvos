// Views, overlay layers, dialogs, menus, toasts and the volume OSD.

import { clear, glyph, h, hints, svg } from "./dom.js";
import * as focus from "./focus.js";
import { t } from "./i18n.js";
import { liquid, sweep } from "./liquid.js";
import { play } from "./sound.js";

// ------------------------------------------------------------------ views

const views = new Map();
let currentView = null;
const history = [];

export function registerView(view) {
  views.set(view.id, view);
}

export function view() {
  return currentView;
}

export function showView(id, params = {}, { push = true } = {}) {
  const next = views.get(id);
  if (!next) throw new Error(`unknown view ${id}`);
  const root = document.getElementById("views");
  if (!next.el) {
    next.el = h(`section.view.${id}`);
    root.append(next.el);
  }
  if (currentView && currentView !== next) {
    if (push) history.push(currentView.id);
    currentView.el.classList.remove("active");
    currentView.leave && currentView.leave();
    focus.popScope(currentView.el, false);
  }
  currentView = next;
  focus.pushScope(next.el);
  next.enter(params);
  requestAnimationFrame(() => next.el.classList.add("active"));
  document.body.dataset.view = id;
}

export function back() {
  const prev = history.pop() || "home";
  showView(prev, {}, { push: false });
  play("back");
}

export function resetHistory() {
  history.length = 0;
}

// ----------------------------------------------------------------- layers

const layers = [];

export function topLayer() {
  return layers[layers.length - 1] || null;
}

export function hasLayers() {
  return layers.length > 0;
}

/**
 * Open an overlay. `content` is appended inside a full-screen layer.
 * Returns {el, close}. Options: scrim, onAction(action)->bool, onBack(),
 * onClose(), focus (selector or element), className.
 */
export function openLayer(content, opts = {}) {
  const el = h(`div.layer${opts.className ? "." + opts.className : ""}`);
  if (opts.scrim !== false) el.append(h("div.scrim"));
  el.append(content);
  document.getElementById("layers").append(el);
  const layer = {
    el,
    onAction: opts.onAction,
    onBack: opts.onBack,
    closed: false,
    close(silent = false) {
      if (layer.closed) return;
      layer.closed = true;
      const i = layers.indexOf(layer);
      if (i >= 0) layers.splice(i, 1);
      focus.popScope(el, true);
      el.classList.add("closing");
      setTimeout(() => { el.remove(); sweep(); }, 260);
      if (!silent) play("back");
      opts.onClose && opts.onClose();
    },
  };
  layers.push(layer);
  focus.pushScope(el);
  requestAnimationFrame(() => {
    if (opts.focus instanceof Element) focus.focus(opts.focus, { silent: true, instant: true });
    else focus.focusFirst(el, opts.focus);
  });
  return layer;
}

export function closeAllLayers() {
  while (layers.length) layers[layers.length - 1].close(true);
}

// ---------------------------------------------------------------- dialogs

/**
 * dialog({title, body, icon, colors, actions:[{label, value, danger, primary}]})
 * resolves with the chosen value, or null when dismissed with B.
 */
export function dialog({ title, body, icon, colors, actions, onOpen }) {
  return new Promise((resolve) => {
    let done = false;
    const finish = (value) => {
      if (done) return;
      done = true;
      layer.close(value !== null);
      resolve(value);
    };
    const buttons = actions.map((a) =>
      h(`button.button.focusable${a.danger ? ".danger" : ""}${a.primary ? ".primary" : ""}`,
        { activate: () => { play(a.danger ? "toggle" : "select"); finish(a.value); } },
        a.icon ? svg(a.icon) : null, a.label));
    const card = h("div.dialog.glass",
      icon ? h("div.d-icon", { vars: colors ? { "--c1": colors[0], "--c2": colors[1] } : {} }, svg(icon)) : null,
      h("h2", title),
      body ? h("p", body) : null,
      h("div.d-actions", buttons));
    const wrap = h("div.dialog-wrap", card);
    const layer = openLayer(wrap, { onBack: () => finish(null), className: "dialog-layer" });
    liquid(card);
    play("open");
    onOpen && onOpen(card, finish);
  });
}

export function confirm(title, body, confirmLabel, opts = {}) {
  return dialog({
    title, body, icon: opts.icon, colors: opts.colors,
    actions: [
      { label: confirmLabel, value: true, danger: opts.danger },
      { label: t("common.cancel"), value: false },
    ],
  }).then((v) => v === true);
}

/** A list picker: resolves with the chosen option value (or null). */
export function picker({ title, options, value }) {
  return new Promise((resolve) => {
    let done = false;
    const finish = (v) => {
      if (done) return;
      done = true;
      layer.close(v !== null);
      resolve(v);
    };
    const rows = options.map((o) =>
      h("div.row.focusable", { data: { key: String(o.value) }, activate: () => { play("select"); finish(o.value); } },
        o.icon ? h("span.row-icon", { vars: o.colors ? { "--c1": o.colors[0], "--c2": o.colors[1] } : {} }, svg(o.icon)) : null,
        h("span.row-label", o.label, o.sub ? h("small", o.sub) : null),
        o.value === value ? svg("check", "chevron") : null));
    const list = h("div.list.picker-list", { data: { scroll: "y" } }, rows);
    list.style.maxHeight = "60vh";
    list.style.overflow = "hidden";
    list.style.padding = "0.4rem";
    const card = h("div.dialog.glass", { style: { textAlign: "left", width: "44rem" } },
      h("h2", { style: { textAlign: "center" } }, title), list);
    const layer = openLayer(h("div.dialog-wrap", card), {
      onBack: () => finish(null),
      focus: rows[Math.max(0, options.findIndex((o) => o.value === value))],
    });
    liquid(card);
    play("open");
  });
}

// ------------------------------------------------------------ context menu

export function menu(anchor, title, items) {
  return new Promise((resolve) => {
    let done = false;
    const finish = (v) => {
      if (done) return;
      done = true;
      layer.close(v !== null);
      resolve(v);
    };
    const rows = items.filter(Boolean).map((it) =>
      h(`div.row.focusable${it.danger ? ".danger" : ""}`, { activate: () => { play("select"); finish(it.value); } },
        it.icon ? svg(it.icon) : null, h("span.row-label", it.label)));
    const box = h("div.ctx-menu.glass", title ? h("div.menu-title", title) : null, h("div.list", rows));
    const layer = openLayer(box, { onBack: () => finish(null), scrim: true, className: "menu-layer" });
    const r = anchor.getBoundingClientRect();
    const rem = parseFloat(getComputedStyle(document.documentElement).fontSize);
    requestAnimationFrame(() => {
      const bw = box.offsetWidth;
      const bh = box.offsetHeight;
      let left = r.left;
      let top = r.bottom + rem;
      if (left + bw > innerWidth - rem * 3) left = innerWidth - bw - rem * 3;
      if (top + bh > innerHeight - rem * 2) top = Math.max(rem * 2, r.top - bh - rem);
      box.style.left = `${left}px`;
      box.style.top = `${top}px`;
    });
    liquid(box);
    play("open");
  });
}

// ----------------------------------------------------------------- toasts

export function toast(text, iconName = "info", ms = 3200) {
  const el = h("div.toast.glass.pill", h("span.t-icon", svg(iconName)), h("span", text));
  document.getElementById("toasts").append(el);
  play("toast");
  setTimeout(() => {
    el.classList.add("out");
    setTimeout(() => el.remove(), 340);
  }, ms);
}

// -------------------------------------------------------------------- OSD

let osd = null;
let osdTimer = 0;

export function showVolume(volume, muted) {
  if (!osd) {
    osd = h("div.osd.glass.pill.gone", svg("speaker"), h("div.slider", h("i")));
    document.body.append(osd);
  }
  osd.querySelector("svg").replaceWith(svg(muted || volume === 0 ? "mute" : "speaker"));
  osd.querySelector(".slider").style.setProperty("--v", `${Math.round((muted ? 0 : volume) * 100)}%`);
  osd.classList.remove("gone");
  clearTimeout(osdTimer);
  osdTimer = setTimeout(() => osd.classList.add("gone"), 1800);
}

// ------------------------------------------------------------------ rows

/** Settings-style rows. */
export const rows = {
  nav(label, value, activate, opts = {}) {
    return h("div.row.focusable", { activate, data: { key: opts.key || label } },
      opts.icon ? h("span.row-icon", { vars: opts.colors ? { "--c1": opts.colors[0], "--c2": opts.colors[1] } : {} }, svg(opts.icon)) : null,
      h("span.row-label", label, opts.sub ? h("small", opts.sub) : null),
      value != null ? h("span.row-value", value) : null,
      opts.chevron === false ? null : svg("chevron", "chevron"));
  },
  toggle(label, on, onChange, opts = {}) {
    const sw = h(`span.switch${on ? ".on" : ""}`);
    const row = h("div.row.focusable", {
      data: { key: opts.key || label },
      activate: () => {
        const next = !sw.classList.contains("on");
        sw.classList.toggle("on", next);
        play("toggle");
        onChange(next);
      },
    },
    opts.icon ? h("span.row-icon", { vars: opts.colors ? { "--c1": opts.colors[0], "--c2": opts.colors[1] } : {} }, svg(opts.icon)) : null,
    h("span.row-label", label, opts.sub ? h("small", opts.sub) : null), sw);
    return row;
  },
  slider(label, value, onChange, opts = {}) {
    const { min = 0, max = 1, step = 0.05, format = (v) => `${Math.round(v * 100)} %` } = opts;
    let v = value;
    const fill = h("i");
    const out = h("span.row-value", format(v));
    const bar = h("div.slider", fill);
    const paint = () => {
      bar.style.setProperty("--v", `${((v - min) / (max - min)) * 100}%`);
      out.textContent = format(v);
    };
    paint();
    const row = h("div.row.focusable", { data: { key: opts.key || label } },
      opts.icon ? h("span.row-icon", { vars: opts.colors ? { "--c1": opts.colors[0], "--c2": opts.colors[1] } : {} }, svg(opts.icon)) : null,
      h("span.row-label", label), bar, out);
    row.nav = (dir) => {
      if (dir !== "left" && dir !== "right") return false;
      const next = Math.min(max, Math.max(min, Math.round((v + (dir === "right" ? step : -step)) / step) * step));
      if (next !== v) {
        v = Number(next.toFixed(4));
        paint();
        play("move");
        onChange(v);
      }
      return true;
    };
    row.set = (nv) => { v = nv; paint(); };
    row.setRatio = (r) => {
      const next = Math.min(max, Math.max(min, Math.round((min + r * (max - min)) / step) * step));
      if (next !== v) { v = Number(next.toFixed(4)); paint(); onChange(v); }
    };
    return row;
  },
  action(label, activate, opts = {}) {
    return h(`div.row.focusable${opts.danger ? ".danger" : ""}`, { activate, data: { key: opts.key || label } },
      opts.icon ? h("span.row-icon", { vars: opts.colors ? { "--c1": opts.colors[0], "--c2": opts.colors[1] } : {} }, svg(opts.icon)) : null,
      h("span.row-label", label, opts.sub ? h("small", opts.sub) : null),
      opts.value != null ? h("span.row-value", opts.value) : null);
  },
  info(label, value) {
    return h("div.row.static.focusable", { data: { key: label } }, h("span.row-label", label), h("span.row-value", value ?? "—"));
  },
  section(text) {
    return h("div.section-title", text);
  },
  note(text) {
    return h("p.note", text);
  },
};

export { clear, glyph, h, hints, svg };
