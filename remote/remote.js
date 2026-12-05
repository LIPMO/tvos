// GlaceOS phone remote.

import { ICONS } from "./icons.js";

const S = (d) => `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round">${d}</svg>`;
const EXTRA = {
  menu: S('<path d="M5 7h14M5 12h14M5 17h14"/>'),
  playpause: S('<path d="M4 6.5v11l7.5-5.5z" fill="currentColor"/><path d="M15 6.5v11M19.5 6.5v11"/>'),
  minus: S('<path d="M6 12h12"/>'),
  touch: S('<rect x="4" y="3.5" width="16" height="17" rx="4"/><path d="M12 7.5v4"/>'),
  dpad: S('<circle cx="12" cy="12" r="8.5"/><circle cx="12" cy="12" r="3"/><path d="M12 4.8v2.4M12 16.8v2.4M4.8 12h2.4M16.8 12h2.4"/>'),
  view: S('<rect x="4" y="6" width="11" height="9" rx="2"/><path d="M9 18h9a2 2 0 0 0 2-2V9"/>'),
};
const ico = (name) => EXTRA[name] || ICONS[name] || ICONS.app;

// ------------------------------------------------------------- strings

const STRINGS = {
  fr: {
    remote: "Navigation", gamepad: "Manette", mouse: "Souris", keyboard: "Clavier", apps: "Apps",
    connected: "Connecté", connecting: "Connexion…", home: "Accueil", playing: "En cours",
    back: "Retour", options: "Options", ok: "OK",
    swipe: "Glissez pour naviguer · touchez pour valider · maintenez Accueil pour le Centre de contrôle",
    tapHint: "Glissez un doigt pour déplacer le pointeur.<br>Touchez pour cliquer, touchez à deux doigts pour un clic droit.<br>Glissez à deux doigts pour faire défiler.",
    left: "Clic gauche", right: "Clic droit",
    kbdTitle: "Écrire sur la télé", kbdText: "Le texte est envoyé dans le champ sélectionné à l'écran (recherche, identifiant…).",
    kbdPlaceholder: "Votre texte…", send: "Envoyer", sendGo: "Envoyer et valider", tvKeyboard: "Clavier de la télé",
    appsTitle: "Applications", opening: "Ouverture de {name}…",
    power: "Alimentation", sleep: "Mettre en veille", screenOff: "Éteindre l'écran", reboot: "Redémarrer", poweroff: "Éteindre",
    forget: "Oublier cette télé", switchTv: "Changer de télé", confirmOff: "Éteindre la télé ?", confirmReboot: "Redémarrer la télé ?", cancel: "Annuler",
    pairTitle: "Associer à {name}", pairText: "Entrez le code à 6 chiffres affiché sur la télé.",
    pairClosed: "Sur la télé, ouvrez Réglages › Télécommande pour afficher le code.",
    pair: "Associer", badPin: "Code incorrect", renewed: "Trop d'essais : un nouveau code est affiché sur la télé",
    closed: "Le code a expiré : rouvrez Réglages › Télécommande sur la télé",
    paired: "Télécommande associée", offline: "Télé injoignable", sent: "Texte envoyé",
    landscape: "Astuce : tournez le téléphone pour jouer",
  },
  en: {
    remote: "Remote", gamepad: "Gamepad", mouse: "Mouse", keyboard: "Keyboard", apps: "Apps",
    connected: "Connected", connecting: "Connecting…", home: "Home", playing: "Playing",
    back: "Back", options: "Options", ok: "OK",
    swipe: "Swipe to move · tap to select · hold Home for Control Center",
    tapHint: "Slide a finger to move the pointer.<br>Tap to click, two-finger tap to right-click.<br>Two-finger slide to scroll.",
    left: "Left click", right: "Right click",
    kbdTitle: "Type on the TV", kbdText: "Text goes into the field selected on screen (search, login…).",
    kbdPlaceholder: "Your text…", send: "Send", sendGo: "Send and submit", tvKeyboard: "TV keyboard",
    appsTitle: "Apps", opening: "Opening {name}…",
    power: "Power", sleep: "Sleep", screenOff: "Turn off screen", reboot: "Restart", poweroff: "Shut down",
    forget: "Forget this TV", switchTv: "Choose another TV", confirmOff: "Shut down the TV?", confirmReboot: "Restart the TV?", cancel: "Cancel",
    pairTitle: "Pair with {name}", pairText: "Enter the 6-digit code shown on the TV.",
    pairClosed: "On the TV, open Settings › Remote to show the code.",
    pair: "Pair", badPin: "Wrong code", renewed: "Too many attempts: a new code is shown on the TV",
    closed: "The code expired: reopen Settings › Remote on the TV",
    paired: "Remote paired", offline: "TV unreachable", sent: "Text sent",
    landscape: "Tip: turn your phone sideways to play",
  },
};
let lang = (navigator.language || "fr").toLowerCase().startsWith("fr") ? "fr" : "en";
const t = (key, vars = {}) => (STRINGS[lang][key] || key).replace(/\{(\w+)\}/g, (_, k) => vars[k] ?? "");

