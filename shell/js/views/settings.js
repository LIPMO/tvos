// Settings: a glass sidebar of sections and a content pane with sub-pages.

import { api, on } from "../api.js";
import { clear, formatBytes, h, svg } from "../dom.js";
import * as focus from "../focus.js";
import { language, setLanguage, t, tr } from "../i18n.js";
import { pads, rumble, setSuspended, onRaw } from "../input.js";
import { liquid } from "../liquid.js";
import { play } from "../sound.js";
import { appName, refresh, saveSettings, state } from "../state.js";
import { confirm, dialog, picker, rows, showView, toast } from "../ui.js";
import { THEMES, themePreview } from "../wallpaper.js";
import { keyboard } from "../overlays/keyboard.js";
import { remoteCard } from "../overlays/remote.js";
import { startSaver } from "../overlays/screensaver.js";
import { COLORS, addProfile, avatar, selectProfile } from "../overlays/profiles.js";

const SECTIONS = [
  { id: "general", icon: "gear", colors: ["#8e8e93", "#3a3a3c"] },
  { id: "profiles", icon: "user", colors: ["#ff9f0a", "#c2410c"] },
  { id: "appearance", icon: "brush", colors: ["#ff9f0a", "#d6336c"] },
  { id: "network", icon: "wifi", colors: ["#0a84ff", "#0040a8"] },
  { id: "bluetooth", icon: "bluetooth", colors: ["#3b82f6", "#1e3a8a"] },
  { id: "controllers", icon: "pad", colors: ["#30d158", "#0b6b2c"] },
  { id: "remote", icon: "phone", colors: ["#40c8e0", "#0a4f6e"] },
  { id: "display", icon: "display", colors: ["#5e5ce6", "#2a1f7a"] },
  { id: "sound", icon: "speaker", colors: ["#ff375f", "#8a0f2e"] },
  { id: "apps", icon: "grid", colors: ["#64d2ff", "#0a5a9c"] },
  { id: "system", icon: "info", colors: ["#a1a1aa", "#27272a"] },
];

let root = null;
let sidebar = null;
let content = null;
let inner = null;
let section = "general";
let stack = []; // sub-page renderers: [{title, render}]
let cleanup = [];

function sectionMeta(id) {
  return SECTIONS.find((s) => s.id === id) || SECTIONS[0];
}

function build() {
  sidebar = h("nav.sidebar.glass", { data: { remember: "" } });
  inner = h("div.content-inner");
  content = h("div.content", { data: { scroll: "y", remember: "" } }, inner);
  root.append(h("div.page-head", h("span.head-icon", svg("gear")), h("h1", t("settings.title")), h("span.crumbs")), sidebar, content);
  root.classList.add("page");
  liquid(sidebar);
}

function renderSidebar() {
  clear(sidebar);
  sidebar.append(h("div.list", SECTIONS.map((s) =>
    h(`div.row.focusable${s.id === section ? ".current" : ""}`, {
      data: { key: `sec:${s.id}` },
      activate: () => openSection(s.id, true),
    },
    h("span.row-icon", { vars: { "--c1": s.colors[0], "--c2": s.colors[1] } }, svg(s.icon)),
    h("span.row-label", t(`settings.${s.id}`))))));
  for (const row of sidebar.querySelectorAll(".row")) {
    row.addEventListener("focus-in", () => {
      const id = row.dataset.key.slice(4);
      if (id !== section) openSection(id, false);
    });
  }
}

function openSection(id, enter) {
  if (id !== section || stack.length) {
    section = id;
    stack = [];
    for (const row of sidebar.querySelectorAll(".row")) row.classList.toggle("current", row.dataset.key === `sec:${id}`);
    renderContent();
  }
  if (enter) {
    play("select");
    focus.focusFirst(content);
  }
}

function crumbs() {
  const meta = sectionMeta(section);
  const parts = [t(`settings.${meta.id}`), ...stack.map((s) => s.title)];
  root.querySelector(".crumbs").textContent = parts.length > 1 ? parts.slice(1).join(" › ") : "";
}

function renderContent(keepFocus = false) {
  cleanup.forEach((fn) => fn());
  cleanup = [];
  const key = keepFocus && focus.focused() && content.contains(focus.focused()) ? focus.focused().dataset.key : null;
  clear(inner);
  inner.classList.remove("enter");
  void inner.offsetWidth;
  inner.classList.add("enter");
  content.scrollTop = 0;
  const top = stack[stack.length - 1];
  if (top) top.render(inner);
  else PAGES[section](inner);
  crumbs();
  if (key) focus.refocus(key, root);
}

function push(title, render) {
  stack.push({ title, render });
  renderContent();
  play("select");
  focus.focusFirst(content);
}

function pop() {
  stack.pop();
  renderContent();
  play("back");
  focus.focusFirst(content);
}

function header(el, meta, desc) {
  el.append(h("div.hero-row",
    h("span.big-icon", { vars: { "--c1": meta.colors[0], "--c2": meta.colors[1] } }, svg(meta.icon)),
    h("div", h("h2", t(`settings.${meta.id}`)), h("p", desc))));
}

