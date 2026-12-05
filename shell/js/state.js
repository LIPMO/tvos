// Shared client state, kept in sync with the server through WebSocket events.

import { api, emit, on } from "./api.js";
import { t, tr } from "./i18n.js";

export const state = {
  name: "GlaceOS",
  version: "",
  dev: false,
  settings: {},
  apps: [],
  running: [],
  current: "home",
  network: {},
  audio: {},
  batteries: [],
  mouseMode: false,
  storeJobs: {},
  storeAvailable: true,
};

export function apply(data) {
  if (!data) return;
  state.name = data.name;
  state.version = data.version;
  state.dev = data.dev;
  state.settings = data.settings;
  state.apps = data.apps;
  state.running = data.running;
  state.current = data.current;
  state.network = data.network || {};
  state.audio = data.audio || {};
  state.batteries = data.batteries || [];
  state.mouseMode = data.mouse_mode;
  state.storeAvailable = data.store_available;
  state.inputAvailable = data.input_available;
  state.live = !!data.live;
  state.profiles = data.profiles || { profiles: [], current: null };
  state.surface = data.surface || {};
  emit("state", state);
}

export async function refresh() {
  apply(await api.get("state"));
}

export async function refreshApps() {
  const data = await api.get("apps");
  state.apps = data.apps;
  state.running = data.running;
  emit("apps", state.apps);
}

export function app(id) {
  return state.apps.find((a) => a.id === id);
}

export function appName(a) {
  if (!a) return "";
  if (a.id === "settings") return t("settings.title");
  if (a.id === "store") return t("store.title");
  if (a.id === "browser") return a.name;
  return a.name;
}

export function appDesc(a) {
  return tr(a && a.description);
}

export function isRunning(id) {
  return state.running.some((r) => r.id === id);
}

export async function saveSettings(patch) {
  Object.assign(state.settings, patch);
  emit("settings", state.settings);
  try {
    await api.patch("settings", patch);
  } catch (err) {
    console.error("cannot save settings", err);
  }
}

// keep state in sync with server pushes
on("hello", apply);
on("settings", (s) => { state.settings = s; });
on("running", (r) => {
  state.running = r;
  for (const a of state.apps) {
    const run = r.find((x) => x.id === a.id);
    a.running = !!run;
    a.state = run ? run.state : null;
  }
  emit("apps", state.apps);
});
on("apps-changed", () => refreshApps().catch(() => {}));
on("focus", (d) => { state.current = d.current; });
on("network", (n) => { state.network = n; });
on("audio", (a) => { state.audio = a; });
on("volume", (a) => { state.audio = a; });
on("batteries", (b) => { state.batteries = b; });
on("mouse-mode", (m) => { state.mouseMode = m.enabled; });
on("store", (job) => {
  if (job.state === "running") state.storeJobs[job.id] = job;
  else delete state.storeJobs[job.id];
});
