// Screen saver: the live wallpaper at full strength, a floating glass orb and a clock.

import { h } from "../dom.js";
import { locale } from "../i18n.js";
import { state } from "../state.js";

let el = null;
let timer = 0;
let idleTimer = 0;
let lastActivity = Date.now();
let wallpaper = null;
let blocked = () => false;

export function initSaver(wp, isBlocked) {
  wallpaper = wp;
  blocked = isBlocked;
  idleTimer = setInterval(checkIdle, 5000);
}

function checkIdle() {
  const minutes = state.settings.screensaver_minutes;
  if (!minutes || el || blocked()) return;
  if (Date.now() - lastActivity > minutes * 60000) startSaver();
}

function tick() {
  if (!el) return;
  const now = new Date();
  el.querySelector(".s-time").textContent = now.toLocaleTimeString(locale(), { hour: "2-digit", minute: "2-digit", hour12: !state.settings.clock_24h });
  el.querySelector(".s-date").textContent = now.toLocaleDateString(locale(), { weekday: "long", day: "numeric", month: "long" });
}

export function startSaver() {
  if (el) return;
  el = h("div.saver", h("div.s-orb"), h("div.s-clock", h("div.s-time"), h("div.s-date")));
  document.body.append(el);
  document.body.classList.add("saving");
  wallpaper && wallpaper.setEnergy(1.8);
  tick();
  timer = setInterval(tick, 10000);
}

/** Returns true if the saver was showing (the input that woke it is consumed). */
export function noteActivity() {
  lastActivity = Date.now();
  if (!el) return false;
  clearInterval(timer);
  document.body.classList.remove("saving");
  wallpaper && wallpaper.setEnergy(1);
  const node = el;
  el = null;
  node.style.transition = "opacity 500ms";
  node.style.opacity = "0";
  setTimeout(() => node.remove(), 520);
  return true;
}

export function saverActive() {
  return !!el;
}