function minutesLabel(n) {
  return n ? t("common.minutes", { n }) : t("common.never");
}

// ------------------------------------------------------------------ pages

const PAGES = {
  general(el) {
    const s = state.settings;
    header(el, sectionMeta("general"), t("general.desc"));
    el.append(h("div.list",
      rows.nav(t("general.language"), language() === "fr" ? "Français" : "English", async () => {
        const v = await picker({ title: t("general.language"), value: language(),
          options: [{ value: "fr", label: "Français" }, { value: "en", label: "English" }] });
        if (v && v !== language()) {
          setLanguage(v);
          await saveSettings({ language: v });
          root.querySelector(".page-head h1").textContent = t("settings.title");
          renderSidebar();
          renderContent();
          focus.refocus("sec:general", root);
        }
      }, { key: "lang" }),
      rows.nav(t("general.deviceName"), s.device_name, async () => {
        const v = await keyboard({ title: t("general.deviceName"), value: s.device_name });
        if (v && v.trim()) {
          await saveSettings({ device_name: v.trim().slice(0, 40) });
          const host = v.trim().normalize("NFKD").replace(/[^\w-]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 40);
          if (host) api.post("system/hostname", { name: host }).catch(() => {});
          renderContent(true);
        }
      }, { key: "name" }),
      rows.nav(t("general.timezone"), h("span.tz-value", "…"), async () => {
        const data = await api.get("system/timezones");
        const v = await picker({ title: t("general.timezone"), value: data.current,
          options: data.zones.map((z) => ({ value: z, label: z.replace(/_/g, " ").replace("/", " · ") })) });
        if (v) {
          await api.post("system/timezone", { zone: v });
          toast(t("toast.saved"), "check");
          renderContent(true);
        }
      }, { key: "tz" }),
      rows.toggle(t("general.clock24"), s.clock_24h, (v) => saveSettings({ clock_24h: v })),
      rows.section(t("general.saver")),
      rows.toggle(t("general.ambientEco"), s.ambient_eco !== false, (v) => saveSettings({ ambient_eco: v }),
        { sub: t("general.ambientEcoSub"), icon: "moon", colors: ["#5e5ce6", "#1c1a5e"] }),
      rows.action(t("general.ambientNow"), () => setTimeout(startSaver, 300), { icon: "clock", colors: ["#64d2ff", "#0a5a9c"] }),
      rows.nav(t("general.saverAfter"), minutesLabel(s.screensaver_minutes), async () => {
        const v = await picker({ title: t("general.saverAfter"), value: s.screensaver_minutes,
          options: [0, 2, 5, 10, 15, 30].map((n) => ({ value: n, label: minutesLabel(n) })) });
        if (v !== null) { await saveSettings({ screensaver_minutes: v }); renderContent(true); }
      }, { key: "saver" }),
      rows.nav(t("general.displayOff"), minutesLabel(s.display_off_minutes), async () => {
        const v = await picker({ title: t("general.displayOff"), value: s.display_off_minutes,
          options: [0, 15, 30, 60, 120, 240].map((n) => ({ value: n, label: minutesLabel(n) })) });
        if (v !== null) { await saveSettings({ display_off_minutes: v }); renderContent(true); }
      }, { key: "dpms" }),
      rows.section(t("settings.sound")),
      rows.toggle(t("general.sounds"), s.sounds, (v) => saveSettings({ sounds: v })),
      rows.toggle(t("general.rumble"), s.rumble, (v) => { saveSettings({ rumble: v }); if (v) rumble(0.6, 120); }),
    ));
    api.get("system/timezones").then((d) => {
      const v = el.querySelector(".tz-value");
      if (v) v.textContent = d.current.replace(/_/g, " ");
    }).catch(() => {});
  },

  appearance(el) {
    const s = state.settings;
    header(el, sectionMeta("appearance"), t("appearance.desc"));
    el.append(rows.section(t("appearance.wallpaper")));
    const grid = h("div.theme-grid");
    for (const name of Object.keys(THEMES)) {
      const card = h("div.theme-card.focusable", { data: { key: `theme:${name}` }, vars: { "--preview": themePreview(name) },
        activate: () => { saveSettings({ theme: name }); play("select"); renderContent(true); } },
      h("span", t(`theme.${name}`)), s.theme === name ? h("span.check", svg("check")) : null);
      grid.append(card);
    }
    el.append(grid, h("div.list",
      rows.toggle(t("appearance.refraction"), s.refraction, (v) => saveSettings({ refraction: v })),
      rows.toggle(t("appearance.transparency"), s.reduce_transparency, (v) => saveSettings({ reduce_transparency: v })),
      rows.toggle(t("appearance.motion"), s.reduce_motion, (v) => saveSettings({ reduce_motion: v })),
      rows.nav(t("appearance.scale"), scaleLabel(s.ui_scale), async () => {
        const v = await picker({ title: t("appearance.scale"), value: s.ui_scale,
          options: [0.85, 1, 1.15, 1.3].map((n) => ({ value: n, label: scaleLabel(n) })) });
        if (v !== null) { await saveSettings({ ui_scale: v }); renderContent(true); }
      }, { key: "scale" }),
      rows.slider(t("appearance.safe"), s.safe_area, (v) => saveSettings({ safe_area: v }),
        { min: 0, max: 8, step: 1, format: (v) => `${v} %` }),
      rows.note(t("appearance.safeNote")),
    ));
  },

  network(el) {
    header(el, sectionMeta("network"), t("network.desc"));
    const status = h("div.list");
    const list = h("div.list");
    el.append(status, rows.section(t("network.networks")), list);
    const paintStatus = (net) => {
      const p = net.primary;
      status.replaceChildren(
        net.available === false ? rows.note(t("network.unavailable")) : null,
        rows.toggle(t("network.wifi"), !!net.wifi_enabled, async (v) => {
          await api.post("network/wifi", { enabled: v });
          if (v) setTimeout(scan, 1500);
          else list.replaceChildren();
        }, { key: "wifi-toggle", icon: "wifi", colors: ["#0a84ff", "#0040a8"] }),
        rows.info(t("network.status"), p ? `${t("network.connected")} · ${p.type === "ethernet" ? t("network.ethernet") : p.connection}` : t("network.disconnected")),
        p && p.ip ? rows.info(t("network.address"), p.ip) : null,
      );
    };
    const paintList = (networks) => {
      if (!networks.length) {
        list.replaceChildren(h("div.empty", t("network.none")), rows.action(t("network.rescan"), scan, { icon: "restart" }));
        return;
      }
      list.replaceChildren(...networks.map((n) => {
        const level = Math.max(1, Math.min(4, Math.ceil(n.signal / 25)));
        const row = h("div.row.focusable", { data: { key: `ssid:${n.ssid}` }, activate: () => wifiActions(n) },
          h("span.row-label", n.ssid, h("small", n.active ? t("network.connected") : n.saved ? t("network.saved") : n.secure ? n.security : t("network.open"))),
          n.secure ? svg("lock", "chevron") : null,
          h("span.bars", { data: { level } }, h("i"), h("i"), h("i"), h("i")),
          n.active ? svg("check", "chevron") : null);
        return row;
      }), rows.action(t("network.rescan"), scan, { icon: "restart", key: "rescan" }));
    };
    const scan = async () => {
      list.replaceChildren(h("div.empty", h("div.spinner"), t("network.scanning")));
      try {
        const { networks } = await api.post("network/scan");
        const key = focus.focused() && focus.focused().dataset.key;
        paintList(networks);
        if (key && content.contains(focus.focused()) === false) focus.refocus(key, root);
      } catch {
        list.replaceChildren(h("div.empty", t("network.none")));
      }
    };
    const wifiActions = async (n) => {
      if (n.active) {
        const v = await dialog({ title: n.ssid, icon: "wifi", actions: [
          { label: t("network.forget"), value: "forget", danger: true }, { label: t("common.cancel"), value: null }] });
        if (v === "forget") { await api.post("network/forget", { ssid: n.ssid }); scan(); }
        return;
      }
      let password = null;
      if (n.secure && !n.saved) {
        password = await keyboard({ title: t("network.password", { ssid: n.ssid }), password: true, maxLength: 63 });
        if (password === null) return;
      }
      const wait = toastWait(t("network.connecting", { ssid: n.ssid }));
      const res = await api.post("network/connect", { ssid: n.ssid, password }).catch(() => ({ ok: false }));
      wait();
      if (res.ok) { toast(t("toast.wifiConnected", { ssid: n.ssid }), "wifi"); play("select"); }
      else { toast(res.error === "bad-password" ? t("toast.wifiBadPassword") : t("toast.wifiFailed"), "wifi-off"); play("error"); }
      scan();
    };
    paintStatus(state.network);
    cleanup.push(on("network", paintStatus));
    if (state.network.wifi_enabled !== false) scan();
  },

  bluetooth(el) {
    header(el, sectionMeta("bluetooth"), t("bt.desc"));
    const body = h("div.list", h("div.empty", h("div.spinner")));
    el.append(body);
    let scanning = false;
    const paint = (bt) => {
      if (!bt.available) { body.replaceChildren(h("div.empty", t("bt.unavailable"))); return; }
      const mine = bt.devices.filter((d) => d.paired);
      const others = bt.devices.filter((d) => !d.paired);
      const key = focus.focused() && content.contains(focus.focused()) ? focus.focused().dataset.key : null;
      body.replaceChildren(
        rows.toggle(t("bt.power"), bt.powered, async (v) => { paint(await api.post("bluetooth/power", { on: v })); },
          { icon: "bluetooth", colors: ["#3b82f6", "#1e3a8a"], key: "bt-power" }),
        bt.powered ? rows.section(t("bt.devices")) : null,
        ...(bt.powered ? (mine.length ? mine.map(deviceRow) : [rows.note(t("bt.none"))]) : []),
        bt.powered && others.length ? rows.section(t("bt.other")) : null,
        ...(bt.powered ? others.map(deviceRow) : []),
        bt.powered ? rows.action(scanning ? t("bt.scanning") : t("bt.scan"), doScan, { icon: "restart", key: "bt-scan" }) : null,
        bt.powered ? rows.note(t("bt.help")) : null);
      if (key) focus.refocus(key, root);
    };
    const kindIcon = { gamepad: "pad", audio: "headphones", keyboard: "keyboard", mouse: "mouse", phone: "phone", other: "bluetooth" };
    const deviceRow = (d) => h("div.row.focusable", { data: { key: `bt:${d.mac}` }, activate: () => deviceActions(d) },
      h("span.row-icon", { vars: { "--c1": d.connected ? "#30d158" : "#636366", "--c2": d.connected ? "#0b6b2c" : "#2c2c2e" } }, svg(kindIcon[d.kind] || "bluetooth")),
      h("span.row-label", d.name, h("small", d.paired ? (d.connected ? t("bt.connected") : t("bt.notConnected")) : d.mac)),
      d.battery != null ? h("span.row-value", `${d.battery} %`) : null,
      svg("chevron", "chevron"));
    const doScan = async () => {
      if (scanning) return;
      scanning = true;
      paint(await api.get("bluetooth"));
      try { paint(await api.post("bluetooth/scan")); } finally { scanning = false; }
      paint(await api.get("bluetooth"));
    };
    const deviceActions = async (d) => {
      if (!d.paired) {
        const wait = toastWait(t("bt.pairing", { name: d.name }));
        const res = await api.post(`bluetooth/${d.mac}/pair`).catch(() => ({ ok: false }));
        wait();
        if (res.ok) { toast(t("toast.btPaired", { name: d.name }), "bluetooth"); play("select"); } else { toast(t("toast.btFailed"), "bluetooth"); play("error"); }
        if (res.status) paint(res.status);
        return;
      }
      const v = await dialog({ title: d.name, icon: kindIcon[d.kind] || "bluetooth", actions: [
        d.connected ? { label: t("bt.disconnect"), value: "disconnect" } : { label: t("bt.connect"), value: "connect", primary: true },
        { label: t("bt.forget"), value: "remove", danger: true },
        { label: t("common.cancel"), value: null }] });
      if (!v) return;
      const res = await api.post(`bluetooth/${d.mac}/${v}`).catch(() => null);
      if (res && res.status) paint(res.status);
    };
    api.get("bluetooth").then(paint).catch(() => paint({ available: false }));
  },

  controllers(el) {
    header(el, sectionMeta("controllers"), t("ctl.desc"));
    const list = h("div.list");
    el.append(rows.section(t("ctl.connected")), list, h("div.list",
      rows.section(""),
      rows.nav(t("ctl.test"), null, () => push(t("ctl.test"), testerPage), { icon: "pad", colors: ["#30d158", "#0b6b2c"] }),
      rows.action(t("ctl.rumble"), () => { rumble(1, 600); play("toggle"); }, { icon: "sparkles", colors: ["#ff9f0a", "#9a4a00"] }),
      rows.nav(t("ctl.pair"), null, () => openSection("bluetooth", true), { icon: "bluetooth", colors: ["#3b82f6", "#1e3a8a"] }),
      rows.slider(t("ctl.mouseSpeed"), state.settings.mouse_speed, (v) => saveSettings({ mouse_speed: v }),
        { min: 0.25, max: 3, step: 0.25, format: (v) => `×${v.toFixed(2).replace(/\.?0+$/, "")}`, icon: "mouse", colors: ["#64d2ff", "#0a5a9c"] }),
      rows.section(t("ctl.shortcuts")),
      shortcutsList()));
    const paint = async () => {
      const data = await api.get("controllers").catch(() => ({ controllers: [], batteries: [] }));
      const browserPads = pads();
      const items = data.controllers.length ? data.controllers.map((c) => c.name) : browserPads.map((p) => p.id.replace(/\(.*?\)/g, "").trim());
      list.replaceChildren(...(items.length ? items.map((name) => {
        const bat = (data.batteries || []).find((b) => b.capacity != null);
        return h("div.row.static.focusable", { data: { key: `pad:${name}` } },
          h("span.row-icon", { vars: { "--c1": "#30d158", "--c2": "#0b6b2c" } }, svg("pad")),
          h("span.row-label", name),
          bat ? h("span.row-value.battery", svg("battery"), `${bat.capacity} %`) : null);
      }) : [rows.note(t("ctl.none"))]));
    };
    paint();
  },

  remote(el) {
    header(el, sectionMeta("remote"), t("remote.desc"));
    const enabled = state.settings.remote_enabled !== false;
    const devices = h("div.list");
    let card = null;
    if (enabled) {
      card = remoteCard();
      el.append(card.el);
      card.start();
      cleanup.push(() => card.stop());
    }
    el.append(h("div.list",
      rows.toggle(t("remote.enabled"), enabled, async (v) => {
        await saveSettings({ remote_enabled: v });
        renderContent(true);
      }, { icon: "phone", colors: ["#40c8e0", "#0a4f6e"], key: "remote-on" })),
    rows.note(t("remote.appNote")),
    rows.section(t("remote.devices")), devices);

    const paintDevices = (list) => {
      const key = focus.focused() && content.contains(focus.focused()) ? focus.focused().dataset.key : null;
      devices.replaceChildren(...(list.length ? list.map((d) =>
        rows.action(d.name, async () => {
          if (await confirm(t("remote.revokeTitle", { name: d.name }), t("remote.revokeBody"), t("remote.revoke"), { danger: true, icon: "trash" })) {
            await api.del(`remote/devices/${d.id}`);
            paintDevices((await api.get("remote")).devices);
          }
        }, { icon: "phone", colors: ["#636366", "#2c2c2e"], key: `dev:${d.id}`,
          sub: t("remote.added", { date: new Date(d.created * 1000).toLocaleDateString(language() === "fr" ? "fr-FR" : "en-US") }) }))
        : [rows.info(t("remote.none"), "")]));
      if (key) focus.refocus(key, root);
    };
    api.get("remote").then((r) => paintDevices(r.devices)).catch(() => {});
    cleanup.push(on("remote", (ev) => { if (ev.devices) paintDevices(ev.devices); }));
  },

  display(el) {
    header(el, sectionMeta("display"), t("display.desc"));
    const body = h("div.list", h("div.empty", h("div.spinner")));
    el.append(body);
    api.get("display").then((d) => {
      const out = (d.outputs || []).find((o) => o.active) || (d.outputs || [])[0];
      if (!out) { body.replaceChildren(rows.note(t("display.unavailable"))); return; }
      const res = (m) => `${m.width} × ${m.height}`;
      const hz = (r) => `${Math.round(r / 1000)} Hz`;
      const sizes = [...new Map(out.modes.map((m) => [res(m), m])).values()];
      body.replaceChildren(
        rows.info(t("display.output"), out.label),
        rows.nav(t("display.resolution"), res(out.current), async () => {
          const v = await picker({ title: t("display.resolution"), value: res(out.current),
            options: sizes.map((m) => ({ value: res(m), label: res(m), sub: m.height >= 2160 ? "4K Ultra HD" : m.height >= 1440 ? "QHD" : m.height >= 1080 ? "Full HD" : "HD" })) });
          if (!v || v === res(out.current)) return;
          const best = out.modes.filter((m) => res(m) === v).sort((a, b) => b.refresh - a.refresh)[0];
          applyMode(out, best);
        }, { key: "res" }),
        rows.nav(t("display.refresh"), hz(out.current.refresh), async () => {
          const options = out.modes.filter((m) => m.width === out.current.width && m.height === out.current.height);
          const v = await picker({ title: t("display.refresh"), value: out.current.refresh,
            options: options.map((m) => ({ value: m.refresh, label: hz(m.refresh) })) });
          if (!v || v === out.current.refresh) return;
          applyMode(out, options.find((m) => m.refresh === v));
        }, { key: "hz" }),
        rows.nav(t("display.scale"), `${Math.round(out.scale * 100)} %`, async () => {
          const v = await picker({ title: t("display.scale"), value: out.scale,
            options: [1, 1.25, 1.5, 1.75, 2].map((s) => ({ value: s, label: `${Math.round(s * 100)} %` })) });
          if (v) { await api.post("display/scale", { output: out.name, scale: v }); renderContent(true); }
        }, { key: "scale" }),
      );
    }).catch(() => body.replaceChildren(rows.note(t("display.unavailable"))));
  },

  sound(el) {
    header(el, sectionMeta("sound"), t("sound.desc"));
    const a = state.audio || {};
    const body = h("div.list",
      rows.slider(t("sound.volume"), a.volume ?? 0.5, (v) => api.post("audio/volume", { value: v }).catch(() => {}),
        { icon: "speaker", colors: ["#ff375f", "#8a0f2e"], key: "vol" }),
      rows.toggle(t("sound.mute"), !!a.muted, (v) => api.post("audio/mute", { muted: v }).catch(() => {}), { key: "mute" }),
      rows.section(t("sound.output")),
      ...(a.outputs || []).map((o) =>
        h("div.row.focusable", { data: { key: `out:${o.name}` }, activate: async () => {
          await api.post("audio/output", { name: o.name });
          play("select");
          await refresh();
          renderContent(true);
        } },
        h("span.row-label", o.label), o.default ? svg("check", "chevron") : null)),
      rows.section(t("general.sounds")),
      rows.toggle(t("general.sounds"), state.settings.sounds, (v) => saveSettings({ sounds: v })));
    el.append(body);
  },

  apps(el) {
    header(el, sectionMeta("apps"), t("apps.desc"));
    const hidden = new Set(state.settings.hidden || []);
    const list = state.apps.filter((a) => a.type !== "builtin" && (a.installed || a.type === "web"));
    el.append(h("div.list",
      rows.nav(t("apps.store"), null, () => showView("store"), { icon: "bag", colors: ["#0a84ff", "#3a2fb8"] }),
      rows.nav(t("apps.addSite"), null, addWebsite, { icon: "globeplus", colors: ["#5ac8fa", "#0a4fa8"] }),
      rows.action(t("apps.resetLayout"), async () => {
        await saveSettings({ pinned: ["youtube", "xcloud", "moonlight", "netflix", "geforcenow", "steam", "kodi", "spotify"], hidden: [] });
        toast(t("toast.saved"), "check");
        renderContent(true);
      }, { icon: "restart", colors: ["#8e8e93", "#3a3a3c"] }),
      rows.section(t("apps.visible")),
      ...list.map((a) => rows.toggle(appName(a), !hidden.has(a.id), (v) => {
        const next = new Set(state.settings.hidden || []);
        if (v) next.delete(a.id); else next.add(a.id);
        saveSettings({ hidden: [...next] });
      }, { icon: a.icon, colors: a.colors, key: `vis:${a.id}`, sub: tr(a.description).split(".")[0] }))));
  },

  profiles(el) {
    header(el, sectionMeta("profiles"), t("profiles.desc"));
    const data = state.profiles || { profiles: [] };
    const saved = (res) => { state.profiles = res; renderContent(true); };
    const edit = async (p) => {
      const isCurrent = p.id === data.current;
      const choice = await dialog({
        title: p.name, icon: "user", colors: [p.color, "#1c1c1e"],
        actions: [
          isCurrent ? null : { label: t("profiles.use"), value: "use", primary: true },
          { label: t("profiles.rename"), value: "rename" },
          { label: t("profiles.color"), value: "color" },
          isCurrent || p.id === "main" ? null : { label: t("profiles.delete"), value: "delete", danger: true },
          { label: t("common.cancel"), value: null },
        ].filter(Boolean),
      });
      if (choice === "use") await selectProfile(p.id);
      else if (choice === "rename") {
        const name = await keyboard({ title: t("profiles.name"), value: p.name, maxLength: 24 });
        if (name && name.trim()) saved(await api.patch(`profiles/${p.id}`, { name: name.trim() }));
      } else if (choice === "color") {
        const color = COLORS[(COLORS.indexOf(p.color) + 1) % COLORS.length];
        saved(await api.patch(`profiles/${p.id}`, { color }));
      } else if (choice === "delete") {
        if (await confirm(t("profiles.deleteTitle", { name: p.name }), t("profiles.deleteBody"), t("profiles.delete"),
          { danger: true, icon: "trash", colors: ["#ff6b5e", "#a51d14"] })) saved(await api.del(`profiles/${p.id}`));
      }
    };
    el.append(h("div.list", data.profiles.map((p) => h("div.row.focusable", { activate: () => edit(p), data: { key: `p:${p.id}` } },
      avatar(p, ".row-avatar"), h("span.row-label", p.name),
      p.id === data.current ? h("span.row-value", t("profiles.current")) : null, svg("chevron", "chevron")))),
    h("div.list", { style: { marginTop: "1rem" } },
      data.profiles.length < 8 ? rows.action(t("profiles.add"), async () => { if (await addProfile()) renderContent(true); },
        { icon: "plus", colors: ["#30d158", "#0b6b2c"], key: "add" }) : null,
      rows.toggle(t("profiles.ask"), data.ask_on_start !== false, async (v) => { state.profiles = await api.patch("profiles", { ask_on_start: v }); },
        { sub: t("profiles.askSub"), key: "ask" })),
    rows.note(t("profiles.note")));
  },

  system(el) {
    header(el, sectionMeta("system"), t("system.desc"));
    if (state.surface && state.surface.surface) {
      const box = h("div.list.surface-row");
      const paint = () => {
        const s = state.surface;
        const sub = s.running ? (s.log[s.log.length - 1] || t("surface.working")) : s.error ? t("installer.failedBody", { error: s.error })
          : s.installed ? t("surface.installed") : t("surface.sub");
        box.replaceChildren(rows.action(t("surface.row"), async () => {
          if (s.running || s.installed) return;
          if (await confirm(t("surface.confirmTitle"), t("surface.confirmBody"), t("surface.install"), { icon: "download", colors: ["#0a84ff", "#5e5ce6"] })) {
            state.surface = await api.post("surface/install");
            paint();
          }
        }, { icon: "display", colors: ["#0a84ff", "#5e5ce6"], sub, key: "surface", value: s.running ? "…" : null }));
      };
      paint();
      el.append(rows.section(t("surface.title")), box);
      cleanup.push(on("surface", async (s) => {
        state.surface = s;
        paint();
        if (s.done && !s.running) {
          const go = await dialog({
            title: t("surface.doneTitle"), body: s.mok ? t("surface.mokBody") : t("surface.doneBody"), icon: "check",
            colors: ["#30d158", "#0b6b2c"],
            actions: [{ label: t("installer.reboot"), value: true, primary: true }, { label: t("surface.later"), value: false }],
          });
          if (go) api.post("power/reboot");
        }
      }));
    }
    if (state.live) {
      el.append(h("div.list.install-row",
        rows.nav(t("installer.row"), null, () => showView("installer"), {
          icon: "disk", colors: ["#0a84ff", "#5e5ce6"], sub: t("installer.rowSub"), key: "install",
        })));
    }
    const updates = h("div.list");
    const about = h("div.list", h("div.empty", h("div.spinner")));
    el.append(rows.section(t("system.updates")), updates, rows.section(t("system.about")), about,
      rows.section(t("system.power")), h("div.list",
        rows.action(t("system.restartShell"), () => api.post("power/restart-shell"), { icon: "restart", colors: ["#64d2ff", "#0a5a9c"] }),
        rows.action(t("system.reboot"), async () => {
          if (await confirm(t("dialog.power.reboot"), t("dialog.power.body"), t("system.reboot"), { icon: "restart" })) api.post("power/reboot");
        }, { icon: "restart", colors: ["#ff9f0a", "#9a4a00"] }),
        rows.action(t("system.poweroff"), async () => {
          if (await confirm(t("dialog.power.poweroff"), t("dialog.power.body"), t("system.poweroff"), { danger: true, icon: "power", colors: ["#ff6b5e", "#a51d14"] })) api.post("power/poweroff");
        }, { icon: "power", colors: ["#ff453a", "#8a1a12"] }),
        rows.action(t("system.onboarding"), async () => { await saveSettings({ first_run: true }); showView("onboarding"); }, { icon: "sparkles", colors: ["#bf5af2", "#5b1a8a"] }),
        rows.action(t("system.reset"), async () => {
          if (await confirm(t("dialog.reset.title"), t("dialog.reset.body"), t("system.reset"), { danger: true, icon: "restart" })) {
            await api.post("settings/reset");
            await refresh();
            renderContent();
          }
        }, { danger: true, icon: "trash", colors: ["#ff453a", "#8a1a12"] })));

    const paintUpdates = (u) => {
      const total = (u.apt || 0) + (u.flatpak || 0);
      const key = focus.focused() && content.contains(focus.focused()) ? focus.focused().dataset.key : null;
      updates.replaceChildren(
        u.installing ? rows.info(t("system.installing"), "") :
          u.checking ? rows.info(t("system.checking"), "") :
            u.apt == null && u.flatpak == null ? rows.action(t("system.check"), () => api.post("updates/check"), { icon: "update", colors: ["#30d158", "#0b6b2c"], key: "upd" }) :
              total ? rows.action(t("system.install"), () => api.post("updates/install"), { icon: "download", colors: ["#0a84ff", "#0040a8"], value: t("system.available", { n: total }), key: "upd" }) :
                rows.action(t("system.upToDate"), () => api.post("updates/check"), { icon: "check", colors: ["#30d158", "#0b6b2c"], value: t("system.check"), key: "upd" }),
        u.log && u.log.length ? h("div.log", u.log.join("\n")) : null);
      if (key) focus.refocus(key, root);
    };
    api.get("updates").then(paintUpdates).catch(() => {});
    cleanup.push(on("updates", (u) => {
      paintUpdates(u);
      if (u.result && !u.installing) toast(t(u.result === "ok" ? "toast.updatesDone" : "toast.updatesFailed"), "update");
    }));

    api.get("system/info").then((i) => {
      const lang = language();
      const hours = Math.floor(i.uptime / 3600);
      const mins = Math.floor((i.uptime % 3600) / 60);
      about.replaceChildren(
        rows.info(t("system.version"), `${i.name} ${i.version}`),
        rows.info(t("system.os"), i.os),
        rows.info(t("system.kernel"), i.kernel),
        rows.info(t("system.cpu"), `${i.cpu} · ${i.cores} threads`),
        i.gpu ? rows.info(t("system.gpu"), i.gpu.replace(/\s*\(rev [^)]+\)/, "")) : null,
        rows.info(t("system.memory"), formatBytes(i.memory, lang)),
        rows.info(t("system.storage"), `${formatBytes(i.disk_total, lang)} · ${t("system.free", { n: formatBytes(i.disk_free, lang) })}`),
        rows.info(t("system.hostname"), i.hostname),
        rows.info(t("system.uptime"), hours ? `${hours} h ${mins} min` : `${mins} min`));
    }).catch(() => about.replaceChildren());
  },
};

