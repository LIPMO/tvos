// Control Center: quick toggles, volume, power and open apps.

import { currentProfile, openProfilePicker } from "./profiles.js";
import { api, on } from "../api.js";
import { h, svg } from "../dom.js";
import * as focus from "../focus.js";
import { locale, t } from "../i18n.js";
import { liquid } from "../liquid.js";
import { play } from "../sound.js";
import { appName, app as findApp, state } from "../state.js";
import { confirm, openLayer, showView } from "../ui.js";
import { openRemoteDialog } from "./remote.js";
import { startSaver } from "./screensaver.js";

let layer = null;

function ccTile(iconName, title, sub, activate, opts = {}) {
  return h(`div.cc-tile.focusable${opts.on ? ".on" : ""}${opts.danger ? ".danger" : ""}${opts.wide ? ".wide" : ""}`,
    { activate, data: { key: opts.key || title } },
    h("span.ic", svg(iconName)), h("div", h("b", title), sub ? h("small", sub) : null));
}

function volumeTile() {
  const audio = state.audio || {};
  let v = audio.volume ?? 0.5;
  const fill = h("i");
  const bar = h("div.slider", fill);
  const label = h("small", `${Math.round(v * 100)} %`);
  const paint = () => {
    bar.style.setProperty("--v", `${Math.round(v * 100)}%`);
    label.textContent = audio.muted ? "—" : `${Math.round(v * 100)} %`;
  };
  paint();
  const el = h("div.cc-tile.wide.focusable", { data: { key: "volume" },
    activate: () => { api.post("audio/mute", {}).then((a) => { Object.assign(audio, a); paint(); }); play("toggle"); } },
  h("span.ic", svg(audio.muted ? "mute" : "speaker")), h("div", { style: { minWidth: "6rem" } }, h("b", t("cc.volume")), label), bar);
  el.nav = (dir) => {
    if (dir !== "left" && dir !== "right") return false;
    v = Math.max(0, Math.min(1, Math.round((v + (dir === "right" ? 0.05 : -0.05)) * 20) / 20));
    paint();
    play("move");
    api.post("audio/volume", { value: v }).catch(() => {});
    return true;
  };
  return el;
}

function render(box) {
  const now = new Date();
  const net = state.network || {};
  const primary = net.primary;
  const wifiSub = primary ? (primary.type === "ethernet" ? t("network.ethernet") : primary.connection) : t("cc.offline");
  const running = state.running.map((r) => findApp(r.id)).filter(Boolean);
  const close = () => layer && layer.close(true);

  box.replaceChildren(
    h("div.cc-head",
      h("div.time", now.toLocaleTimeString(locale(), { hour: "2-digit", minute: "2-digit", hour12: !state.settings.clock_24h })),
      h("div.date", now.toLocaleDateString(locale(), { weekday: "long", day: "numeric", month: "long" }))),
    h("div.cc-grid",
      ccTile(primary && primary.type === "ethernet" ? "ethernet" : primary ? "wifi" : "wifi-off", t("cc.wifi"), wifiSub,
        () => { close(); showView("settings", { section: "network" }); }, { on: !!primary, key: "wifi" }),
      ccTile("bluetooth", t("cc.bluetooth"), t("settings.bluetooth"),
        () => { close(); showView("settings", { section: "bluetooth" }); }, { on: true, key: "bt" }),
      volumeTile(),
      ccTile("sparkles", t("cc.saver"), t("cc.saverSub"), () => { close(); setTimeout(startSaver, 300); }, { key: "saver" }),
      ccTile("sleep", t("cc.sleep"), null, async () => { close(); await api.post("power/suspend"); }, { key: "sleep" }),
      ccTile("restart", t("cc.restart"), null, async () => {
        if (await confirm(t("dialog.power.reboot"), t("dialog.power.body"), t("cc.restart"), { icon: "restart" })) {
          close(); await api.post("power/reboot");
        }
      }, { key: "reboot" }),
      ccTile("power", t("cc.poweroff"), null, async () => {
        if (await confirm(t("dialog.power.poweroff"), t("dialog.power.body"), t("cc.poweroff"), { danger: true, icon: "power", colors: ["#ff6b5e", "#a51d14"] })) {
          close(); await api.post("power/poweroff");
        }
      }, { danger: true, key: "poweroff" })),
    running.length ? h("div.cc-section", t("cc.running")) : null,
    running.length ? h("div.cc-apps", running.map((a) =>
      h("div.row.focusable", { data: { key: `run:${a.id}` }, activate: () => { close(); api.post(`apps/${a.id}/launch`); play("select"); } },
        h("span.row-icon", { vars: { "--c1": a.colors[0], "--c2": a.colors[1] } }, svg(a.icon)),
        h("span.row-label", appName(a)), svg("chevron", "chevron")))) : null,
    h("div.cc-foot",
      ccTile("phone", t("cc.remote"), t("cc.remoteSub"), () => { close(); setTimeout(openRemoteDialog, 200); }, { key: "remote" }),
      ccTile("user", t("profiles.title"), (currentProfile() || {}).name, () => { close(); setTimeout(() => openProfilePicker(), 200); }, { key: "profiles" }),
      ccTile("gear", t("cc.settings"), null, () => { close(); showView("settings"); }, { key: "settings" })),
  );
}

export function toggleControlCenter() {
  if (layer && !layer.closed) {
    layer.close();
    layer = null;
    return;
  }
  openControlCenter();
}

export function openControlCenter() {
  if (layer && !layer.closed) return;
  const box = h("div.cc.glass");
  render(box);
  layer = openLayer(box, { onClose: () => { layer = null; }, focus: '[data-key="volume"]' });
  liquid(box, { refract: 1.2 });
  play("open");
  const refresh = () => {
    if (!layer || layer.closed) return;
    const key = focus.focused() && focus.focused().dataset.key;
    render(box);
    focus.refocus(key, layer.el);
  };
  const offs = [on("running", refresh), on("network", refresh)];
  const prevClose = layer.close;
  layer.close = (silent) => { offs.forEach((off) => off()); prevClose(silent); };
}

export function controlCenterOpen() {
  return !!(layer && !layer.closed);
}