// --------------------------------------------------------------- helpers

const $app = document.getElementById("app");
const h = (html) => {
  const tpl = document.createElement("template");
  tpl.innerHTML = html.trim();
  return tpl.content.firstElementChild;
};
const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
// window.GlaceApp exists inside the Android app (real haptics, TV picker).
const native = window.GlaceApp || null;
const haptic = (ms = 8) => {
  try {
    if (native) native.vibrate(Array.isArray(ms) ? ms[0] : ms);
    else if (navigator.vibrate) navigator.vibrate(ms);
  } catch { /* ignore */ }
};

let toastTimer = 0;
function toast(text) {
  const el = document.getElementById("toast");
  el.textContent = text;
  el.classList.remove("hidden");
  el.style.animation = "none";
  void el.offsetWidth;
  el.style.animation = "";
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => el.classList.add("hidden"), 2200);
}

let token = localStorage.getItem("glace.token");

async function api(path, method = "GET", body) {
  const headers = {};
  if (token) headers.Authorization = `Bearer ${token}`;
  const init = { method, headers };
  if (method !== "GET") {
    headers["Content-Type"] = "application/json";
    init.body = JSON.stringify(body || {});
  }
  const res = await fetch(`/api/${path}`, init);
  const data = await res.json().catch(() => ({}));
  if (res.status === 401 && path !== "pair") {
    forget(false);
    throw new Error("unpaired");
  }
  if (!res.ok) throw Object.assign(new Error(data.error || res.statusText), { code: data.error });
  return data;
}

function forget(callServer = true) {
  if (callServer && token) api("forget", "POST").catch(() => {});
  token = null;
  localStorage.removeItem("glace.token");
  if (ws) { ws.onclose = null; ws.close(); ws = null; }
  showPairing();
}

// ------------------------------------------------------------- socket

let ws = null;
let retry = 0;
let state = {};

function connect() {
  if (!token) return;
  const proto = location.protocol === "https:" ? "wss" : "ws";
  ws = new WebSocket(`${proto}://${location.host}/ws?token=${encodeURIComponent(token)}`);
  ws.onopen = () => { retry = 0; setStatus(true); };
  ws.onmessage = (e) => {
    let msg;
    try { msg = JSON.parse(e.data); } catch { return; }
    if (msg.type === "state") {
      state = msg.data || {};
      if (state.language && STRINGS[state.language] && state.language !== lang) {
        lang = state.language;
        render();
      }
      renderTop();
    }
  };
  ws.onclose = () => {
    ws = null;
    setStatus(false);
    retry = Math.min(retry + 1, 5);
    setTimeout(async () => {
      try { await api("state"); } catch (err) { if (err.message === "unpaired") return; }
      if (token) connect();
    }, 400 * 2 ** retry);
  };
}