async function applyMode(out, mode) {
  try {
    await api.post("display/mode", { output: out.name, width: mode.width, height: mode.height, refresh: mode.refresh });
  } catch {
    play("error");
    return;
  }
  let n = 15;
  let timer = 0;
  const choice = await dialog({
    title: t("dialog.display.title"),
    body: t("dialog.display.body", { n }),
    icon: "display",
    colors: ["#5e5ce6", "#2a1f7a"],
    actions: [{ label: t("dialog.display.keep"), value: "keep", primary: true }, { label: t("dialog.display.revert"), value: "revert" }],
    onOpen: (card, finish) => {
      const p = card.querySelector("p");
      timer = setInterval(() => {
        n -= 1;
        p.textContent = t("dialog.display.body", { n });
        if (n <= 0) finish("revert");
      }, 1000);
    },
  });
  clearInterval(timer);
  await api.post(choice === "keep" ? "display/confirm" : "display/revert").catch(() => {});
  setTimeout(() => renderContent(true), 400);
}

function scaleLabel(v) {
  if (v < 0.95) return t("appearance.small");
  if (v > 1.2) return t("appearance.large");
  if (v > 1.05) return `${t("appearance.large")} −`;
  return t("appearance.standard");
}

function shortcutsList() {
  const glyphs = (...names) => h("span.keys", names.map((n) => (n === "+" ? h("span.faint", "+") : h(`span.btn-glyph.g-${n}`, n === "guide" ? svg("guide") : n.toUpperCase().replace("MENU", "☰").replace("VIEW", "⧉").replace("DPAD", "✛")))));
  const items = [
    [["guide"], "tip.guide"], [["guide"], "tip.guideHold", true], [["guide", "+", "y"], "tip.guideY"],
    [["guide", "+", "x"], "tip.guideX"], [["guide", "+", "dpad"], "tip.guideUpDown"], [["guide", "+", "view"], "tip.guideView"],
    [["guide", "+", "b"], "tip.guideB"], [["menu"], "tip.menu"],
  ];
  return h("div.tips", { style: { margin: "0.4rem 1.4rem" } }, items.map(([keys, label, hold]) =>
    h("div.tip", glyphs(...keys), h("span.desc", t(label) + (hold ? ` (${t("hold")})` : "")))));
}

