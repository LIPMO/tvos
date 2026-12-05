// First-run assistant: welcome, language, network, wallpaper, controller tips.

import { api } from "../api.js";
import { h, svg } from "../dom.js";
import * as focus from "../focus.js";
import { setLanguage, t } from "../i18n.js";
import { liquid } from "../liquid.js";
import { play } from "../sound.js";
import { refresh, saveSettings, state } from "../state.js";
import { resetHistory, showView, toast } from "../ui.js";
import { THEMES, themePreview } from "../wallpaper.js";
import { keyboard } from "../overlays/keyboard.js";
import { COLORS, avatar, currentProfile } from "../overlays/profiles.js";

const STEPS = ["welcome", "language", "profile", "network", "theme", "controls", "ready"];
const HELLOS = ["Bienvenue", "Welcome", "Bienvenido", "Willkommen", "Benvenuto", "Bem-vindo", "ようこそ", "Welkom"];

let root = null;
let step = 0;
let helloTimer = 0;

function card(...children) {
  const el = h("div.ob-card.glass", children);
  liquid(el, { refract: 1.1 });
  return el;
}

function stepLabel() {
  return h("div.ob-step", t("ob.step", { n: step, total: STEPS.length - 2 }));
}

function next() {
  step = Math.min(STEPS.length - 1, step + 1);
  play("select");
  render();
}

function render() {
  clearInterval(helloTimer);
  const name = STEPS[step];
  const body = RENDER[name]();
  root.replaceChildren(body);
  requestAnimationFrame(() => focus.focusFirst(root, ".primary"));
}

