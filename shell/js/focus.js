// Spatial navigation for a 10-foot interface.
//
// * Any element with class "focusable" can receive focus; the focused one gets
//   class "focused".
// * Scopes: only focusables inside the top-most scope are candidates. Views
//   and overlays push a scope so focus never escapes a dialog.
// * Elements may define `el.nav = (dir) => boolean` to consume directions
//   (sliders, carousels) and `el.activate = () => {}` for the A button.
// * Containers with [data-remember] give focus back to the child that was
//   focused last when entered again (settings sidebar ↔ content).
// * Ancestors with [data-scroll="x"|"y"] are scrolled to keep focus visible.

const scopes = [];
let current = null;
const listeners = new Set();

export function onFocus(fn) {
  listeners.add(fn);
  return () => listeners.delete(fn);
}

export function scope() {
  for (let i = scopes.length - 1; i >= 0; i--) {
    if (scopes[i].isConnected) return scopes[i];
    scopes.splice(i, 1);
  }
  return document.body;
}

export function pushScope(el) {
  const prev = current;
  scopes.push(el);
  el._prevFocus = prev;
}

export function popScope(el, restore = true) {
  const i = scopes.lastIndexOf(el);
  if (i >= 0) scopes.splice(i, 1);
  if (restore) {
    const prev = el._prevFocus;
    if (prev && prev.isConnected && scope().contains(prev)) focus(prev, { silent: true });
    else focusFirst(scope());
  }
}

export function focused() {
  return current && current.isConnected ? current : null;
}

function visible(el) {
  if (el.closest(".hidden")) return false;
  const r = el.getBoundingClientRect();
  return r.width > 0 && r.height > 0;
}

export function focusables(root = scope()) {
  return [...root.querySelectorAll(".focusable")].filter(
    (el) => !el.hasAttribute("disabled") && visible(el) && innermostScope(el) === root);
}

function innermostScope(el) {
  // a focusable inside a nested scope belongs to that scope only
  let node = el.parentElement;
  while (node) {
    if (scopes.includes(node)) return node;
    if (node === document.body) return document.body;
    node = node.parentElement;
  }
  return document.body;
}

export function focus(el, opts = {}) {
  if (!el) return;
  if (current && current !== el) {
    current.classList.remove("focused");
    current.dispatchEvent(new CustomEvent("blur-out"));
  }
  const changed = current !== el;
  current = el;
  el.classList.add("focused");
  for (let p = el.parentElement; p; p = p.parentElement) {
    if (p.hasAttribute("data-remember")) p._last = el;
  }
  ensureVisible(el, opts.instant);
  if (changed) {
    el.dispatchEvent(new CustomEvent("focus-in"));
    for (const fn of listeners) fn(el, opts);
  }
}

export function focusFirst(root = scope(), prefer) {
  const items = focusables(root);
  const el = (prefer && items.find((x) => x.matches(prefer))) || items[0];
  if (el) focus(el, { silent: true, instant: true });
  return el;
}

/** Re-focus an element by its data-key after a re-render. */
export function refocus(key, root = scope()) {
  if (!key) return false;
  const el = root.querySelector(`.focusable[data-key="${CSS.escape(key)}"]`);
  if (el) { focus(el, { silent: true, instant: true }); return true; }
  return false;
}

const AXIS = { left: [-1, 0], right: [1, 0], up: [0, -1], down: [0, 1] };

export function move(dir) {
  const from = focused();
  if (!from || !scope().contains(from)) {
    return !!focusFirst();
  }
  if (from.nav && from.nav(dir)) return true;
  const target = findTarget(from, dir);
  if (!target) return false;
  focus(target);
  return true;
}

function findTarget(from, dir) {
  const items = focusables();
  const fr = from.getBoundingClientRect();
  const [dx, dy] = AXIS[dir];
  const fcx = fr.left + fr.width / 2;
  const fcy = fr.top + fr.height / 2;
  let best = null;
  let bestScore = Infinity;
  for (const el of items) {
    if (el === from) continue;
    const r = el.getBoundingClientRect();
    const cx = r.left + r.width / 2;
    const cy = r.top + r.height / 2;
    let primary;
    let gap;
    let offset;
    if (dx) {
      if (dx > 0 ? cx <= fcx + 2 || r.right <= fr.right - 1 : cx >= fcx - 2 || r.left >= fr.left + 1) continue;
      primary = dx > 0 ? Math.max(0, r.left - fr.right) : Math.max(0, fr.left - r.right);
      gap = Math.max(0, Math.max(fr.top, r.top) - Math.min(fr.bottom, r.bottom));
      offset = Math.abs(cy - fcy);
    } else {
      if (dy > 0 ? cy <= fcy + 2 || r.bottom <= fr.bottom - 1 : cy >= fcy - 2 || r.top >= fr.top + 1) continue;
      primary = dy > 0 ? Math.max(0, r.top - fr.bottom) : Math.max(0, fr.top - r.bottom);
      gap = Math.max(0, Math.max(fr.left, r.left) - Math.min(fr.right, r.right));
      offset = Math.abs(cx - fcx);
    }
    const score = primary + gap * 4 + offset * 0.35;
    if (score < bestScore) {
      bestScore = score;
      best = el;
    }
  }
  if (!best) return null;
  // remembered containers: entering one restores its last focused child
  for (let p = best.parentElement; p && p !== document.body; p = p.parentElement) {
    if (p.hasAttribute("data-remember") && !p.contains(from)) {
      const last = p._last;
      if (last && last.isConnected && visible(last) && items.includes(last)) return last;
      break;
    }
  }
  return best;
}

export function ensureVisible(el, instant = false) {
  for (let p = el.parentElement; p && p !== document.body; p = p.parentElement) {
    const axis = p.dataset && p.dataset.scroll;
    if (!axis) continue;
    const pr = p.getBoundingClientRect();
    const er = el.getBoundingClientRect();
    const pad = parseFloat(getComputedStyle(document.documentElement).fontSize) * 3;
    if (axis === "x") {
      let left = p.scrollLeft;
      if (er.left < pr.left + pad) left -= pr.left + pad - er.left;
      else if (er.right > pr.right - pad) left += er.right - (pr.right - pad);
      if (left !== p.scrollLeft) p.scrollTo({ left, behavior: instant ? "auto" : "smooth" });
    } else if (axis === "y") {
      let top = p.scrollTop;
      if (er.top < pr.top + pad) top -= pr.top + pad - er.top;
      else if (er.bottom > pr.bottom - pad * 1.5) top += er.bottom - (pr.bottom - pad * 1.5);
      if (top !== p.scrollTop) p.scrollTo({ top, behavior: instant ? "auto" : "smooth" });
    } else if (axis === "translate") {
      // transform-based vertical scrolling handled by the owner (home shelves)
      p.dispatchEvent(new CustomEvent("scroll-to", { detail: el }));
    }
  }
}

export function activate(el = focused()) {
  if (!el) return false;
  if (el.activate) {
    el.activate();
    return true;
  }
  el.click();
  return true;
}