function testerPage(el) {
  const names = ["A", "B", "X", "Y", "LB", "RB", "LT", "RT", "⧉", "☰", "LS", "RS", "↑", "↓", "←", "→"];
  const keys = names.map((n) => h("div.k", n));
  const sticks = [h("div.stick", h("i")), h("div.stick", h("i"))];
  el.append(h("div.hero-row", h("div", h("h2", t("ctl.test")), h("p", t("ctl.testHint")))),
    h("div.tester", keys), h("div.sticks", sticks));
  setSuspended(true);
  let exitSince = 0;
  onRaw((gp) => {
    gp.buttons.forEach((b, i) => keys[i] && keys[i].classList.toggle("on", b.pressed || b.value > 0.5));
    sticks[0].style.setProperty("--x", gp.axes[0] || 0);
    sticks[0].style.setProperty("--y", gp.axes[1] || 0);
    sticks[1].style.setProperty("--x", gp.axes[2] || 0);
    sticks[1].style.setProperty("--y", gp.axes[3] || 0);
    const both = gp.buttons[1] && gp.buttons[1].pressed && gp.buttons[9] && gp.buttons[9].pressed;
    if (both) {
      exitSince = exitSince || performance.now();
      if (performance.now() - exitSince > 600) { exitSince = 0; leaveTester(); }
    } else exitSince = 0;
  });
  const onKey = (e) => { if (e.key === "Escape") leaveTester(); };
  window.addEventListener("keydown", onKey, true);
  cleanup.push(() => { setSuspended(false); onRaw(null); window.removeEventListener("keydown", onKey, true); });
  el.append(h("div.focusable", { data: { key: "tester" }, style: { height: "1px" } }));
}