const RENDER = {
  welcome() {
    const hello = h("div.hello", h("span", HELLOS[0]));
    let i = 0;
    helloTimer = setInterval(() => {
      i = (i + 1) % HELLOS.length;
      hello.replaceChildren(h("span", HELLOS[i]));
    }, 1800);
    const go = h("button.button.focusable.primary", { activate: next, style: { opacity: 0, position: "absolute" } }, "go");
    return h("div.welcome", h("div.orb"), h("h1", "GlaceOS"), hello, h("div.press", t("ob.press")), go);
  },
  language() {
    const choose = (lang) => () => { setLanguage(lang); saveSettings({ language: lang }); next(); };
    return card(stepLabel(), h("h1", t("ob.language")), h("p.lead", t("ob.languageLead")),
      h("div.ob-body.list",
        h(`div.row.focusable${state.settings.language === "fr" ? ".primary" : ""}`, { activate: choose("fr") }, h("span.row-label", "Français"), svg("chevron", "chevron")),
        h(`div.row.focusable${state.settings.language === "en" ? ".primary" : ""}`, { activate: choose("en") }, h("span.row-label", "English"), svg("chevron", "chevron"))));
  },
  network() {
    const net = state.network || {};
    const list = h("div.list", { data: { scroll: "y" }, style: { maxHeight: "19rem", overflow: "hidden", padding: "0.3rem" } });
    const actions = h("div.ob-actions",
      h(`button.button.focusable${net.online ? ".primary" : ""}`, { activate: next }, net.online ? t("common.continue") : t("common.skip")));
    const el = card(stepLabel(), h("h1", t("ob.network")),
      h("p.lead", net.online ? t("ob.networkOk", { name: net.primary.type === "ethernet" ? t("network.ethernet") : net.primary.connection }) : t("ob.networkLead")),
      h("div.ob-body", net.online ? null : list), actions);
    if (!net.online) {
      list.append(h("div.empty", h("div.spinner"), t("network.scanning")));
      api.post("network/scan").then(({ networks }) => {
        list.replaceChildren(...networks.slice(0, 8).map((n) => h("div.row.focusable", {
          activate: async () => {
            let password = null;
            if (n.secure && !n.saved) {
              password = await keyboard({ title: t("network.password", { ssid: n.ssid }), password: true, maxLength: 63 });
              if (password === null) return;
            }
            const res = await api.post("network/connect", { ssid: n.ssid, password }).catch(() => ({ ok: false }));
            if (res.ok) {
              toast(t("toast.wifiConnected", { ssid: n.ssid }), "wifi");
              state.network = await api.get("network");
              next();
            } else {
              play("error");
              toast(res.error === "bad-password" ? t("toast.wifiBadPassword") : t("toast.wifiFailed"), "wifi-off");
            }
          },
        }, h("span.row-label", n.ssid), n.secure ? svg("lock", "chevron") : null,
        h("span.bars", { data: { level: Math.max(1, Math.min(4, Math.ceil(n.signal / 25))) } }, h("i"), h("i"), h("i"), h("i")))));
        if (!focus.focused() || !root.contains(focus.focused())) focus.focusFirst(root);
      }).catch(() => list.replaceChildren());
    }
    return el;
  },
  profile() {
    const p = currentProfile() || { id: "main", name: "", color: COLORS[0] };
    const save = async (patch) => { await api.patch(`profiles/${p.id}`, patch); await refresh(); render(); };
    const nameBtn = h("button.button.focusable", {
      activate: async () => {
        const name = await keyboard({ title: t("profiles.name"), value: p.name === "Moi" ? "" : p.name, maxLength: 24 });
        if (name && name.trim()) save({ name: name.trim() });
      },
    }, svg("keyboard"), t("ob.profileName"));
    const colors = h("div.ob-colors", COLORS.map((c) => h(`div.ob-color.focusable${c === p.color ? ".on" : ""}`,
      { vars: { "--c": c }, activate: () => save({ color: c }) }, c === p.color ? svg("check") : null)));
    return card(stepLabel(), h("h1", t("ob.profile")), h("p.lead", t("ob.profileLead")),
      h("div.ob-body.ob-profile", avatar(p, ".huge"), h("div.ob-pside", h("div.ob-pname", p.name), nameBtn, colors)),
      h("div.ob-actions", h("button.button.focusable.primary", { activate: next }, t("common.continue"))));
  },
  theme() {
    const grid = h("div.theme-grid", Object.keys(THEMES).map((name) =>
      h(`div.theme-card.focusable${state.settings.theme === name ? ".primary" : ""}`, {
        vars: { "--preview": themePreview(name) },
        activate: () => { saveSettings({ theme: name }); next(); },
      }, h("span", t(`theme.${name}`)))));
    for (const el of grid.children) {
      el.addEventListener("focus-in", () => {
        const name = Object.keys(THEMES)[[...grid.children].indexOf(el)];
        document.dispatchEvent(new CustomEvent("preview-theme", { detail: name }));
      });
    }
    return card(stepLabel(), h("h1", t("ob.theme")), h("p.lead", t("ob.themeLead")), h("div.ob-body", grid));
  },
  controls() {
    const g = (...names) => h("span.keys", names.map((n) => (n === "+" ? h("span.faint", "+")
      : h(`span.btn-glyph.g-${n}`, n === "guide" ? svg("guide") : ({ menu: "☰", view: "⧉", dpad: "✛" }[n] || n.toUpperCase())))));
    const tips = [
      [g("guide"), t("tip.guide")], [g("guide"), `${t("tip.guideHold")} (${t("hold")})`],
      [g("guide", "+", "y"), t("tip.guideY")], [g("guide", "+", "x"), t("tip.guideX")],
      [g("guide", "+", "dpad"), t("tip.guideUpDown")], [g("guide", "+", "view"), t("tip.guideView")],
      [g("menu"), t("tip.menu")], [g("guide", "+", "b"), t("tip.guideB")],
    ];
    return card(stepLabel(), h("h1", t("ob.controls")), h("p.lead", t("ob.controlsLead")),
      h("div.ob-body.tips", tips.map(([keys, label]) => h("div.tip", keys, h("span.desc", label)))),
      h("div.ob-actions", h("button.button.focusable.primary", { activate: next }, t("common.continue"))));
  },
  ready() {
    if (state.live) {
      return h("div.welcome", h("div.orb"), h("h1", t("ob.installTitle")), h("div.hello.long", t("ob.installText")),
        h("div.ob-actions.center",
          h("button.button.focusable.primary", { activate: () => finish("installer") }, svg("disk"), t("ob.install")),
          h("button.button.focusable", { activate: () => finish() }, t("ob.tryLive"))));
    }
    return h("div.welcome", h("div.orb"), h("h1", t("ob.ready")), h("div.hello", t("ob.readyLead")),
      h("button.button.focusable.primary", { activate: () => finish(), style: { marginTop: "1.6rem" } }, t("ob.start")));
  },
};

async function finish(then) {
  play("launch");
  await saveSettings({ first_run: false });
  resetHistory();
  showView("home", {}, { push: false });
  if (then) showView(then);
}

export const onboardingView = {
  id: "onboarding",
  el: null,
  enter() {
    root = this.el;
    step = 0;
    render();
  },
  leave() { clearInterval(helloTimer); },
  onAction() { return false; },
  onBack() {
    if (step > 0) {
      step -= 1;
      play("back");
      render();
    }
  },
};