function send(msg) {
  if (ws && ws.readyState === WebSocket.OPEN) ws.send(JSON.stringify(msg));
}

function setStatus(on) {
  const dot = document.querySelector(".top .dot");
  if (dot) dot.classList.toggle("on", on);
  renderTop();
}

// ----------------------------------------------------------- controls

function holdable(el, name, opts = {}) {
  let down = false;
  const press = (e) => {
    e.preventDefault();
    if (down) return;
    down = true;
    try { el.setPointerCapture(e.pointerId); } catch { /* ignore */ }
    el.classList.add("pressed");
    haptic(opts.long ? 12 : 8);
    send({ t: "b", b: name, d: true });
  };
  const release = () => {
    if (!down) return;
    down = false;
    el.classList.remove("pressed");
    send({ t: "b", b: name, d: false });
  };
  el.addEventListener("pointerdown", press);
  el.addEventListener("pointerup", release);
  el.addEventListener("pointercancel", release);
  el.addEventListener("lostpointercapture", release);
  el.addEventListener("contextmenu", (e) => e.preventDefault());
}

function tap(name) {
  send({ t: "b", b: name, d: true });
  setTimeout(() => send({ t: "b", b: name, d: false }), 45);
}

function repeatable(el, fn) {
  let timer = 0;
  const stop = () => { clearTimeout(timer); el.classList.remove("pressed"); };
  el.addEventListener("pointerdown", (e) => {
    e.preventDefault();
    el.classList.add("pressed");
    haptic();
    fn();
    let delay = 380;
    const again = () => { fn(); delay = Math.max(90, delay * 0.8); timer = setTimeout(again, delay); };
    timer = setTimeout(again, delay);
  });
  el.addEventListener("pointerup", stop);
  el.addEventListener("pointercancel", stop);
  el.addEventListener("pointerleave", stop);
  el.addEventListener("contextmenu", (e) => e.preventDefault());
}

function pressFx(el, fn) {
  el.addEventListener("pointerdown", () => { el.classList.add("pressed"); haptic(); });
  const off = () => el.classList.remove("pressed");
  el.addEventListener("pointerup", off);
  el.addEventListener("pointercancel", off);
  el.addEventListener("pointerleave", off);
  el.addEventListener("click", fn);
}

const volume = (delta) => api("volume", "POST", { delta }).catch(() => {});

// ---------------------------------------------------------------- panes

function remotePane() {
  const pane = h(`<section class="pane" data-pane="remote">
    <div class="remote-main">
      <div class="clickpad glass">
        <span class="chev up">${ICONS.chevron}</span><span class="chev down">${ICONS.chevron}</span>
        <span class="chev left">${ICONS.chevron}</span><span class="chev right">${ICONS.chevron}</span>
        <span class="ok-label">${t("ok")}</span><span class="trail"></span>
      </div>
    </div>
    <p class="hint">${t("swipe")}</p>
    <div class="remote-bottom">
      <div class="row-btns">
        <button class="btn glass" data-b="B">${ICONS.back}</button>
        <button class="btn glass" data-b="GUIDE">${ICONS.guide}</button>
        <button class="btn glass" data-b="MENU">${ico("menu")}</button>
      </div>
      <div class="vol">
        <button class="btn glass" data-vol="-1">${ico("minus")}</button>
        <button class="btn glass" data-k="playpause">${ico("playpause")}</button>
        <button class="btn glass" data-vol="1">${ICONS.plus}</button>
      </div>
    </div>
  </section>`);
  for (const el of pane.querySelectorAll("[data-b]")) holdable(el, el.dataset.b, { long: el.dataset.b === "GUIDE" });
  for (const el of pane.querySelectorAll("[data-vol]")) repeatable(el, () => volume(0.05 * Number(el.dataset.vol)));
  pressFx(pane.querySelector("[data-k]"), () => send({ t: "k", k: "playpause" }));
  clickpad(pane.querySelector(".clickpad"));
  return pane;
}

