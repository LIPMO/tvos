// Tiny DOM helpers: h("div.class#id", {attrs}, ...children)

import { icon } from "./icons.js";

// Allow null/false children in append() and replaceChildren(), like h() does.
for (const proto of [Element.prototype, DocumentFragment.prototype]) {
  for (const method of ["append", "replaceChildren"]) {
    const native = proto[method];
    proto[method] = function (...nodes) {
      return native.apply(this, nodes.flat(Infinity).filter((n) => n != null && n !== false));
    };
  }
}

export function h(tag, attrs, ...children) {
  const m = /^([a-z0-9-]+)?((?:[.#][\w-]+)*)$/i.exec(tag) || [];
  const el = document.createElement(m[1] || "div");
  for (const part of (m[2] || "").match(/[.#][\w-]+/g) || []) {
    if (part[0] === ".") el.classList.add(part.slice(1));
    else el.id = part.slice(1);
  }
  if (attrs && (typeof attrs !== "object" || attrs instanceof Node || Array.isArray(attrs))) {
    children.unshift(attrs);
    attrs = null;
  }
  for (const [key, value] of Object.entries(attrs || {})) {
    if (value == null || value === false) continue;
    if (key === "class") el.className += " " + value;
    else if (key === "style" && typeof value === "object") Object.assign(el.style, value);
    else if (key === "vars") for (const [k, v] of Object.entries(value)) el.style.setProperty(k, v);
    else if (key === "html") el.innerHTML = value;
    else if (key === "data") Object.assign(el.dataset, value);
    else if (key.startsWith("on") && typeof value === "function") el.addEventListener(key.slice(2), value);
    else if (key === "activate") el.activate = value;
    else if (key === "nav") el.nav = value;
    else el.setAttribute(key, value === true ? "" : value);
  }
  append(el, children);
  return el;
}

function append(el, children) {
  for (const child of children.flat(Infinity)) {
    if (child == null || child === false) continue;
    el.append(child instanceof Node ? child : document.createTextNode(String(child)));
  }
}

export function svg(name, cls) {
  const span = document.createElement("span");
  span.innerHTML = icon(name, cls);
  return span.firstElementChild;
}

export function clear(el) {
  while (el.firstChild) el.firstChild.remove();
  return el;
}

/** A controller button glyph: glyph("a"), glyph("guide") */
export function glyph(name) {
  const labels = { a: "A", b: "B", x: "X", y: "Y", lb: "LB", rb: "RB", lt: "LT", rt: "RT", menu: "☰", view: "⧉" };
  const el = h(`span.btn-glyph.g-${name}`);
  if (name === "guide") el.append(svg("guide"));
  else if (name === "dpad") el.textContent = "✛";
  else el.textContent = labels[name] || name.toUpperCase();
  return el;
}

/** Hint bar: hints([["a", "Ouvrir"], ["b", "Retour"]]) */
export function hints(pairs) {
  return h("div.hints", pairs.filter(Boolean).map(([g, label]) => h("span", glyph(g), label)));
}

export function formatBytes(bytes, lang = "fr") {
  if (!bytes) return "—";
  const units = lang === "fr" ? ["o", "Ko", "Mo", "Go", "To"] : ["B", "KB", "MB", "GB", "TB"];
  let i = 0;
  while (bytes >= 1000 && i < units.length - 1) { bytes /= 1000; i++; }
  return `${bytes.toFixed(bytes < 10 && i ? 1 : 0)} ${units[i]}`;
}

export function sleep(ms) {
  return new Promise((r) => setTimeout(r, ms));
}
