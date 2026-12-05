// Home: a Top Shelf hero for the focused app and shelves of apps below.

import { api, on } from "../api.js";
import { clear, h, hints, svg } from "../dom.js";
import * as focus from "../focus.js";
import { t } from "../i18n.js";
import { play } from "../sound.js";
import { appDesc, appName, app as findApp, isRunning, saveSettings, state } from "../state.js";
import { openApp, tile } from "../tiles.js";
import { confirm, menu, toast } from "../ui.js";

const SHELVES = ["favorites", "cloud", "video", "music", "games", "system"];

let root = null;
let heroText = null;
let heroArt = null;
let rowsEl = null;
let heroTimer = 0;
let heroApp = null;

function shelves() {
  const hidden = new Set(state.settings.hidden || []);
  const visible = (a) => !hidden.has(a.id);
  const out = [];
  const favorites = (state.settings.pinned || []).map(findApp).filter((a) => a && visible(a));
  if (favorites.length) out.push({ id: "favorites", apps: favorites });
  for (const cat of SHELVES.slice(1)) {
    const apps = state.apps.filter((a) => a.category === cat && visible(a) && (a.installed || a.type === "builtin"));
    if (apps.length) out.push({ id: cat, apps });
  }
  return out;
}

function build() {
  heroText = h("div.hero-text");
  heroArt = h("div.hero-art");
  rowsEl = h("div.rows", { data: { scroll: "y" } });
  root.append(
    h("div.hero", heroText, heroArt),
    rowsEl,
    h("div.home-footer", hints([["guide", t("home.controlCenter")]])),
  );
}

function render() {
  const prevKey = focus.focused() && root.contains(focus.focused()) ? focus.focused().dataset.key : null;
  clear(rowsEl);
  const inner = h("div.rows-inner");
  for (const shelf of shelves()) {
    const track = h("div.shelf-track", { data: { scroll: "x" } });
    for (const app of shelf.apps) {
      const el = tile(app, { key: `${shelf.id}:${app.id}` });
      el.activate = () => openApp(app);
      el.addEventListener("focus-in", () => onTileFocus(el, app, shelf.id));
      track.append(el);
    }
    inner.append(h(`div.shelf`, { data: { shelf: shelf.id } },
      h("div.shelf-title", t(`shelf.${shelf.id}`), h("small", t("shelf.count", { n: shelf.apps.length }))),
      track));
  }
  rowsEl.append(inner);
  root.querySelector(".home-footer").replaceChildren(hints([["guide", t("home.controlCenter")]]));
  if (!focus.refocus(prevKey, root)) {
    const first = rowsEl.querySelector(".tile.focusable");
    if (first && root.classList.contains("active")) focus.focus(first, { silent: true, instant: true });
  }
}

function onTileFocus(el, app, shelfId) {
  for (const s of rowsEl.querySelectorAll(".shelf")) s.classList.toggle("active", s.dataset.shelf === shelfId);
  clearTimeout(heroTimer);
  heroTimer = setTimeout(() => showHero(app), heroApp ? 90 : 0);
}

function showHero(app) {
  if (heroApp && heroApp.id === app.id && heroText.childElementCount) {
    updateHeroHints(app);
    return;
  }
  heroApp = app;
  const running = isRunning(app.id);
  const chip = app.installed === false ? h("span.chip", t("home.notInstalled"))
    : running ? h("span.chip.live", t("home.running")) : null;
  heroText.replaceChildren(h("div.hero-swap",
    h("div.eyebrow", t(`cat.${app.category}`), chip),
    h("h1.hero-title", appName(app)),
    h("p.hero-desc", appDesc(app)),
    h("div.hero-hints")));
  updateHeroHints(app);
  const card = h("div.hero-card.swap", { vars: { "--c1": app.colors[0], "--c2": app.colors[1] } },
    h("div.lens"), svg(app.icon, "glyph"), h("div.card-name", appName(app)), h("div.sweep"));
  heroArt.replaceChildren(card);
  const tint = document.getElementById("tint");
  tint.style.setProperty("--tint-a", `${app.colors[0]}66`);
  tint.style.setProperty("--tint-b", `${app.colors[1]}55`);
}