function clickpad(pad) {
  const trail = pad.querySelector(".trail");
  const chev = (dir) => {
    const el = pad.querySelector(`.chev.${dir}`);
    el.classList.add("hit");
    setTimeout(() => el.classList.remove("hit"), 160);
  };
  let start = null;
  let anchor = null;
  let swiped = false;
  let holdTimer = 0;
  let repeatTimer = 0;

  const zone = (x, y) => {
    const r = pad.getBoundingClientRect();
    const dx = x - (r.left + r.width / 2);
    const dy = y - (r.top + r.height / 2);
    if (Math.hypot(dx, dy) < r.width * 0.24) return "OK";
    return Math.abs(dx) > Math.abs(dy) ? (dx > 0 ? "RIGHT" : "LEFT") : (dy > 0 ? "DOWN" : "UP");
  };
  const move = (dir) => { tap(dir); chev(dir.toLowerCase()); haptic(6); };
  const clearTimers = () => { clearTimeout(holdTimer); clearInterval(repeatTimer); };

  pad.addEventListener("pointerdown", (e) => {
    e.preventDefault();
    pad.setPointerCapture(e.pointerId);
    const r = pad.getBoundingClientRect();
    start = { x: e.clientX, y: e.clientY, t: performance.now() };
    anchor = { x: e.clientX, y: e.clientY };
    swiped = false;
    trail.style.left = `${e.clientX - r.left}px`;
    trail.style.top = `${e.clientY - r.top}px`;
    trail.classList.add("on");
    const z = zone(e.clientX, e.clientY);
    if (z === "OK") pad.classList.add("ok");
    else {
      // Holding an edge repeats that direction.
      holdTimer = setTimeout(() => {
        if (swiped) return;
        swiped = true;
        move(z);
        repeatTimer = setInterval(() => move(z), 130);
      }, 420);
    }
  });
  pad.addEventListener("pointermove", (e) => {
    if (!start) return;
    const r = pad.getBoundingClientRect();
    trail.style.left = `${e.clientX - r.left}px`;
    trail.style.top = `${e.clientY - r.top}px`;
    const dx = e.clientX - anchor.x;
    const dy = e.clientY - anchor.y;
    const step = r.width * 0.16;
    if (Math.max(Math.abs(dx), Math.abs(dy)) >= step) {
      clearTimers();
      swiped = true;
      pad.classList.remove("ok");
      move(Math.abs(dx) > Math.abs(dy) ? (dx > 0 ? "RIGHT" : "LEFT") : (dy > 0 ? "DOWN" : "UP"));
      anchor = { x: e.clientX, y: e.clientY };
    }
  });
  const end = (e) => {
    if (!start) return;
    clearTimers();
    trail.classList.remove("on");
    pad.classList.remove("ok");
    if (!swiped && performance.now() - start.t < 600) {
      const z = zone(start.x, start.y);
      if (z === "OK") { tap("A"); haptic(12); }
      else move(z);
    }
    start = null;
  };
  pad.addEventListener("pointerup", end);
  pad.addEventListener("pointercancel", () => { clearTimers(); start = null; trail.classList.remove("on"); pad.classList.remove("ok"); });
}

