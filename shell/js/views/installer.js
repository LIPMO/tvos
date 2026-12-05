// Install GlaceOS from the USB stick to a disk, entirely with the controller.
// pick a disk → confirm erase → 5 s countdown → progress → restart

import { api, on } from "../api.js";
import { formatBytes, h, hints, svg } from "../dom.js";
import * as focus from "../focus.js";
import { language, t } from "../i18n.js";
import { liquid } from "../liquid.js";
import { play } from "../sound.js";
import { back, confirm, dialog, rows } from "../ui.js";

const STEPS = ["prepare", "copy", "boot", "finish"];
let root = null;
let card = null;
let off = null;
let phase = "pick"; // pick | running | done | failed

function ring(progress) {
  const r = 54;
  const c = 2 * Math.PI * r;
  return `<svg viewBox="0 0 120 120" class="ring">
    <circle cx="60" cy="60" r="${r}" class="track"/>
    <circle cx="60" cy="60" r="${r}" class="bar" style="stroke-dasharray:${c};stroke-dashoffset:${c * (1 - progress / 100)}"/>
  </svg>`;
}

function shell(...children) {
  card.replaceChildren(...children);
}

async function renderPick() {
  phase = "pick";
  shell(h("div.inst-head",
    h("span.big-icon", { vars: { "--c1": "#0a84ff", "--c2": "#5e5ce6" } }, svg("download")),
    h("div", h("h1", t("installer.title")), h("p", t("installer.desc")))),
  h("div.section-title", t("installer.pick")),
  h("div.list.inst-disks", h("div.empty", h("div.spinner"))),
  hints([["a", t("common.select")], ["b", t("common.back")]]));
  const list = card.querySelector(".inst-disks");
  let status;
  try {
    status = await api.get("installer");
  } catch {
    status = { disks: [] };
  }
  if (status.running) { renderRunning(status); return; }
  const lang = language();
  if (!status.disks.length) {
    list.replaceChildren(rows.info(t("installer.noDisk"), ""));
  } else {
    list.replaceChildren(...status.disks.map((d) => rows.nav(d.model, formatBytes(d.size, lang), () => pickDisk(d), {
      icon: "disk", colors: d.removable ? ["#ff9f0a", "#9a4a00"] : ["#64d2ff", "#0a5a9c"], key: `disk:${d.path}`,
      sub: [d.path.replace("/dev/", ""), d.transport.toUpperCase(), d.removable ? t("installer.removable") : null].filter(Boolean).join(" · "),
    })));
  }
  focus.focusFirst(root);
}

async function pickDisk(disk) {
  const size = formatBytes(disk.size, language());
  const ok = await confirm(t("installer.warnTitle", { disk: disk.model }), t("installer.warnBody", { size }),
    t("installer.erase"), { danger: true, icon: "trash", colors: ["#ff6b5e", "#a51d14"] });
  if (!ok) return;
  // Last chance: a 5 second countdown, cancelled with B or the button.
  let n = 5;
  let timer = 0;
  const go = await dialog({
    title: t("installer.confirmTitle"),
    body: t("installer.confirmBody", { disk: disk.model }),
    icon: "download",
    colors: ["#0a84ff", "#5e5ce6"],
    actions: [{ label: t("common.cancel"), value: false }],
    onOpen(cardEl, finish) {
      const p = cardEl.querySelector("p");
      const tick = () => {
        p.replaceChildren(t("installer.confirmBody", { disk: disk.model }), " ", h("span.countdown", `${n} s`));
        if (n-- <= 0) { finish(true); return; }
        play("move");
        timer = setTimeout(tick, 1000);
      };
      tick();
    },
  });
  clearTimeout(timer);
  if (go !== true) return;
  try {
    renderRunning(await api.post("installer/start", { disk: disk.path }));
  } catch (err) {
    renderFailed(err.message);
  }
}

function renderRunning(s) {
  phase = "running";
  const stepIndex = Math.max(0, STEPS.indexOf(s.step));
  shell(h("div.inst-run",
    h("div.inst-ring", { html: ring(s.progress || 0) }, h("b", `${s.progress || 0} %`)),
    h("h1", t("installer.running")),
    h("ol.inst-steps", STEPS.map((step, i) =>
      h(`li${i < stepIndex ? ".done" : i === stepIndex ? ".now" : ""}`,
        h("span.dot", i < stepIndex ? svg("check") : null), t(`installer.step.${step}`)))),
    h("p.muted", t("installer.keepOn"))));
}

function renderDone() {
  phase = "done";
  play("launch");
  shell(h("div.inst-run",
    h("div.inst-check", svg("check")),
    h("h1", t("installer.doneTitle")),
    h("p.muted", t("installer.doneBody")),
    h("button.button.focusable.primary", { activate: () => api.post("power/reboot") }, svg("restart"), t("installer.reboot"))));
  focus.focusFirst(root);
}

function renderFailed(error) {
  phase = "failed";
  play("error");
  shell(h("div.inst-run",
    h("div.inst-check.fail", svg("close")),
    h("h1", t("installer.failed")),
    h("p.muted", t("installer.failedBody", { error: error || "?" })),
    h("div.inst-actions",
      h("button.button.focusable.primary", { activate: renderPick }, t("common.retry")),
      h("button.button.focusable", { activate: () => back() }, t("common.back")))));
  focus.focusFirst(root);
}

export const installerView = {
  id: "installer",
  el: null,
  enter() {
    root = this.el;
    if (!card) {
      card = h("div.inst-card.glass");
      root.classList.add("installer-view");
      root.append(card);
      liquid(card, { refract: 1 });
    }
    off = on("installer", (s) => {
      if (s.running) renderRunning(s);
      else if (s.done) renderDone();
      else if (s.error) renderFailed(s.error);
    });
    renderPick();
  },
  leave() {
    if (off) off();
    off = null;
  },
  onAction() {
    return phase === "running"; // nothing may interrupt the installation
  },
  onBack() {
    if (phase === "running") return;
    back();
  },
};
