// Phone remote pairing card: QR code, address and PIN.
// Pairing is only open while a card is on screen.

import { api, on } from "../api.js";
import { h, hints, svg } from "../dom.js";
import { t } from "../i18n.js";
import { liquid } from "../liquid.js";
import { play } from "../sound.js";
import { openLayer } from "../ui.js";

function formatPin(pin) {
  return pin ? `${pin.slice(0, 3)} ${pin.slice(3)}` : "— — —";
}

/** Returns {el, start, stop}. */
export function remoteCard() {
  const qr = h("div.qr", h("div.spinner"));
  const url = h("b.r-url", "…");
  const pin = h("div.pin", formatPin(null));
  const status = h("p.r-status");
  const el = h("div.remote-card.glass",
    qr,
    h("div.r-text",
      h("ol.steps",
        h("li", t("remote.step1")),
        h("li", t("remote.step2"), h("br"), url),
        h("li", t("remote.step3"))),
      pin, status));
  let offs = [];
  let open = false;

  const paint = (data) => {
    if (!data || !data.running) {
      qr.replaceChildren(svg("wifi-off"));
      url.textContent = "—";
      pin.textContent = formatPin(null);
      status.textContent = data && data.error ? t("remote.unavailable", { error: data.error }) : t("remote.disabled");
      return;
    }
    qr.innerHTML = data.qr || "";
    if (!data.qr) qr.replaceChildren(svg("phone"));
    url.textContent = (data.url || "").replace(/^http:\/\//, "") || data.hostname;
    pin.textContent = formatPin(data.pin);
    status.textContent = data.connected ? t("remote.connected", { n: data.connected }) : "";
  };

  return {
    el,
    async start() {
      open = true;
      try {
        paint(await api.post("remote/pairing"));
      } catch {
        paint(null);
      }
      offs.push(on("remote", (ev) => {
        if (ev.pin) pin.textContent = formatPin(ev.pin);
        if (ev.event === "connected") status.textContent = t("remote.connected", { n: ev.count || 1 });
      }));
    },
    stop() {
      offs.forEach((off) => off());
      offs = [];
      if (open) api.del("remote/pairing").catch(() => {});
      open = false;
    },
  };
}

export function openRemoteDialog() {
  const card = remoteCard();
  const box = h("div.dialog.glass.remote-dialog",
    h("h2", t("remote.title")),
    h("p", t("remote.desc")),
    card.el,
    h("div.d-actions", h("button.button.focusable.primary", { activate: () => layer.close() }, t("common.done"))),
    hints([["b", t("common.back")]]));
  const layer = openLayer(h("div.dialog-wrap", box), { onBack: () => layer.close(), onClose: () => card.stop() });
  liquid(box);
  play("open");
  card.start();
}