function gamepadPane() {
  const pane = h(`<section class="pane" data-pane="gamepad">
    <div class="gamepad">
      <div class="shoulders">
        <button class="pad-btn glass" data-b="LT">LT</button><button class="pad-btn glass" data-b="LB">LB</button>
        <button class="pad-btn glass" data-b="RB">RB</button><button class="pad-btn glass" data-b="RT">RT</button>
      </div>
      <div class="pad-area">
        <div class="cross">
          <button class="pad-btn glass u" data-b="UP">${ICONS.chevron}</button>
          <button class="pad-btn glass l" data-b="LEFT">${ICONS.chevron}</button>
          <button class="pad-btn glass r" data-b="RIGHT">${ICONS.chevron}</button>
          <button class="pad-btn glass d" data-b="DOWN">${ICONS.chevron}</button>
        </div>
        <div class="center-btns">
          <button class="pad-btn glass" data-b="VIEW">${ico("view")}</button>
          <button class="pad-btn glass guide" data-b="GUIDE">${ICONS.guide}</button>
          <button class="pad-btn glass" data-b="MENU">${ico("menu")}</button>
        </div>
        <div class="face">
          <button class="pad-btn y" data-b="Y">Y</button><button class="pad-btn x" data-b="X">X</button>
          <button class="pad-btn b" data-b="B">B</button><button class="pad-btn a" data-b="A">A</button>
        </div>
      </div>
      <p class="hint">${t("landscape")}</p>
    </div>
  </section>`);
  // In portrait the centre buttons sit under the pads.
  const area = pane.querySelector(".pad-area");
  const centre = pane.querySelector(".center-btns");
  const place = () => {
    const landscape = innerWidth > innerHeight;
    if (landscape && centre.parentElement !== area) area.insertBefore(centre, area.children[1]);
    if (!landscape && centre.parentElement === area) area.after(centre);
  };
  place();
  addEventListener("resize", place);
  for (const el of pane.querySelectorAll("[data-b]")) holdable(el, el.dataset.b, { long: el.dataset.b === "GUIDE" });
  return pane;
}

function mousePane() {
  const pane = h(`<section class="pane" data-pane="mouse">
    <div class="trackpad glass"><p>${t("tapHint")}</p></div>
    <div class="clicks">
      <button class="btn glass" data-c="left">${t("left")}</button>
      <button class="btn glass" data-c="right">${t("right")}</button>
    </div>
  </section>`);
  const pad = pane.querySelector(".trackpad");
  const pointers = new Map();
  let gesture = null;
  let acc = { x: 0, y: 0, s: 0 };
  let raf = 0;

  const flush = () => {
    raf = 0;
    const x = Math.round(acc.x);
    const y = Math.round(acc.y);
    if (x || y) { send({ t: "m", x, y }); acc.x -= x; acc.y -= y; }
    const s = Math.trunc(acc.s);
    if (s) { send({ t: "s", y: s }); acc.s -= s; }
  };
  const queue = () => { if (!raf) raf = requestAnimationFrame(flush); };
  const click = (b) => {
    send({ t: "c", b, d: true });
    setTimeout(() => send({ t: "c", b, d: false }), 40);
    haptic(10);
  };

  pad.addEventListener("pointerdown", (e) => {
    e.preventDefault();
    pad.setPointerCapture(e.pointerId);
    const dot = document.createElement("span");
    dot.className = "touch";
    pad.appendChild(dot);
    pointers.set(e.pointerId, { x: e.clientX, y: e.clientY, t: performance.now(), dot, moved: 0 });
    if (!gesture) gesture = { start: performance.now(), max: 0, moved: 0 };
    gesture.max = Math.max(gesture.max, pointers.size);
    place(e);
  });
  const place = (e) => {
    const p = pointers.get(e.pointerId);
    if (!p) return;
    const r = pad.getBoundingClientRect();
    p.dot.style.left = `${e.clientX - r.left}px`;
    p.dot.style.top = `${e.clientY - r.top}px`;
  };
  pad.addEventListener("pointermove", (e) => {
    const p = pointers.get(e.pointerId);
    if (!p) return;
    const now = performance.now();
    const dx = e.clientX - p.x;
    const dy = e.clientY - p.y;
    const dt = Math.max(1, now - p.t);
    p.x = e.clientX;
    p.y = e.clientY;
    p.t = now;
    gesture.moved += Math.hypot(dx, dy);
    place(e);
    if (pointers.size === 1) {
      const speed = Math.hypot(dx, dy) / dt; // px per ms
      const gain = 1.6 + Math.min(3.2, speed * 2.2);
      acc.x += dx * gain;
      acc.y += dy * gain;
    } else if ([...pointers.keys()][0] === e.pointerId) {
      acc.s += -dy / 22;
    }
    queue();
  });
  const end = (e) => {
    const p = pointers.get(e.pointerId);
    if (!p) return;
    p.dot.remove();
    pointers.delete(e.pointerId);
    if (!pointers.size && gesture) {
      const quick = performance.now() - gesture.start < 260 && gesture.moved < 12;
      if (quick) click(gesture.max >= 2 ? "right" : "left");
      gesture = null;
    }
  };
  pad.addEventListener("pointerup", end);
  pad.addEventListener("pointercancel", end);

  for (const el of pane.querySelectorAll("[data-c]")) {
    const b = el.dataset.c;
    el.addEventListener("pointerdown", (e) => { e.preventDefault(); el.classList.add("pressed"); haptic(); send({ t: "c", b, d: true }); });
    const up = () => { if (!el.classList.contains("pressed")) return; el.classList.remove("pressed"); send({ t: "c", b, d: false }); };
    el.addEventListener("pointerup", up);
    el.addEventListener("pointercancel", up);
    el.addEventListener("pointerleave", up);
  }
  return pane;
}

