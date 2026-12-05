// App switcher: big cards for each open app. A resumes, Y closes.

import { api, on } from "../api.js";
import { h, hints, svg } from "../dom.js";
import * as focus from "../focus.js";
import { t } from "../i18n.js";
import { play } from "../sound.js";
import { appName, app as findApp, state } from "../state.js";
import { tile } from "../tiles.js";
import { openLayer } from "../ui.js";

let layer = null;

function card(app) {
  const el = h("div.sw-card.focusable", { data: { key: app.id, app: app.id } },
    tile(app, { focusable: false, badges: false }), h("div.label", appName(app)));
  el.activate = () => {
    play("select");
    layer.close(true);
    api.post(`apps/${app.id}/launch`);
  };
  return el;
}

function render(box) {
  const apps = state.running.map((r) => findApp(r.id)).filter(Boolean);
  const track = h("div.switcher-track", { data: { scroll: "x" } });
  if (!apps.length) {
    track.append(h("div.sw-empty", h("div", svg("grid"), h("p", t("switcher.empty")))));
  }
  for (const a of apps) track.append(card(a));
  box.replaceChildren(
    h("h2", t("switcher.title")),
    track,
    hints([["a", t("switcher.resume")], ["y", t("switcher.close")], ["b", t("common.back")]]));
}

export function openSwitcher() {
  if (layer && !layer.closed) return;
  const box = h("div.switcher");
  render(box);
  layer = openLayer(box, {
    scrim: false,
    onClose: () => { layer = null; off(); },
    onAction(action) {
      if (action !== "y") return false;
      const el = focus.focused();
      if (!el || !el.dataset.app) return true;
      const id = el.dataset.app;
      el.classList.add("leaving");
      play("back");
      api.post(`apps/${id}/close`);
      setTimeout(() => {
        const next = el.nextElementSibling || el.previousElementSibling;
        el.remove();
        if (next && next.classList.contains("sw-card")) focus.focus(next);
        else if (layer) layer.close(true);
      }, 380);
      return true;
    },
  });
  const off = on("running", () => {
    if (!layer) return;
    const key = focus.focused() && focus.focused().dataset.key;
    const ids = new Set(state.running.map((r) => r.id));
    // only re-render when an app appeared (closing is animated above)
    if ([...box.querySelectorAll(".sw-card")].length < ids.size) {
      render(box);
      focus.refocus(key, layer.el) || focus.focusFirst(layer.el);
    }
  });
  play("open");
}
