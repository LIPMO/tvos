// App tiles and the shared "open an app" flow.

import { api, on } from "./api.js";
import { h, svg } from "./dom.js";
import { t } from "./i18n.js";
import { play } from "./sound.js";
import { app as findApp, appName, isRunning, state } from "./state.js";
import { showLaunch } from "./overlays/launch.js";
import { showView, toast } from "./ui.js";

export function tile(app, opts = {}) {
  const el = h(`div.tile${app.installed === false ? ".not-installed" : ""}${opts.focusable === false ? "" : ".focusable"}`, {
    vars: { "--c1": app.colors[0], "--c2": app.colors[1] },
    data: { key: opts.key || app.id, app: app.id },
  },
  h("div.tile-art"),
  svg(app.icon, "glyph"),
  opts.name === false ? null : h("div.tile-name", appName(app)),
  h("div.shine"),
  app.installed === false && opts.badges !== false ? h("span.badge", t("home.notInstalled")) : null,
  isRunning(app.id) && opts.badges !== false ? h("span.run-dot") : null);
  return el;
}

/** Apply the analog-stick parallax to a focused tile. */
export function tiltTile(el, x, y) {
  if (!el) return;
  const target = el.classList.contains("tile") ? el : el.querySelector(".tile");
  if (!target) return;
  target.style.setProperty("--ty", `${(x * 9).toFixed(2)}deg`);
  target.style.setProperty("--tx", `${(-y * 7).toFixed(2)}deg`);
  target.style.setProperty("--sx", `${50 + x * 45}%`);
  target.style.setProperty("--sy", `${10 + y * 40}%`);
}

export function untilt(el) {
  if (!el) return;
  const target = el.classList.contains("tile") ? el : el.querySelector(".tile");
  if (!target) return;
  for (const p of ["--tx", "--ty", "--sx", "--sy"]) target.style.removeProperty(p);
}

let launching = null;

export async function openApp(appOrId) {
  const app = typeof appOrId === "string" ? findApp(appOrId) : appOrId;
  if (!app) return;
  if (app.type === "builtin") {
    play("open");
    showView(app.id);
    return;
  }
  if (!app.installed) {
    play("open");
    showView("store", { focus: app.id });
    return;
  }
  const resume = isRunning(app.id);
  play(resume ? "select" : "launch");
  if (!resume) launching = showLaunch(app);
  try {
    await api.post(`apps/${app.id}/launch`);
  } catch (err) {
    if (launching) { launching.close(); launching = null; }
    play("error");
    const key = `launch.error.${err.message}`;
    const msg = t(key, { name: appName(app) });
    toast(msg === key ? t("launch.error.unknown", { name: appName(app) }) : msg, "info");
  }
}

on("launch", (ev) => {
  if (!launching || launching.app.id !== ev.id) return;
  if (ev.state === "running") {
    launching.done();
    launching = null;
  } else if (ev.state === "failed") {
    launching.close();
    launching = null;
    const app = findApp(ev.id);
    play("error");
    toast(t(`launch.error.${ev.error || "unknown"}`, { name: appName(app) }), "info");
  }
});

export function cancelLaunch() {
  if (!launching) return false;
  api.post(`apps/${launching.app.id}/cancel`).catch(() => {});
  launching.close();
  launching = null;
  play("back");
  return true;
}

export function isLaunching() {
  return !!launching;
}

export function installedApps() {
  return state.apps.filter((a) => a.installed);
}