function leaveTester() {
  setSuspended(false);
  onRaw(null);
  pop();
}

async function addWebsite() {
  const name = await keyboard({ title: t("apps.siteName") });
  if (!name) return;
  const url = await keyboard({ title: t("apps.siteUrl"), value: "https://" });
  if (!url || url === "https://") return;
  try {
    await api.post("apps/website", { name, url });
    toast(t("toast.websiteAdded", { name }), "globe");
  } catch (err) {
    toast(err.message, "info");
  }
}

function toastWait(text) {
  const el = h("div.toast.glass.pill", h("div.spinner", { style: { width: "1.5rem", height: "1.5rem", borderWidth: "0.16rem" } }), h("span", text));
  document.getElementById("toasts").append(el);
  return () => { el.classList.add("out"); setTimeout(() => el.remove(), 340); };
}

export const settingsView = {
  id: "settings",
  el: null,
  enter(params = {}) {
    root = this.el;
    if (!sidebar) build();
    section = params.section || section || "general";
    stack = [];
    renderSidebar();
    renderContent();
    requestAnimationFrame(() => {
      if (params.section) focus.focusFirst(content);
      else focus.refocus(`sec:${section}`, root) || focus.focusFirst(sidebar);
    });
  },
  leave() {
    cleanup.forEach((fn) => fn());
    cleanup = [];
  },
  onAction() {
    return false;
  },
  onBack() {
    if (stack.length) {
      if (stack[stack.length - 1].render === testerPage) return;
      pop();
      return;
    }
    if (content.contains(focus.focused())) {
      focus.refocus(`sec:${section}`, root);
      play("back");
      return;
    }
    showView("home", {}, { push: false });
    play("back");
  },
};
