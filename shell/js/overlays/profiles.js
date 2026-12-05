// Profiles: "Who's watching?" and switching. Each profile has its own
// settings and its own web app accounts.

import { api } from "../api.js";
import { h, hints, svg } from "../dom.js";
import { t } from "../i18n.js";
import { play } from "../sound.js";
import { refresh, state } from "../state.js";
import { closeAllLayers, openLayer, resetHistory, showView, toast } from "../ui.js";
import { keyboard } from "./keyboard.js";

export const COLORS = ["#0a84ff", "#ff375f", "#30d158", "#ff9f0a", "#bf5af2", "#64d2ff", "#ffd60a", "#ac8e68"];

export function initial(name) {
  return ([...(name || "?").trim()][0] || "?").toUpperCase();
}

export function avatar(p, cls = "") {
  return h(`span.avatar${cls}`, { vars: { "--c": p.color || COLORS[0] } }, initial(p.name));
}

export function currentProfile() {
  const data = state.profiles || { profiles: [] };
  return data.profiles.find((p) => p.id === data.current) || data.profiles[0];
}

export async function selectProfile(id) {
  await api.post(`profiles/${id}/select`);
  await refresh();
  closeAllLayers();
  resetHistory();
  showView("home", {}, { push: false });
  const p = currentProfile();
  if (p) toast(t("profiles.hello", { name: p.name }), "check");
}

export async function addProfile() {
  const name = await keyboard({ title: t("profiles.name"), maxLength: 24 });
  if (!name || !name.trim()) return null;
  const data = await api.post("profiles", { name: name.trim() });
  state.profiles = data;
  return data.profiles[data.profiles.length - 1];
}

/** Full-screen picker. With `required`, B does not dismiss it (startup). */
export function openProfilePicker({ required = false } = {}) {
  const data = state.profiles || { profiles: [], current: null };
  let layer = null;
  const items = data.profiles.map((p) => h(`div.pp-item.focusable${p.id === data.current ? ".current" : ""}`, {
    data: { key: p.id },
    activate: async () => {
      play("launch");
      if (p.id === data.current) { layer.close(true); return; }
      await selectProfile(p.id);
    },
  }, avatar(p, ".big"), h("span.pp-name", p.name)));
  if (data.profiles.length < 8) {
    items.push(h("div.pp-item.focusable.add", {
      data: { key: "add" },
      activate: async () => {
        const p = await addProfile();
        if (p) { layer.close(true); openProfilePicker({ required }); }
      },
    }, h("span.avatar.big.add", svg("plus")), h("span.pp-name", t("profiles.add"))));
  }
  const box = h("div.profile-picker",
    h("h1", t("profiles.who")),
    h("div.pp-grid", items),
    hints([["a", t("common.select")], required ? null : ["b", t("common.back")]]));
  layer = openLayer(box, {
    className: "pp-layer",
    onBack: () => { if (!required) layer.close(); },
    focus: items.find((el) => el.classList.contains("current")) || items[0],
  });
  play("open");
  return layer;
}
