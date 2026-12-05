// Screen saver: the live wallpaper at full strength, a floating glass orb and a clock.

import { api } from "../api.js";
import { h, svg } from "../dom.js";
import { locale } from "../i18n.js";
import { state } from "../state.js";

let el = null;
let timer = 0;
let idleTimer = 0;
let lastActivity = Date.now();
let wallpaper = null;
let blocked = () => false;
let eco = false;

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
  const bat = (state.batteries || []).find((b) => b.system && b.capacity != null);
  const extra = el.querySelector(".s-extra");
  extra.replaceChildren(...(bat ? [svg(bat.status === "Charging" ? "bolt" : "battery"), `${bat.capacity} %`] : []));
  // Burn-in protection: the clock drifts slowly around the screen.
  if (eco) {
    el.style.setProperty("--dx", `${Math.round(Math.random() * 30 - 15)}vw`);
    el.style.setProperty("--dy", `${Math.round(Math.random() * 30 - 15)}vh`);
  }
}

export function startSaver() {
  if (el) return;
  // Ambient mode: a dim clock on black, the animated wallpaper paused, the
  // screen dimmed and the power-saver profile on (laptops). Otherwise the
  // live wallpaper at full strength with a floating glass orb.
  eco = state.settings.ambient_eco !== false;
  el = h(`div.saver${eco ? ".ambient" : ""}`, eco ? null : h("div.s-orb"),
    h("div.s-clock", h("div.s-time"), h("div.s-date"), h("div.s-extra")));
  document.body.append(el);
  document.body.classList.add("saving");
  if (eco) {
    wallpaper && wallpaper.setPaused(true);
    api.post("energy", { eco: true }).catch(() => {});
  } else {
    wallpaper && wallpaper.setEnergy(1.8);
  }
  tick();
  timer = setInterval(tick, eco ? 60000 : 10000);
}

/** Returns true if the saver was showing (the input that woke it is consumed). */
export function noteActivity() {
  lastActivity = Date.now();
  if (!el) return false;
  clearInterval(timer);
  document.body.classList.remove("saving");
  wallpaper && wallpaper.setEnergy(1);
  if (eco) {
    wallpaper && wallpaper.setPaused(false);
    api.post("energy", { eco: false }).catch(() => {});
  }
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
