// Liquid glass refraction.
//
// Chromium can apply an SVG filter to what lies *behind* an element
// (backdrop-filter: url(#id)). For every large glass surface we generate a
// displacement map shaped like a rounded lens: flat in the middle, bending
// light strongly along the rim, exactly like a thick piece of glass. The map
// is regenerated whenever the surface changes size.

const NS = "http://www.w3.org/2000/svg";
let defs = null;
let enabled = true;
let counter = 0;
const tracked = new Map(); // element -> {filter, image, key}
const observer = typeof ResizeObserver !== "undefined" ? new ResizeObserver((entries) => {
  for (const entry of entries) update(entry.target);
}) : null;

function ensureDefs() {
  if (defs) return defs;
  const svgEl = document.createElementNS(NS, "svg");
  svgEl.setAttribute("width", "0");
  svgEl.setAttribute("height", "0");
  svgEl.style.position = "absolute";
  svgEl.setAttribute("aria-hidden", "true");
  defs = document.createElementNS(NS, "defs");
  svgEl.append(defs);
  document.body.append(svgEl);
  return defs;
}

/** Signed distance from point to a rounded rectangle centred at the origin. */
function sdRoundRect(x, y, hw, hh, r) {
  const qx = Math.abs(x) - (hw - r);
  const qy = Math.abs(y) - (hh - r);
  const ox = Math.max(qx, 0);
  const oy = Math.max(qy, 0);
  return Math.hypot(ox, oy) + Math.min(Math.max(qx, qy), 0) - r;
}

const mapCache = new Map();

function displacementMap(w, h, radius, bezel) {
  const scale = Math.min(1, 256 / Math.max(w, h));
  const W = Math.max(8, Math.round(w * scale));
  const H = Math.max(8, Math.round(h * scale));
  const key = `${W}x${H}r${Math.round(radius * scale)}b${Math.round(bezel * scale)}`;
  if (mapCache.has(key)) return mapCache.get(key);
  const r = Math.min(radius * scale, W / 2, H / 2);
  const b = Math.max(2, bezel * scale);
  const canvas = document.createElement("canvas");
  canvas.width = W;
  canvas.height = H;
  const ctx = canvas.getContext("2d");
  const img = ctx.createImageData(W, H);
  const hw = W / 2;
  const hh = H / 2;
  for (let y = 0; y < H; y++) {
    for (let x = 0; x < W; x++) {
      const px = x + 0.5 - hw;
      const py = y + 0.5 - hh;
      const d = -sdRoundRect(px, py, hw, hh, r); // >0 inside
      let dx = 0;
      let dy = 0;
      if (d > 0 && d < b) {
        // outward normal from the SDF gradient
        const e = 0.5;
        const gx = sdRoundRect(px + e, py, hw, hh, r) - sdRoundRect(px - e, py, hw, hh, r);
        const gy = sdRoundRect(px, py + e, hw, hh, r) - sdRoundRect(px, py - e, hw, hh, r);
        const len = Math.hypot(gx, gy) || 1;
        // circular lens profile: steep at the very edge, flat inside
        const k = 1 - d / b;
        const strength = Math.pow(k, 2.2);
        dx = (gx / len) * strength;
        dy = (gy / len) * strength;
      }
      const i = (y * W + x) * 4;
      img.data[i] = 128 + dx * 127;
      img.data[i + 1] = 128 + dy * 127;
      img.data[i + 2] = 128;
      img.data[i + 3] = 255;
    }
  }
  ctx.putImageData(img, 0, 0);
  const url = canvas.toDataURL();
  mapCache.set(key, url);
  return url;
}

function build(el) {
  const id = `lq${++counter}`;
  const filter = document.createElementNS(NS, "filter");
  filter.id = id;
  filter.setAttribute("filterUnits", "userSpaceOnUse");
  filter.setAttribute("primitiveUnits", "userSpaceOnUse");
  filter.setAttribute("color-interpolation-filters", "sRGB");
  const blur = document.createElementNS(NS, "feGaussianBlur");
  blur.setAttribute("in", "SourceGraphic");
  blur.setAttribute("result", "blur");
  const image = document.createElementNS(NS, "feImage");
  image.setAttribute("result", "map");
  image.setAttribute("preserveAspectRatio", "none");
  const disp = document.createElementNS(NS, "feDisplacementMap");
  disp.setAttribute("in", "blur");
  disp.setAttribute("in2", "map");
  disp.setAttribute("xChannelSelector", "R");
  disp.setAttribute("yChannelSelector", "G");
  disp.setAttribute("result", "bent");
  const sat = document.createElementNS(NS, "feColorMatrix");
  sat.setAttribute("in", "bent");
  sat.setAttribute("type", "saturate");
  sat.setAttribute("values", "1.9");
  filter.append(blur, image, disp, sat);
  ensureDefs().append(filter);
  return { id, filter, blur, image, disp };
}

function update(el) {
  const entry = tracked.get(el);
  if (!entry) return;
  const rect = el.getBoundingClientRect();
  const w = Math.round(el.offsetWidth || rect.width);
  const h = Math.round(el.offsetHeight || rect.height);
  if (!w || !h) return;
  const rem = parseFloat(getComputedStyle(document.documentElement).fontSize);
  const style = getComputedStyle(el);
  const radius = Math.min(parseFloat(style.borderTopLeftRadius) || rem, h / 2, w / 2);
  const bezel = Math.min(Math.max(rem * 1.6, radius * 0.9), Math.min(w, h) / 2);
  const key = `${w}x${h}:${radius}`;
  if (entry.key !== key) {
    entry.key = key;
    for (const [node, attrs] of [[entry.filter, { x: 0, y: 0, width: w, height: h }],
      [entry.image, { x: 0, y: 0, width: w, height: h }]]) {
      for (const [k, v] of Object.entries(attrs)) node.setAttribute(k, v);
    }
    entry.image.setAttribute("href", displacementMap(w, h, radius, bezel));
    entry.blur.setAttribute("stdDeviation", String(Math.max(6, rem * (parseFloat(el.dataset.blur) || 1.1))));
    entry.disp.setAttribute("scale", String(-(parseFloat(el.dataset.refract) || 1) * rem * 3.2));
  }
  el.style.setProperty("--glass-backdrop", enabled ? `url(#${entry.id}) brightness(1.05)` : "");
}

/** Make an element refract what is behind it. Safe to call repeatedly. */
export function liquid(el, opts = {}) {
  if (!el || tracked.has(el)) return el;
  if (opts.refract) el.dataset.refract = opts.refract;
  if (opts.blur) el.dataset.blur = opts.blur;
  tracked.set(el, { ...build(el), key: null });
  observer && observer.observe(el);
  requestAnimationFrame(() => update(el));
  return el;
}

export function setRefraction(on) {
  enabled = on;
  for (const el of tracked.keys()) {
    if (!el.isConnected) {
      tracked.get(el).filter.remove();
      tracked.delete(el);
      observer && observer.unobserve(el);
      continue;
    }
    if (on) update(el);
    else el.style.removeProperty("--glass-backdrop");
  }
}

/** Forget filters of elements that left the DOM. */
export function sweep() {
  for (const [el, entry] of tracked) {
    if (!el.isConnected) {
      entry.filter.remove();
      tracked.delete(el);
      observer && observer.unobserve(el);
    }
  }
}
