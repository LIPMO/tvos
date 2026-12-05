// GlaceOS shell — bootstrap, global input routing and system events.

import { api, connect, on, send } from "./api.js";
import { h, hints, svg } from "./dom.js";
import * as focus from "./focus.js";
import { locale, setLanguage, t } from "./i18n.js";
import * as input from "./input.js";
import { setRefraction } from "./liquid.js";
import { controlCenterOpen, openControlCenter, toggleControlCenter } from "./overlays/controlcenter.js";
import { initSaver, noteActivity, saverActive } from "./overlays/screensaver.js";
import { avatar, currentProfile, openProfilePicker } from "./overlays/profiles.js";
import { initTouch } from "./touch.js";
import { openSwitcher } from "./overlays/switcher.js";
import { play, setSoundEnabled } from "./sound.js";
import { appName, app as findApp, refresh, state } from "./state.js";
import { cancelLaunch, isLaunching, tile, tiltTile, untilt } from "./tiles.js";
import {
  closeAllLayers, confirm, hasLayers, registerView, showVolume, showView, toast, topLayer, view,
} from "./ui.js";
import { home } from "./views/home.js";
import { installerView } from "./views/installer.js";
import { onboardingView } from "./views/onboarding.js";
import { settingsView } from "./views/settings.js";
import { storeView } from "./views/store.js";
import { Wallpaper } from "./wallpaper.js";

let wallpaper = null;
let lastLanguage = null;

// ------------------------------------------------------------- settings

function applySettings(s) {
  if (!s) return;
  setLanguage(s.language);
  const root = document.documentElement.style;
  root.setProperty("--ui-scale", s.ui_scale || 1);
  root.setProperty("--safe", s.safe_area ?? 3);
  document.body.classList.toggle("reduce-transparency", !!s.reduce_transparency);
  document.body.classList.toggle("reduce-motion", !!s.reduce_motion);
  setRefraction(!!s.refraction && !s.reduce_transparency);
  setSoundEnabled(!!s.sounds);
  if (wallpaper) {
    wallpaper.setTheme(s.theme);
    wallpaper.setFps(s.reduce_motion ? 12 : 30);
  }
  if (lastLanguage && lastLanguage !== s.language) {
    renderStatus();
    home.refresh();
  }
  lastLanguage = s.language;
}

// ------------------------------------------------------------ status bar

function renderStatus() {
  const bar = document.getElementById("statusbar");
  const now = new Date();
  const net = state.network || {};
  const p = net.primary;
  const bats = state.batteries || [];
  const sys = bats.find((b) => b.system && b.capacity != null);
  const pad = bats.find((b) => !b.system && b.capacity != null);
  const charging = sys && (sys.status === "Charging" || sys.status === "Full");
  const profiles = (state.profiles && state.profiles.profiles) || [];
  const me = profiles.length > 1 ? currentProfile() : null;
  bar.replaceChildren(
    me ? avatar(me, ".sb-avatar") : null,
    state.mouseMode ? h("span.sb-item.sb-mouse", svg("mouse")) : null,
    pad ? h("span.sb-item.battery", svg("pad"), `${pad.capacity} %`) : null,
    sys ? h(`span.sb-item.sys-battery${sys.capacity <= 15 && !charging ? ".low" : ""}`,
      h("span.batt", h("i", { style: { width: `${sys.capacity}%` } })), charging ? svg("bolt") : null, `${sys.capacity} %`) : null,
    h("span.sb-item", svg(!p ? "wifi-off" : p.type === "ethernet" ? "ethernet" : "wifi")),
    h("span.sb-sep"),
    h("span.sb-time", now.toLocaleTimeString(locale(), { hour: "2-digit", minute: "2-digit", hour12: !state.settings.clock_24h })),
  );
}

// ------------------------------------------------------------- dispatch

let guideTimer = 0;
let guideLong = false;

function guideShort() {
  if (hasLayers()) {
    if (controlCenterOpen()) { closeAllLayers(); play("back"); return; }
    closeAllLayers();
  }
  if (view() && view().id !== "home" && view().id !== "onboarding") {
    showView("home", {}, { push: false });
    play("back");
    return;
  }
  toggleControlCenter();
}

function dispatch(action, { repeat } = {}) {
  document.body.classList.remove("pointer-mode");
  if (saverActive()) {
    noteActivity();
    return;
  }
  if (action === "guide") {
    guideLong = false;
    clearTimeout(guideTimer);
    guideTimer = setTimeout(() => {
      guideLong = true;
      if (!controlCenterOpen()) { closeAllLayers(); openControlCenter(); }
    }, 700);
    return;
  }
  if (action === "back" && isLaunching()) {
    cancelLaunch();
    return;
  }
  const layer = topLayer();
  const target = layer || view();
  if (target && target.onAction && target.onAction(action)) return;

  switch (action) {
    case "up":
    case "down":
    case "left":
    case "right":
      if (!focus.move(action) && !repeat) play("edge");
      break;
    case "accept": {
      const el = focus.focused();
      if (!el) { focus.focusFirst(); break; }
      el.classList.add("pressed");
      setTimeout(() => el.classList.remove("pressed"), 140);
      if (state.settings.rumble) input.rumble(0.22, 22);
      focus.activate(el);
      break;
    }
    case "back":
      if (layer) layer.onBack ? layer.onBack() : layer.close();
      else if (view() && view().onBack) view().onBack();
      break;
    case "view":
      if (!layer) openSwitcher();
      break;
    default:
      break;
  }
}