function updateHeroHints(app) {
  const holder = heroText.querySelector(".hero-hints");
  if (!holder) return;
  const label = app.installed === false ? t("home.get") : isRunning(app.id) ? t("home.resume") : t("home.open");
  holder.replaceChildren(hints([["a", label], ["menu", t("home.options")]]));
}

function focusedApp() {
  const el = focus.focused();
  return el && el.dataset.app ? { el, app: findApp(el.dataset.app) } : null;
}

async function contextMenu() {
  const f = focusedApp();
  if (!f || !f.app) return;
  const { el, app } = f;
  const pinned = state.settings.pinned || [];
  const isPinned = pinned.includes(app.id);
  const inFavorites = el.dataset.key.startsWith("favorites:");
  const idx = pinned.indexOf(app.id);
  const choice = await menu(el, appName(app), [
    { value: "open", label: app.installed === false ? t("menu.install") : t("menu.open"), icon: "open" },
    { value: isPinned ? "unpin" : "pin", label: isPinned ? t("menu.unpin") : t("menu.pin"), icon: isPinned ? "unpin" : "pin" },
    inFavorites && idx > 0 && { value: "left", label: t("menu.moveLeft"), icon: "back" },
    inFavorites && idx < pinned.length - 1 && { value: "right", label: t("menu.moveRight"), icon: "chevron" },
    isRunning(app.id) && { value: "quit", label: t("menu.quit"), icon: "stop", danger: true },
    app.type !== "builtin" && { value: "hide", label: t("menu.hide"), icon: "eye" },
    app.type === "flatpak" && app.installed && { value: "uninstall", label: t("menu.uninstall"), icon: "trash", danger: true },
    app.custom && { value: "remove", label: t("menu.remove"), icon: "trash", danger: true },
  ]);
  if (!choice) return;
  const key = el.dataset.key;
  if (choice === "open") openApp(app);
  else if (choice === "pin") await saveSettings({ pinned: [...pinned, app.id] });
  else if (choice === "unpin") await saveSettings({ pinned: pinned.filter((p) => p !== app.id) });
  else if (choice === "left" || choice === "right") {
    const next = [...pinned];
    const j = idx + (choice === "left" ? -1 : 1);
    [next[idx], next[j]] = [next[j], next[idx]];
    await saveSettings({ pinned: next });
  } else if (choice === "quit") {
    await api.post(`apps/${app.id}/close`);
  } else if (choice === "hide") {
    await saveSettings({ hidden: [...(state.settings.hidden || []), app.id], pinned: pinned.filter((p) => p !== app.id) });
  } else if (choice === "uninstall") {
    if (await confirm(t("dialog.uninstall.title", { name: appName(app) }), t("dialog.uninstall.body"), t("menu.uninstall"),
      { danger: true, icon: app.icon, colors: app.colors })) {
      await api.post(`apps/${app.id}/uninstall`);
    }
  } else if (choice === "remove") {
    await api.del(`apps/${app.id}`);
  }
  render();
  focus.refocus(key, root);
}

export const home = {
  id: "home",
  el: null,
  enter() {
    root = this.el;
    if (!heroText) build();
    render();
    requestAnimationFrame(() => {
      if (!focus.focused() || !root.contains(focus.focused())) {
        const first = rowsEl.querySelector(".tile.focusable");
        if (first) focus.focus(first, { silent: true, instant: true });
      }
    });
  },
  leave() {},
  refresh() {
    if (root) render();
  },
  onAction(action) {
    if (action === "menu") {
      contextMenu();
      return true;
    }
    return false;
  },
  onBack() {
    // B on Home: jump back to the first shelf
    const first = rowsEl && rowsEl.querySelector(".tile.focusable");
    if (first && focus.focused() !== first) {
      focus.focus(first);
      play("back");
    }
  },
};

on("apps", () => home.refresh());
on("settings", () => home.refresh());
on("running", () => {
  if (heroApp) {
    const a = findApp(heroApp.id);
    if (a) { heroApp = null; showHero(a); }
  }
});
on("store", (job) => {
  if (job.state === "done" || job.state === "failed") {
    const app = state.apps.find((a) => a.flatpak === job.id);
    if (!app) return;
    if (job.state === "failed") toast(t("toast.installFailed", { name: appName(app) }), "download");
    else toast(t(job.action === "install" ? "toast.installed" : "toast.uninstalled", { name: appName(app) }), job.action === "install" ? "check" : "trash");
  }
});
