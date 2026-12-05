// Store: optional Flathub applications, installed per user in one click.

import { api, on } from "../api.js";
import { clear, h, svg } from "../dom.js";
import * as focus from "../focus.js";
import { t } from "../i18n.js";
import { liquid } from "../liquid.js";
import { play } from "../sound.js";
import { appDesc, appName, app as findApp, state } from "../state.js";
import { openApp, tile } from "../tiles.js";
import { confirm, dialog, showView } from "../ui.js";

const ORDER = ["cloud", "games", "video", "music"];
let root = null;
let inner = null;

function storeApps() {
  return state.apps.filter((a) => a.type === "flatpak");
}

function actionLabel(app) {
  const job = state.storeJobs[app.flatpak];
  if (job) {
    if (job.action === "uninstall") return h("span.get", t("store.removing"));
    return h("div.progress", { vars: { "--p": `${job.progress || 0}%` } }, h("i"));
  }
  return app.installed ? h("span.get.installed", t("store.open")) : h("span.get", t("store.get"));
}

function card(app) {
  const el = h("div.store-card.focusable", { data: { key: app.id, app: app.id } },
    tile(app, { focusable: false, badges: false }),
    h("div.info", h("b", appName(app)), h("span", appDesc(app))),
    h("div.action", actionLabel(app)));
  el.activate = () => details(app);
  return el;
}

async function details(app) {
  const job = state.storeJobs[app.flatpak];
  if (job) return;
  if (!app.installed) {
    play("select");
    await api.post(`apps/${app.id}/install`);
    return;
  }
  const choice = await dialog({
    title: appName(app), body: appDesc(app), icon: app.icon, colors: app.colors,
    actions: [
      { label: t("store.open").toLowerCase().replace(/^./, (c) => c.toUpperCase()), value: "open", primary: true, icon: "open" },
      { label: t("store.uninstall"), value: "uninstall", danger: true, icon: "trash" },
      { label: t("common.cancel"), value: null },
    ],
  });
  if (choice === "open") openApp(app);
  else if (choice === "uninstall") {
    if (await confirm(t("dialog.uninstall.title", { name: appName(app) }), t("dialog.uninstall.body"), t("store.uninstall"),
      { danger: true, icon: app.icon, colors: app.colors })) {
      await api.post(`apps/${app.id}/uninstall`);
    }
  }
}

function render() {
  const key = focus.focused() && root.contains(focus.focused()) ? focus.focused().dataset.key : null;
  clear(inner);
  const featured = ["steam", "moonlight", "retroarch", "plex", "spotify"].map(findApp).filter(Boolean);
  const banner = h("div.store-banner.glass",
    h("div", h("h2", t("store.headline")), h("p", state.storeAvailable ? t("store.lead") : t("store.unavailable"))),
    h("div.banner-tiles", featured.map((a) => tile(a, { focusable: false, badges: false, name: false }))));
  inner.append(banner);
  liquid(banner);
  for (const cat of ORDER) {
    const apps = storeApps().filter((a) => a.category === cat);
    if (!apps.length) continue;
    inner.append(h("div.store-section", h("h3", t(`cat.${cat}`)), h("div.store-grid", apps.map(card))));
  }
  if (!focus.refocus(key, root)) {
    const first = inner.querySelector(".store-card");
    if (first && root.classList.contains("active")) focus.focus(first, { silent: true, instant: true });
  }
}

function updateCard(flatpak) {
  const app = state.apps.find((a) => a.flatpak === flatpak);
  if (!app || !inner) return;
  const el = inner.querySelector(`.store-card[data-app="${app.id}"] .action`);
  if (el) el.replaceChildren(actionLabel(app));
}

export const storeView = {
  id: "store",
  el: null,
  enter(params = {}) {
    root = this.el;
    if (!inner) {
      inner = h("div.store-inner");
      root.append(
        h("div.page-head", h("span.head-icon", { vars: { "--c1": "#0a84ff", "--c2": "#3a2fb8" } }, svg("bag")), h("h1", t("store.title"))),
        h("div.store-scroll", { data: { scroll: "y" } }, inner));
    }
    root.querySelector(".page-head h1").textContent = t("store.title");
    render();
    requestAnimationFrame(() => {
      if (params.focus && focus.refocus(params.focus, root)) return;
      const first = inner.querySelector(".store-card");
      if (first) focus.focus(first, { silent: true, instant: true });
    });
  },
  leave() {},
  onAction() { return false; },
  onBack() {
    showView("home", {}, { push: false });
    play("back");
  },
};

on("store", (job) => updateCard(job.id));
on("apps", () => { if (root && root.classList.contains("active")) render(); });