function keyboardPane() {
  const pane = h(`<section class="pane" data-pane="keyboard">
    <div class="kbd">
      <h2>${t("kbdTitle")}</h2>
      <p>${t("kbdText")}</p>
      <input class="field" type="text" autocomplete="off" autocapitalize="off" spellcheck="false" enterkeyhint="send" placeholder="${esc(t("kbdPlaceholder"))}">
      <div class="btns">
        <button class="btn glass" data-send="0">${t("send")}</button>
        <button class="btn primary" data-send="1">${t("sendGo")}</button>
        <button class="btn glass wide" data-tvkbd>${ICONS.keyboard}${t("tvKeyboard")}</button>
      </div>
    </div>
  </section>`);
  const field = pane.querySelector(".field");
  const submit = async (go) => {
    const text = field.value;
    if (!text && !go) return;
    haptic(10);
    try {
      await api("text", "POST", { text, submit: go });
      field.value = "";
      toast(t("sent"));
    } catch {
      toast(t("offline"));
    }
  };
  for (const el of pane.querySelectorAll("[data-send]")) pressFx(el, () => submit(el.dataset.send === "1"));
  pressFx(pane.querySelector("[data-tvkbd]"), () => api("keyboard", "POST").catch(() => toast(t("offline"))));
  field.addEventListener("keydown", (e) => { if (e.key === "Enter") { e.preventDefault(); submit(true); } });
  return pane;
}

function appsPane() {
  const pane = h(`<section class="pane" data-pane="apps">
    <div class="apps"><h2>${t("appsTitle")}</h2><div class="apps-grid"></div></div>
  </section>`);
  pane.load = async () => {
    const grid = pane.querySelector(".apps-grid");
    let data;
    try { data = await api("apps"); } catch { return; }
    grid.replaceChildren(...data.apps.map((app) => {
      const [c1, c2] = app.colors || ["#3a3f55", "#1b1e2b"];
      const el = h(`<button class="app-tile${app.id === data.current ? " current" : ""}" style="--c1:${esc(c1)};--c2:${esc(c2)}">
        ${app.running ? '<i class="run"></i>' : ""}${ico(app.icon)}<b>${esc(app.name)}</b></button>`);
      pressFx(el, async () => {
        toast(t("opening", { name: app.name }));
        try { await api(`apps/${encodeURIComponent(app.id)}/launch`, "POST"); } catch { toast(t("offline")); }
      });
      return el;
    }));
  };
  return pane;
}

// ---------------------------------------------------------------- sheet

