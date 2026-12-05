// The tvOS-like launch animation shown while an app starts.

import { h, hints, svg } from "../dom.js";
import { t } from "../i18n.js";
import { appName } from "../state.js";

export function showLaunch(app) {
  const card = h("div.tile", { vars: { "--c1": app.colors[0], "--c2": app.colors[1] } },
    h("div.tile-art"), svg(app.icon, "glyph"), h("div.tile-name", appName(app)), h("div.shine"));
  const el = h("div.launch", { vars: { "--c1": app.colors[0] } },
    h("div.l-card", card,
      h("div.l-status", h("div.spinner"), t("launch.opening", { name: appName(app) })),
      hints([["b", t("launch.cancel")]])));
  document.body.append(el);
  let closed = false;
  const close = (cls) => {
    if (closed) return;
    closed = true;
    el.classList.add(cls || "done");
    setTimeout(() => el.remove(), 520);
  };
  return { app, el, done: () => setTimeout(() => close("done"), 600), close: () => close("done") };
}
