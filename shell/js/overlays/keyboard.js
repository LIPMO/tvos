// On-screen keyboard driven by the controller.
//   A type · B delete · X space · Y shift · LB/RB move the cursor · ☰ done

import { h, hints, svg } from "../dom.js";
import * as focus from "../focus.js";
import { language, t } from "../i18n.js";
import { setKeyboardTarget, setTextTarget } from "../input.js";
import { liquid } from "../liquid.js";
import { play } from "../sound.js";
import { openLayer } from "../ui.js";

const LAYOUTS = {
  fr: [["a", "z", "e", "r", "t", "y", "u", "i", "o", "p"], ["q", "s", "d", "f", "g", "h", "j", "k", "l", "m"], ["w", "x", "c", "v", "b", "n", "é", "è", "-", "_"]],
  en: [["q", "w", "e", "r", "t", "y", "u", "i", "o", "p"], ["a", "s", "d", "f", "g", "h", "j", "k", "l", "'"], ["z", "x", "c", "v", "b", "n", "m", ",", "-", "_"]],
  sym: [["1", "2", "3", "4", "5", "6", "7", "8", "9", "0"], ["@", ".", "/", ":", "#", "&", "?", "!", "%", "+"], ["$", "*", "=", "(", ")", "[", "]", "~", ";", "\""]],
};

/**
 * keyboard({title, value, placeholder, password}) resolves with the text, or
 * null when dismissed with B on an empty field... or Back.
 */
export function keyboard({ title, value = "", placeholder = "", password = false, maxLength = 128 }) {
  return new Promise((resolve) => {
    let text = value;
    let cursor = text.length;
    let shift = false;
    let symbols = false;
    let reveal = false;
    let done = false;

    const field = h("div.osk-field");
    const keysEl = h("div.keys");
    const box = h("div.osk.glass", h("div.osk-title", title || t("osk.title")), field, keysEl,
      hints([["a", t("osk.hintType")], ["b", t("osk.hintDelete")], ["x", t("osk.hintSpace")], ["y", t("osk.hintShift")],
        ["lb", t("osk.hintCursor")], ["menu", t("osk.hintDone")]]));
    box.querySelector(".hints").classList.add("osk-hints");

    const paintField = () => {
      const shown = password && !reveal ? "•".repeat(text.length) : text;
      field.replaceChildren(
        text ? document.createTextNode(shown.slice(0, cursor)) : h("span.ph", placeholder),
        h("span.caret"),
        text ? document.createTextNode(shown.slice(cursor)) : "");
    };

    const insert = (s) => {
      if (text.length + s.length > maxLength) return;
      text = text.slice(0, cursor) + s + text.slice(cursor);
      cursor += s.length;
      if (shift && !symbols) { shift = false; paintKeys(); }
      play("type");
      paintField();
    };
    const del = () => {
      if (!cursor) return;
      text = text.slice(0, cursor - 1) + text.slice(cursor);
      cursor--;
      play("type");
      paintField();
    };
    const moveCursor = (d) => { cursor = Math.max(0, Math.min(text.length, cursor + d)); paintField(); };
    const finish = (result) => {
      if (done) return;
      done = true;
      setKeyboardTarget(null);
      setTextTarget(null);
      layer.close(result === null);
      resolve(result);
    };

    const key = (label, action, cls = "", k = label) =>
      h(`div.key.focusable${cls}`, { data: { key: `k:${k}` }, activate: action }, label);

    function paintKeys() {
      const prevKey = focus.focused() && focus.focused().dataset.key;
      const rowsSrc = symbols ? LAYOUTS.sym : (LAYOUTS[language()] || LAYOUTS.fr);
      const rows = rowsSrc.map((r) => h("div.krow", r.map((c) => {
        const ch = shift && !symbols ? c.toUpperCase() : c;
        return key(ch, () => insert(ch), "", c);
      })));
      const shiftKey = h(`div.key.focusable.wide${shift ? ".on" : ""}`, { data: { key: "k:shift" },
        activate: () => { shift = !shift; play("toggle"); paintKeys(); } }, svg(shift ? "shift-on" : "shift"));
      rows.push(h("div.krow",
        key(symbols ? t("osk.letters") : t("osk.symbols"), () => { symbols = !symbols; play("toggle"); paintKeys(); }, ".wide", "sym"),
        shiftKey,
        key(".com", () => insert(".com"), ".wide", "com"),
        key(t("osk.space"), () => insert(" "), ".space", "space"),
        key("@", () => insert("@"), "", "at"),
        password ? h("div.key.focusable.wide", { data: { key: "k:eye" }, activate: () => { reveal = !reveal; play("toggle"); paintField(); } }, svg("eye")) : null,
        h("div.key.focusable.wide", { data: { key: "k:del" }, activate: del }, svg("backspace")),
        key(t("osk.done"), () => finish(text), ".done", "done")));
      keysEl.replaceChildren(...rows);
      if (layer && !focus.refocus(prevKey, layer.el)) focus.focusFirst(layer.el);
    }

    const layer = openLayer(box, {
      className: "osk-layer",
      onBack: () => { if (text) del(); else finish(null); },
      onAction(action) {
        switch (action) {
          case "x": insert(" "); return true;
          case "y": shift = !shift; play("toggle"); paintKeys(); return true;
          case "lb": moveCursor(-1); return true;
          case "rb": moveCursor(1); return true;
          case "menu": finish(text); return true;
          case "view": symbols = !symbols; paintKeys(); return true;
          default: return false;
        }
      },
    });
    paintKeys();
    paintField();
    liquid(box);
    play("open");

    // text typed on the phone remote
    setTextTarget((s, submit) => {
      if (s) insert(s);
      if (submit) finish(text);
    });

    // a physical keyboard types directly
    setKeyboardTarget((e) => {
      if (e.ctrlKey || e.altKey || e.metaKey) return false;
      if (e.key.length === 1 && e.key !== " ") { insert(e.key); return true; }
      if (e.key === " " && !focus.focused()?.classList.contains("key")) { insert(" "); return true; }
      if (e.key === "Backspace") { del(); return true; }
      if (e.key === "Enter" && !focus.focused()?.classList.contains("key")) { finish(text); return true; }
      if (e.key === "Delete") { if (cursor < text.length) { text = text.slice(0, cursor) + text.slice(cursor + 1); paintField(); } return true; }
      return false;
    });
  });
}