function sheet(title, items) {
  const wrap = h(`<div class="sheet-wrap"><div class="sheet glass"><div class="grab"></div><h3>${esc(title)}</h3></div></div>`);
  const box = wrap.querySelector(".sheet");
  const close = () => wrap.remove();
  for (const it of items) {
    const el = h(`<button class="item${it.danger ? " danger" : ""}">${it.icon ? ico(it.icon) : ""}<span>${esc(it.label)}</span></button>`);
    el.addEventListener("click", () => { close(); it.action && it.action(); });
    box.appendChild(el);
  }
  wrap.addEventListener("click", (e) => { if (e.target === wrap) close(); });
  document.body.appendChild(wrap);
}

function confirmSheet(title, label, action) {
  sheet(title, [{ label, icon: "power", danger: true, action }, { label: t("cancel"), icon: "close" }]);
}

function powerMenu() {
  sheet(t("power"), [
    { label: t("sleep"), icon: "sleep", action: () => api("power/suspend", "POST").catch(() => {}) },
    { label: t("screenOff"), icon: "display", action: () => api("power/screen-off", "POST").catch(() => {}) },
    { label: t("reboot"), icon: "restart", action: () => confirmSheet(t("confirmReboot"), t("reboot"), () => api("power/reboot", "POST").catch(() => {})) },
    { label: t("poweroff"), icon: "power", danger: true, action: () => confirmSheet(t("confirmOff"), t("poweroff"), () => api("power/poweroff", "POST").catch(() => {})) },
    native ? { label: t("switchTv"), icon: "tv", action: () => native.chooseTv() } : null,
    { label: t("forget"), icon: "trash", danger: true, action: () => forget(true) },
  ].filter(Boolean));
}

// --------------------------------------------------------------- render

const TABS = [
  ["remote", "touch"], ["gamepad", "pad"], ["mouse", "mouse"], ["keyboard", "keyboard"], ["apps", "grid"],
];
let activeTab = localStorage.getItem("glace.tab") || "remote";
let panes = {};

function renderTop() {
  const top = document.querySelector(".top");
  if (!top) return;
  const online = ws && ws.readyState === WebSocket.OPEN;
  top.querySelector("b").textContent = state.name || "GlaceOS";
  const where = state.current && state.current !== "home" ? `${t("playing")} · ${state.current_name || state.current}` : t("home");
  top.querySelector("small span").textContent = online ? `${t("connected")} · ${where}` : t("connecting");
  top.querySelector(".dot").classList.toggle("on", Boolean(online));
}

function render() {
  panes = { remote: remotePane(), gamepad: gamepadPane(), mouse: mousePane(), keyboard: keyboardPane(), apps: appsPane() };
  const top = h(`<header class="top">
    <div class="tv"><b>GlaceOS</b><small><i class="dot"></i><span></span></small></div>
    <button class="round glass" data-power>${ICONS.power}</button>
  </header>`);
  pressFx(top.querySelector("[data-power]"), powerMenu);
  const bar = h(`<nav class="tabbar glass"></nav>`);
  for (const [id, icon] of TABS) {
    const el = h(`<button class="tab" data-tab="${id}">${ico(icon)}<span>${t(id)}</span></button>`);
    el.addEventListener("click", () => { haptic(5); selectTab(id); });
    bar.appendChild(el);
  }
  $app.replaceChildren(top, ...Object.values(panes), bar);
  selectTab(panes[activeTab] ? activeTab : "remote");
  renderTop();
}

function selectTab(id) {
  activeTab = id;
  localStorage.setItem("glace.tab", id);
  for (const [key, pane] of Object.entries(panes)) pane.classList.toggle("active", key === id);
  for (const el of document.querySelectorAll(".tab")) el.classList.toggle("active", el.dataset.tab === id);
  document.body.classList.toggle("gaming", id === "gamepad");
  if (id === "apps") panes.apps.load();
}