input.onRelease((action, duration) => {
  if (action !== "guide") return;
  clearTimeout(guideTimer);
  if (!guideLong && duration < 700) guideShort();
});

input.onAction(dispatch);

let lastPing = 0;
input.onActivity(() => {
  noteActivity();
  const now = Date.now();
  if (now - lastPing > 15000) {
    lastPing = now;
    send({ type: "activity" });
  }
});

focus.onFocus((el, opts) => {
  if (!opts.silent) play("move");
  document.querySelectorAll(".tile[style*='--ty']").forEach((tileEl) => {
    if (!el.contains(tileEl) && tileEl !== el) untilt(tileEl);
  });
});

input.onTilt(({ x, y }) => {
  const el = focus.focused();
  if (!el || state.settings.reduce_motion) return;
  if (el.classList.contains("tile") || el.classList.contains("sw-card")) tiltTile(el, x, y);
});

// ---------------------------------------------------------- server events

on("guide", async ({ action, app: appId }) => {
  noteActivity();
  if (action === "home") guideShort();
  else if (action === "control-center") { closeAllLayers(); openControlCenter(); }
  else if (action === "back") dispatch("back");
  else if (action === "go-home") {
    closeAllLayers();
    if (view() && view().id !== "home" && view().id !== "onboarding" && view().id !== "installer") showView("home", {}, { push: false });
  }
  else if (action === "switcher") { closeAllLayers(); openSwitcher(); }
  else if (action === "quit" && appId) {
    const a = findApp(appId);
    if (!a) return;
    closeAllLayers();
    if (await confirm(t("dialog.quit.title", { name: appName(a) }), t("dialog.quit.body"), t("dialog.quit.confirm"),
      { danger: true, icon: a.icon, colors: a.colors })) {
      api.post(`apps/${appId}/close`);
    }
  }
});

let away = null;
on("focus", ({ current }) => {
  const inApp = current !== "home";
  if (wallpaper) wallpaper.setPaused(inApp && !state.dev);
  if (!inApp) {
    document.querySelectorAll(".launch").forEach((el) => el.remove());
    if (away) { away.remove(); away = null; }
    renderStatus();
    return;
  }
  // Development: the app would cover the screen. Show what is going on.
  if (state.dev) {
    const a = findApp(current);
    if (!a) return;
    if (away) away.remove();
    away = h("div.away", h("div.away-card", tile(a, { focusable: false, badges: false }),
      h("h2.title-l", t("away.title", { name: appName(a) })),
      h("p.muted", { style: { maxWidth: "40rem", fontSize: "1.2rem", lineHeight: 1.5 } }, t("away.body")),
      hints([["guide", t("switcher.home")]])));
    document.body.append(away);
  }
});

on("controller", (c) => {
  toast(c.event === "connected" ? `${t("toast.controller")} · ${c.name}` : t("toast.controllerOff"), "pad");
});
on("mouse-mode", (m) => {
  renderStatus();
  toast(m.enabled ? t("toast.mouseOn") : t("toast.mouseOff"), "mouse");
});
on("toast", (d) => toast(t(d.key, d.vars), d.icon || "info"));
on("remote", (r) => {
  if (r.event === "paired") toast(t("toast.phonePaired", { name: r.name }), "phone");
  else if (r.event === "connected" && r.name) toast(t("toast.phoneConnected", { name: r.name }), "phone");
});
on("remote-button", (b) => input.remoteButton(b.button, b.down));
on("remote-text", (d) => input.remoteText(d.text, d.submit));
on("open-view", (d) => {
  closeAllLayers();
  showView(d.id === "store" ? "store" : "settings");
});
on("volume", (a) => showVolume(a.volume, a.muted));
on("display", (d) => { if (d.reverted) toast(t("toast.displayReverted"), "display"); });
on("network", renderStatus);
on("batteries", renderStatus);
on("profiles", (p) => { state.profiles = p; renderStatus(); });
on("surface", (s) => { state.surface = s; });
on("settings", applySettings);
on("hello", (s) => { applySettings(s.settings); renderStatus(); });
on("connection", (up) => { if (up) refresh().catch(() => {}); });
document.addEventListener("preview-theme", (e) => wallpaper && wallpaper.setTheme(e.detail));

// ------------------------------------------------------------------ boot

async function waitForServer() {
  for (let i = 0; ; i++) {
    try {
      await refresh();
      return;
    } catch {
      await new Promise((r) => setTimeout(r, Math.min(2000, 200 + i * 200)));
    }
  }
}

async function boot() {
  wallpaper = new Wallpaper(document.getElementById("wallpaper"));
  for (const v of [home, settingsView, storeView, onboardingView, installerView]) registerView(v);
  input.start();
  initTouch();
  await waitForServer();
  input.setHandleGuide(!!state.dev || !state.inputAvailable);
  applySettings(state.settings);
  renderStatus();
  setInterval(renderStatus, 15000);
  initSaver(wallpaper, () => hasLayers() || state.current !== "home" || (view() && view().id === "onboarding"));
  connect();
  showView(state.settings.first_run ? "onboarding" : "home", {}, { push: false });
  const prof = state.profiles || {};
  if (!state.settings.first_run && prof.ask_on_start && (prof.profiles || []).length > 1) openProfilePicker({ required: true });
  setTimeout(() => document.body.classList.remove("booting"), 500);
}

boot();
