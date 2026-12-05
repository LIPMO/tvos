// GlaceOS companion — content script.
// Adds to every web app:
//   * a liquid-glass on-screen keyboard driven by the controller (Guide + X,
//     or click a text field in mouse mode);
//   * the volume OSD and system toasts, so they stay visible over the app;
//   * text typed on the phone remote goes into the focused field.

(() => {
  if (window.top !== window || window.__glaceCompanion) return;
  window.__glaceCompanion = true;

  // ------------------------------------------------------------ strings

  const STRINGS = {
    fr: {
      title: "Clavier", space: "espace", done: "OK", enter: "Entrée",
      type: "Saisir", erase: "Effacer", shift: "Maj", cursor: "Curseur", validate: "Valider", symbols: "Symboles",
      noField: "Sélectionnez d'abord un champ de texte",
      mouseOn: "Mode souris · stick gauche pour pointer, A pour cliquer",
      mouseOff: "Mode souris désactivé",
      screenshot: "Capture d'écran enregistrée", screenshotFailed: "Capture d'écran impossible",
      controller: "Manette connectée", controllerOff: "Manette déconnectée",
      phone: "Téléphone connecté",
    },
    en: {
      title: "Keyboard", space: "space", done: "OK", enter: "Enter",
      type: "Type", erase: "Delete", shift: "Shift", cursor: "Cursor", validate: "Submit", symbols: "Symbols",
      noField: "Select a text field first",
      mouseOn: "Mouse mode · left stick to point, A to click",
      mouseOff: "Mouse mode off",
      screenshot: "Screenshot saved", screenshotFailed: "Screenshot failed",
      controller: "Controller connected", controllerOff: "Controller disconnected",
      phone: "Phone connected",
    },
  };
  let lang = "fr";
  const L = (key) => (STRINGS[lang] || STRINGS.fr)[key] || key;

  const LAYOUTS = {
    fr: ["azertyuiop", "qsdfghjklm", "wxcvbnéè-_"],
    en: ["qwertyuiop", "asdfghjkl'", "zxcvbnm,-_"],
    sym: ["1234567890", "@./:#&?!%+", "$*=()[]~;\""],
  };

  // -------------------------------------------------------------- shadow

  const host = document.createElement("glace-companion");
  host.style.cssText = "all: initial; position: fixed; inset: 0; z-index: 2147483647; pointer-events: none;";
  const root = host.attachShadow({ mode: "closed" });
  root.innerHTML = `<style>
    :host { --u: min(1.4815vh, 0.8333vw); }
    * { box-sizing: border-box; }
    .glass {
      position: absolute;
      color: #fff;
      font: 600 calc(var(--u) * 1.1) / 1.3 "Inter", "SF Pro Display", "Segoe UI", "Noto Sans", system-ui, sans-serif;
      letter-spacing: -0.01em;
      background: linear-gradient(180deg, rgba(255,255,255,.16), rgba(255,255,255,.06) 45%, rgba(255,255,255,.09)), rgba(14, 20, 34, .42);
      -webkit-backdrop-filter: blur(calc(var(--u) * 1.8)) saturate(1.9) brightness(1.05);
      backdrop-filter: blur(calc(var(--u) * 1.8)) saturate(1.9) brightness(1.05);
      box-shadow: inset 0 1px 0 rgba(255,255,255,.55), inset 0 0 0 1px rgba(255,255,255,.14), 0 calc(var(--u) * 1.6) calc(var(--u) * 3.2) rgba(0,0,0,.35);
      -webkit-font-smoothing: antialiased;
    }
    .toasts { position: absolute; top: calc(3vh + var(--u) * 1.75); left: 50%; transform: translateX(-50%); display: flex; flex-direction: column; align-items: center; gap: calc(var(--u) * .7); }
    .toast { position: relative; padding: calc(var(--u) * .85) calc(var(--u) * 1.6); border-radius: 999px; white-space: nowrap; animation: tin 520ms cubic-bezier(.34,1.36,.5,1) both; }
    .toast.out { animation: tout 340ms ease forwards; }
    @keyframes tin { from { opacity: 0; transform: translateY(calc(var(--u) * -2)) scale(.9); } }
    @keyframes tout { to { opacity: 0; transform: translateY(calc(var(--u) * -1.5)) scale(.95); } }
    .osd { left: 50%; bottom: calc(3vh + var(--u) * 2); transform: translateX(-50%); display: flex; align-items: center; gap: calc(var(--u) * 1.2);
      padding: calc(var(--u) * .9) calc(var(--u) * 1.6); border-radius: 999px; transition: opacity 300ms, transform 400ms cubic-bezier(.16,1,.3,1); }
    .osd.gone { opacity: 0; transform: translate(-50%, calc(var(--u) * 2)); }
    .osd .icon { font-size: calc(var(--u) * 1.4); width: calc(var(--u) * 1.6); text-align: center; }
    .bar { width: calc(var(--u) * 18); height: calc(var(--u) * .55); border-radius: 999px; background: rgba(255,255,255,.18); overflow: hidden; }
    .bar i { display: block; height: 100%; width: var(--v, 50%); border-radius: inherit; background: #fff; transition: width 160ms; }
    .scrim { position: absolute; inset: 0; background: rgba(2,4,10,.45); pointer-events: auto; animation: fade 300ms both; }
    @keyframes fade { from { opacity: 0; } }
    .osk { left: 50%; bottom: calc(3vh + var(--u) * 1.75); transform: translateX(-50%); width: calc(var(--u) * 72); padding: calc(var(--u) * 1.6) calc(var(--u) * 1.8) calc(var(--u) * 1.4);
      border-radius: calc(var(--u) * 2.4); pointer-events: auto; animation: oin 460ms cubic-bezier(.16,1,.3,1) both; }
    @keyframes oin { from { opacity: 0; transform: translate(-50%, calc(var(--u) * 3)); } }
    .osk.closing { animation: oout 260ms ease forwards; }
    @keyframes oout { to { opacity: 0; transform: translate(-50%, calc(var(--u) * 2)); } }
    .title { font-size: calc(var(--u) * 1.1); color: rgba(255,255,255,.68); margin: 0 0 calc(var(--u) * .8) calc(var(--u) * .4); }
    .field { display: flex; align-items: center; min-height: calc(var(--u) * 3.6); margin-bottom: calc(var(--u) * 1.2); padding: 0 calc(var(--u) * 1.3);
      border-radius: calc(var(--u) * 1.1); font-size: calc(var(--u) * 1.5); font-weight: 550; background: rgba(0,0,0,.3); box-shadow: inset 0 0 0 1px rgba(255,255,255,.12);
      white-space: pre; overflow: hidden; }
    .field .ph { color: rgba(255,255,255,.42); }
    .caret { display: inline-block; width: 2px; height: calc(var(--u) * 1.7); margin: 0 1px; background: #64d2ff; animation: blink 1s steps(1) infinite; }
    @keyframes blink { 50% { opacity: 0; } }
    .keys { display: flex; flex-direction: column; gap: calc(var(--u) * .55); }
    .row { display: flex; gap: calc(var(--u) * .55); justify-content: center; }
    .key { flex: 1 1 0; max-width: calc(var(--u) * 5.6); height: calc(var(--u) * 3.6); display: grid; place-items: center; border-radius: calc(var(--u) * .95);
      font-size: calc(var(--u) * 1.35); background: rgba(255,255,255,.1); box-shadow: inset 0 1px 0 rgba(255,255,255,.14), inset 0 0 0 1px rgba(255,255,255,.06);
      transition: transform 160ms cubic-bezier(.2,.8,.2,1), background 160ms; cursor: default; user-select: none; }
    .key.wide { max-width: calc(var(--u) * 9); flex-grow: 1.6; font-size: calc(var(--u) * 1.05); }
    .key.space { max-width: calc(var(--u) * 24); flex-grow: 5; font-size: calc(var(--u) * 1.05); }
    .key.done { max-width: calc(var(--u) * 9); flex-grow: 1.6; background: linear-gradient(180deg, rgba(10,132,255,.65), rgba(10,100,230,.65)); font-size: calc(var(--u) * 1.05); }
    .key.on { background: rgba(255,255,255,.3); }
    .key.focused { transform: scale(1.12); color: #0b0d12; background: #fff; box-shadow: 0 calc(var(--u) * .8) calc(var(--u) * 1.6) rgba(0,0,0,.35); }
    .hints { display: flex; justify-content: center; gap: calc(var(--u) * 1.4); margin-top: calc(var(--u) * 1); font-size: calc(var(--u) * .95); color: rgba(255,255,255,.68); }
    .hints span { display: inline-flex; align-items: center; gap: calc(var(--u) * .45); }
    .g { display: inline-grid; place-items: center; min-width: 1.7em; height: 1.7em; padding: 0 .45em; border-radius: 999px; font-size: .8em; font-weight: 750; color: #fff;
      background: rgba(255,255,255,.16); box-shadow: inset 0 0 0 1px rgba(255,255,255,.22); }
    .g.a { background: linear-gradient(160deg, #3ddc84, #128a3e); }
    .g.b { background: linear-gradient(160deg, #ff6b5e, #b3261e); }
    .g.x { background: linear-gradient(160deg, #5aa9ff, #1b5fc9); }
    .g.y { background: linear-gradient(160deg, #ffd34d, #c48a00); color: #3a2a00; }
  </style><div class="toasts"></div>`;
  const toasts = root.querySelector(".toasts");

  function mount() {
    if (!host.isConnected) (document.body || document.documentElement).appendChild(host);
  }

  // ------------------------------------------------------------- toasts

  function toast(text, ms = 3000) {
    if (!document.hasFocus()) return;
    mount();
    const el = document.createElement("div");
    el.className = "toast glass";
    el.textContent = text;
    toasts.appendChild(el);
    setTimeout(() => {
      el.classList.add("out");
      setTimeout(() => el.remove(), 340);
    }, ms);
  }

  let osd = null;
  let osdTimer = 0;
  function showVolume(volume, muted) {
    if (!document.hasFocus()) return;
    mount();
    if (!osd) {
      osd = document.createElement("div");
      osd.className = "osd glass gone";
      osd.innerHTML = `<span class="icon"></span><div class="bar"><i></i></div>`;
      root.appendChild(osd);
    }
    const level = muted ? 0 : Math.round(volume * 100);
    osd.querySelector(".icon").textContent = level === 0 ? "🔇" : level < 40 ? "🔈" : level < 75 ? "🔉" : "🔊";
    osd.querySelector(".bar").style.setProperty("--v", `${level}%`);
    requestAnimationFrame(() => osd.classList.remove("gone"));
    clearTimeout(osdTimer);
    osdTimer = setTimeout(() => osd.classList.add("gone"), 1800);
  }

  // ------------------------------------------------------- text fields

  const TEXT_TYPES = new Set(["text", "search", "email", "url", "password", "tel", "number", ""]);

  function isEditable(el) {
    if (!el || el === host) return false;
    if (el.isContentEditable) return true;
    if (el.tagName === "TEXTAREA") return !el.readOnly && !el.disabled;
    if (el.tagName === "INPUT") return TEXT_TYPES.has((el.getAttribute("type") || "").toLowerCase()) && !el.readOnly && !el.disabled;
    return false;
  }

  function deepActive(doc = document) {
    let el = doc.activeElement;
    while (el && el.tagName === "IFRAME") {
      try { el = el.contentDocument.activeElement; } catch { break; }
    }
    while (el && el.shadowRoot && el.shadowRoot.activeElement) el = el.shadowRoot.activeElement;
    return el;
  }

  let lastField = null;
  document.addEventListener("focusin", () => {
    const el = deepActive();
    if (isEditable(el)) lastField = el;
  }, true);

  function currentField() {
    const el = deepActive();
    if (isEditable(el)) return el;
    if (lastField && lastField.isConnected) return lastField;
    // Nothing focused: pick the first visible search box of the page.
    for (const candidate of document.querySelectorAll('input[type="search"], input[name="q"], input[type="text"], input:not([type]), textarea')) {
      const r = candidate.getBoundingClientRect();
      if (r.width > 40 && r.height > 10 && isEditable(candidate)) return candidate;
    }
    return null;
  }

  function nativeSetValue(el, value) {
    const win = el.ownerDocument.defaultView || window;
    const proto = el.tagName === "TEXTAREA" ? win.HTMLTextAreaElement.prototype : win.HTMLInputElement.prototype;
    Object.getOwnPropertyDescriptor(proto, "value").set.call(el, value);
    el.dispatchEvent(new win.Event("input", { bubbles: true }));
    el.dispatchEvent(new win.Event("change", { bubbles: true }));
  }

  function insertText(el, text) {
    el.focus({ preventScroll: true });
    const doc = el.ownerDocument;
    let ok = false;
    try { ok = doc.execCommand("insertText", false, text); } catch { ok = false; }
    if (!ok && "value" in el) {
      let start = el.value.length;
      let end = start;
      try { start = el.selectionStart ?? start; end = el.selectionEnd ?? start; } catch { /* number inputs */ }
      nativeSetValue(el, el.value.slice(0, start) + text + el.value.slice(end));
      try { el.setSelectionRange(start + text.length, start + text.length); } catch { /* ignore */ }
    }
  }

  function deleteBackward(el) {
    el.focus({ preventScroll: true });
    let ok = false;
    try { ok = el.ownerDocument.execCommand("delete", false); } catch { ok = false; }
    if (!ok && "value" in el && el.value) {
      let start = el.value.length;
      let end = start;
      try { start = el.selectionStart ?? start; end = el.selectionEnd ?? start; } catch { /* ignore */ }
      if (start === end) start = Math.max(0, start - 1);
      nativeSetValue(el, el.value.slice(0, start) + el.value.slice(end));
      try { el.setSelectionRange(start, start); } catch { /* ignore */ }
    }
  }

  function moveCursor(el, delta) {
    if ("selectionStart" in el && el.selectionStart != null) {
      try {
        const p = Math.max(0, Math.min(el.value.length, el.selectionStart + delta));
        el.setSelectionRange(p, p);
      } catch { /* ignore */ }
    } else {
      const sel = el.ownerDocument.getSelection();
      if (sel && sel.modify) sel.modify("move", delta < 0 ? "backward" : "forward", "character");
    }
  }

  function submit(el) {
    const win = el.ownerDocument.defaultView || window;
    const init = { key: "Enter", code: "Enter", keyCode: 13, which: 13, bubbles: true, cancelable: true };
    const notCancelled = el.dispatchEvent(new win.KeyboardEvent("keydown", init));
    el.dispatchEvent(new win.KeyboardEvent("keypress", init));
    el.dispatchEvent(new win.KeyboardEvent("keyup", init));
    if (notCancelled && el.form) {
      try { el.form.requestSubmit(); } catch { el.form.submit(); }
    }
  }

  function fieldValue(el) {
    if (!el) return "";
    if ("value" in el && typeof el.value === "string") return el.value;
    return el.textContent || "";
  }

  // ---------------------------------------------------------------- OSK

  let osk = null;

  function openKeyboard() {
    if (osk) return;
    const field = currentField();
    if (!field) {
      toast(L("noField"));
      return;
    }
    mount();
    field.focus({ preventScroll: true });
    field.scrollIntoView({ block: "center", behavior: "smooth" });

    const state = { field, shift: false, symbols: false, r: 0, c: 0, keys: [] };
    const scrim = document.createElement("div");
    scrim.className = "scrim";
    const box = document.createElement("div");
    box.className = "osk glass";
    const password = field.type === "password";
    const label = field.getAttribute("aria-label") || field.placeholder || field.name || L("title");
    box.innerHTML = `<div class="title"></div><div class="field"></div><div class="keys"></div>
      <div class="hints">
        <span><i class="g a">A</i>${L("type")}</span><span><i class="g b">B</i>${L("erase")}</span>
        <span><i class="g x">X</i>${L("space")}</span><span><i class="g y">Y</i>${L("shift")}</span>
        <span><i class="g">LB</i><i class="g">RB</i>${L("cursor")}</span><span><i class="g">☰</i>${L("validate")}</span>
      </div>`;
    box.querySelector(".title").textContent = label;
    const preview = box.querySelector(".field");
    const keysEl = box.querySelector(".keys");
    // Keep the page's text field focused when keys are clicked with a mouse.
    box.addEventListener("mousedown", (e) => e.preventDefault());
    scrim.addEventListener("mousedown", (e) => { e.preventDefault(); closeKeyboard(); });

    const paintPreview = () => {
      const value = fieldValue(state.field);
      preview.textContent = "";
      if (!value) {
        const ph = document.createElement("span");
        ph.className = "ph";
        ph.textContent = state.field.placeholder || "";
        preview.appendChild(ph);
      } else {
        preview.appendChild(document.createTextNode(password ? "•".repeat(value.length) : value));
      }
      const caret = document.createElement("span");
      caret.className = "caret";
      preview.appendChild(caret);
    };

    const key = (label, action, cls = "") => ({ label, action, cls });
    const layout = () => {
      const rows = (state.symbols ? LAYOUTS.sym : (LAYOUTS[lang] || LAYOUTS.fr)).map((row) =>
        [...row].map((ch) => {
          const out = state.shift && !state.symbols ? ch.toUpperCase() : ch;
          return key(out, () => type(out));
        }));
      rows.push([
        key(state.symbols ? "abc" : "?123", () => { state.symbols = !state.symbols; paintKeys(); }, "wide"),
        key("⇧", () => { state.shift = !state.shift; paintKeys(); }, `wide${state.shift ? " on" : ""}`),
        key(".com", () => type(".com"), "wide"),
        key(L("space"), () => type(" "), "space"),
        key("@", () => type("@")),
        key("⌫", () => erase(), "wide"),
        key(L("enter"), () => { submit(state.field); closeKeyboard(); }, "wide"),
        key(L("done"), () => closeKeyboard(), "done"),
      ]);
      return rows;
    };

    const paintKeys = () => {
      keysEl.textContent = "";
      state.keys = layout().map((row, r) => {
        const rowEl = document.createElement("div");
        rowEl.className = "row";
        keysEl.appendChild(rowEl);
        return row.map((k, c) => {
          const el = document.createElement("div");
          el.className = `key ${k.cls}`;
          el.textContent = k.label;
          el.addEventListener("click", () => { state.r = r; state.c = c; paintFocus(); k.action(); });
          rowEl.appendChild(el);
          return { ...k, el };
        });
      });
      state.r = Math.min(state.r, state.keys.length - 1);
      state.c = Math.min(state.c, state.keys[state.r].length - 1);
      paintFocus();
    };

    const paintFocus = () => {
      for (const row of state.keys) for (const k of row) k.el.classList.remove("focused");
      state.keys[state.r][state.c].el.classList.add("focused");
    };

    const type = (text) => {
      insertText(state.field, text);
      if (state.shift && !state.symbols) { state.shift = false; paintKeys(); }
      paintPreview();
    };
    const erase = () => {
      if (!fieldValue(state.field)) { closeKeyboard(); return; }
      deleteBackward(state.field);
      paintPreview();
    };

    const move = (dir) => {
      const { r, c } = state;
      if (dir === "left" || dir === "right") {
        const row = state.keys[r];
        state.c = (c + (dir === "right" ? 1 : -1) + row.length) % row.length;
      } else {
        const nr = r + (dir === "down" ? 1 : -1);
        if (nr < 0 || nr >= state.keys.length) return;
        // Pick the key whose centre is closest horizontally.
        const from = state.keys[r][c].el.getBoundingClientRect();
        const x = from.left + from.width / 2;
        let best = 0;
        let bestDist = Infinity;
        state.keys[nr].forEach((k, i) => {
          const b = k.el.getBoundingClientRect();
          const d = Math.abs(b.left + b.width / 2 - x);
          if (d < bestDist) { bestDist = d; best = i; }
        });
        state.r = nr;
        state.c = best;
      }
      paintFocus();
    };

    const handle = (action) => {
      switch (action) {
        case "up": case "down": case "left": case "right": move(action); break;
        case "a": state.keys[state.r][state.c].action(); break;
        case "b": erase(); break;
        case "x": type(" "); break;
        case "y": state.shift = !state.shift; paintKeys(); break;
        case "lb": moveCursor(state.field, -1); break;
        case "rb": moveCursor(state.field, 1); break;
        case "view": state.symbols = !state.symbols; paintKeys(); break;
        case "menu": submit(state.field); closeKeyboard(); break;
        default: break;
      }
    };

    const onKey = (e) => {
      if (e.key === "Escape") { e.preventDefault(); e.stopPropagation(); closeKeyboard(); }
      else setTimeout(paintPreview, 0);
    };
    document.addEventListener("keydown", onKey, true);

    root.appendChild(scrim);
    root.appendChild(box);
    paintKeys();
    paintPreview();
    const stopPad = startGamepad(handle);
    osk = {
      field,
      handle,
      paintPreview,
      close() {
        stopPad();
        document.removeEventListener("keydown", onKey, true);
        box.classList.add("closing");
        scrim.remove();
        setTimeout(() => box.remove(), 260);
      },
    };
    send({ type: "osk", open: true });
  }

  function closeKeyboard() {
    if (!osk) return;
    const { field } = osk;
    osk.close();
    osk = null;
    send({ type: "osk", open: false });
    try { field.focus({ preventScroll: true }); } catch { /* ignore */ }
  }

  function toggleKeyboard() {
    if (osk) closeKeyboard();
    else openKeyboard();
  }

  // ------------------------------------------------------------ gamepad

  // Standard mapping indices.
  const BUTTONS = { 0: "a", 1: "b", 2: "x", 3: "y", 4: "lb", 5: "rb", 8: "view", 9: "menu", 12: "up", 13: "down", 14: "left", 15: "right" };
  const REPEATABLE = new Set(["up", "down", "left", "right", "b"]);

  function startGamepad(handle) {
    let raf = 0;
    const held = new Map(); // action -> {next, delay}
    // Ignore buttons that were already down when the keyboard opened.
    const ignored = new Set();
    for (const pad of navigator.getGamepads ? navigator.getGamepads() : []) {
      if (!pad) continue;
      pad.buttons.forEach((b, i) => { if (b.pressed && BUTTONS[i]) ignored.add(BUTTONS[i]); });
    }
    const loop = (now) => {
      raf = requestAnimationFrame(loop);
      const active = new Set();
      for (const pad of navigator.getGamepads ? navigator.getGamepads() : []) {
        if (!pad) continue;
        pad.buttons.forEach((b, i) => { if (b.pressed && BUTTONS[i]) active.add(BUTTONS[i]); });
        const [x = 0, y = 0] = pad.axes;
        if (Math.abs(x) > 0.55 && Math.abs(x) >= Math.abs(y)) active.add(x > 0 ? "right" : "left");
        else if (Math.abs(y) > 0.55) active.add(y > 0 ? "down" : "up");
      }
      for (const action of [...ignored]) if (!active.has(action)) ignored.delete(action);
      for (const action of active) {
        if (ignored.has(action)) continue;
        const h = held.get(action);
        if (!h) {
          held.set(action, { next: now + 380, delay: 135 });
          handle(action);
        } else if (REPEATABLE.has(action) && now >= h.next) {
          h.delay = Math.max(55, h.delay * 0.88);
          h.next = now + h.delay;
          handle(action);
        }
      }
      for (const action of [...held.keys()]) if (!active.has(action)) held.delete(action);
    };
    raf = requestAnimationFrame(loop);
    return () => cancelAnimationFrame(raf);
  }

  // In mouse mode, clicking a text field opens the keyboard.
  let mouseMode = false;
  document.addEventListener("mousedown", (e) => {
    if (!mouseMode || osk || !e.isTrusted) return;
    const target = e.composedPath ? e.composedPath()[0] : e.target;
    if (isEditable(target)) setTimeout(() => { lastField = target; openKeyboard(); }, 60);
  }, true);

  // ---------------------------------------------------------- messaging

  let port = null;
  const pending = [];

  function connectPort() {
    try {
      port = chrome.runtime.connect({ name: "glace" });
    } catch {
      port = null;
      return; // extension reloaded: this page keeps working without it
    }
    port.onMessage.addListener(onMessage);
    port.onDisconnect.addListener(() => {
      port = null;
      setTimeout(connectPort, 1000);
    });
    while (pending.length) port.postMessage(pending.shift());
  }

  function send(message) {
    if (port) {
      try { port.postMessage(message); return; } catch { port = null; }
    }
    pending.push(message);
  }

  function onMessage(message) {
    const data = message.data || {};
    switch (message.type) {
      case "language":
        lang = message.data === "en" ? "en" : "fr";
        break;
      case "osk":
        if (document.hasFocus()) toggleKeyboard();
        break;
      case "volume":
        showVolume(Number(data.volume) || 0, Boolean(data.muted));
        break;
      case "mouse-mode":
        mouseMode = Boolean(data.enabled);
        toast(mouseMode ? L("mouseOn") : L("mouseOff"));
        break;
      case "toast": {
        const k = String(data.key || "").replace(/^toast\./, "");
        if (STRINGS.fr[k]) toast(L(k));
        else if (data.text) toast(String(data.text));
        break;
      }
      case "remote-text":
        if (!document.hasFocus()) break;
        {
          const field = (osk && osk.field) || currentField();
          if (!field) { toast(L("noField")); break; }
          if (data.text) insertText(field, String(data.text));
          if (data.submit) { submit(field); closeKeyboard(); }
          if (osk) osk.paintPreview();
        }
        break;
      case "remote-osk":
        if (document.hasFocus() && osk) osk.handle(String(data.action || ""));
        break;
      default:
        break;
    }
  }

  connectPort();
  // MV3 workers sleep after 30 s without events: keep ours awake.
  setInterval(() => send({ type: "keepalive" }), 20000);
})();