// -------------------------------------------------------------- pairing

function deviceName() {
  const ua = navigator.userAgent;
  const android = /Android[^;]*;\s*([^;)]+?)(?:\s+Build|\))/.exec(ua);
  if (android && android[1] && !/^(K|wv)$/.test(android[1].trim())) return android[1].trim();
  if (/iPhone/.test(ua)) return "iPhone";
  if (/iPad/.test(ua)) return "iPad";
  if (/Android/.test(ua)) return "Android";
  return lang === "fr" ? "Téléphone" : "Phone";
}

async function pair(pin) {
  const data = await api("pair", "POST", { pin, name: deviceName() });
  token = data.token;
  localStorage.setItem("glace.token", token);
  haptic(20);
  toast(t("paired"));
  start();
}

async function showPairing(info) {
  if (!info) info = await fetch("/api/info").then((r) => r.json()).catch(() => ({}));
  if (info.language && STRINGS[info.language]) lang = info.language;
  const view = h(`<section class="pair">
    <div class="orb"></div>
    <h1>${esc(t("pairTitle", { name: info.name || "GlaceOS" }))}</h1>
    <p class="sub">${esc(info.pairing ? t("pairText") : t("pairClosed"))}</p>
    <div class="pins">${'<input inputmode="numeric" pattern="[0-9]*" maxlength="1" autocomplete="one-time-code">'.repeat(6)}</div>
    <div class="err"></div>
    <button class="btn primary">${esc(t("pair"))}</button>
  </section>`);
  $app.replaceChildren(view);
  const inputs = [...view.querySelectorAll(".pins input")];
  const err = view.querySelector(".err");
  const pins = view.querySelector(".pins");
  const code = () => inputs.map((i) => i.value).join("");
  const submit = async () => {
    if (code().length !== 6) return;
    err.textContent = "";
    try {
      await pair(code());
    } catch (e) {
      const msg = { "bad-pin": t("badPin"), "pin-renewed": t("renewed"), "pairing-closed": t("closed") }[e.code] || t("offline");
      err.textContent = msg;
      pins.classList.remove("shake");
      void pins.offsetWidth;
      pins.classList.add("shake");
      haptic([30, 40, 30]);
      inputs.forEach((i) => { i.value = ""; });
      inputs[0].focus();
    }
  };
  inputs.forEach((input, i) => {
    input.addEventListener("input", () => {
      const digits = input.value.replace(/\D/g, "");
      if (digits.length > 1) {
        // Pasted or auto-filled code.
        digits.slice(0, 6).split("").forEach((d, k) => { if (inputs[k]) inputs[k].value = d; });
        inputs[Math.min(5, digits.length - 1)].focus();
      } else {
        input.value = digits;
        if (digits && inputs[i + 1]) inputs[i + 1].focus();
      }
      if (code().length === 6) submit();
    });
    input.addEventListener("keydown", (e) => {
      if (e.key === "Backspace" && !input.value && inputs[i - 1]) inputs[i - 1].focus();
    });
  });
  view.querySelector(".btn").addEventListener("click", submit);
  setTimeout(() => inputs[0].focus(), 300);
}

// ---------------------------------------------------------------- start

function start() {
  render();
  connect();
}

async function boot() {
  if ("serviceWorker" in navigator && window.isSecureContext) {
    navigator.serviceWorker.register("sw.js").catch(() => {});
  }
  const hash = new URLSearchParams(location.hash.slice(1));
  const pin = hash.get("pin");
  if (pin) history.replaceState(null, "", location.pathname);
  if (token) {
    try {
      await api("state");
      start();
      return;
    } catch (err) {
      if (err.message !== "unpaired") { start(); return; } // offline: keep retrying
    }
  }
  if (pin && /^\d{6}$/.test(pin)) {
    try {
      await pair(pin);
      return;
    } catch {
      /* show the manual form */
    }
  }
  showPairing();
}

boot();
