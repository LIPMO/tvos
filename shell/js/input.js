// Controller (Gamepad API, standard mapping) and keyboard → UI actions.
//
// Actions: up down left right accept back x y lb rb lt rt menu view guide
// Directions auto-repeat with acceleration. The left stick also produces a
// continuous "tilt" (for the tvOS-like parallax on focused tiles) before it
// crosses the navigation threshold.

const BUTTONS = ["accept", "back", "x", "y", "lb", "rb", "lt", "rt", "view", "menu", "ls", "rs",
  "up", "down", "left", "right", "guide"];
const REPEATABLE = new Set(["up", "down", "left", "right", "lb", "rb"]);
const FIRST_REPEAT = 380;
const REPEAT_START = 135;
const REPEAT_MIN = 55;
const STICK_ON = 0.55;
const STICK_OFF = 0.32;

const handlers = { action: null, release: null, tilt: null, raw: null, activity: null };
const held = new Map(); // action -> {since, next, interval}
let stickDirs = new Set();
let lastTilt = { x: 0, y: 0 };
let handleGuide = false;
let suspended = false;

export function onAction(fn) { handlers.action = fn; }
export function onRelease(fn) { handlers.release = fn; }
export function onTilt(fn) { handlers.tilt = fn; }
export function onRaw(fn) { handlers.raw = fn; }
export function onActivity(fn) { handlers.activity = fn; }
/** In development there is no server-side controller reader: let the shell see Guide. */
export function setHandleGuide(v) { handleGuide = v; }
/** Stop emitting actions (e.g. while the controller tester owns the pad). */
export function setSuspended(v) { suspended = v; }

function fire(action, repeat = false) {
  handlers.activity && handlers.activity();
  if (suspended && action !== "raw") return;
  handlers.action && handlers.action(action, { repeat });
}

function press(action, now) {
  if (held.has(action)) return;
  held.set(action, { since: now, next: now + FIRST_REPEAT, interval: REPEAT_START });
  fire(action);
}

function release(action, now) {
  const h = held.get(action);
  if (!h) return;
  held.delete(action);
  handlers.release && handlers.release(action, now - h.since);
}

function tickRepeat(now) {
  for (const [action, h] of held) {
    if (!REPEATABLE.has(action) || now < h.next) continue;
    fire(action, true);
    h.interval = Math.max(REPEAT_MIN, h.interval * 0.86);
    h.next = now + h.interval;
  }
}

// ------------------------------------------------------------- gamepads

export function pads() {
  return [...(navigator.getGamepads ? navigator.getGamepads() : [])].filter(Boolean);
}

export function rumble(strength = 0.35, duration = 40) {
  for (const gp of pads()) {
    const act = gp.vibrationActuator;
    if (act && act.playEffect) {
      act.playEffect("dual-rumble", { duration, weakMagnitude: strength, strongMagnitude: strength * 0.4 }).catch(() => {});
    }
  }
}

function poll(now) {
  const list = pads();
  const pressed = new Set();
  let ax = 0;
  let ay = 0;
  for (const gp of list) {
    gp.buttons.forEach((b, i) => {
      if ((b.pressed || b.value > 0.5) && BUTTONS[i]) pressed.add(BUTTONS[i]);
    });
    if (gp.axes.length >= 2) {
      if (Math.abs(gp.axes[0]) > Math.abs(ax)) ax = gp.axes[0];
      if (Math.abs(gp.axes[1]) > Math.abs(ay)) ay = gp.axes[1];
    }
  }
  if (handlers.raw && list.length) handlers.raw(list[0]);
  if (!handleGuide) pressed.delete("guide");

  // left stick as a d-pad, with hysteresis
  const dirs = new Set();
  for (const [dir, v] of [["left", -ax], ["right", ax], ["up", -ay], ["down", ay]]) {
    if (v > STICK_ON || (stickDirs.has(dir) && v > STICK_OFF)) dirs.add(dir);
  }
  // only keep the dominant axis to avoid diagonal double moves
  if (dirs.size > 1) {
    const horizontal = Math.abs(ax) >= Math.abs(ay);
    for (const d of [...dirs]) if ((d === "left" || d === "right") !== horizontal) dirs.delete(d);
  }
  for (const d of dirs) pressed.add(d);
  stickDirs = dirs;

  for (const action of BUTTONS) {
    if (pressed.has(action)) press(action, now);
    else if (!keyHeld.has(action)) release(action, now);
  }

  // analog tilt below the navigation threshold
  const tilt = dirs.size ? { x: 0, y: 0 } : { x: clampTilt(ax), y: clampTilt(ay) };
  if (Math.abs(tilt.x - lastTilt.x) > 0.01 || Math.abs(tilt.y - lastTilt.y) > 0.01) {
    lastTilt = tilt;
    handlers.tilt && handlers.tilt(tilt);
    if (tilt.x || tilt.y) handlers.activity && handlers.activity();
  }
}

function clampTilt(v) {
  const a = Math.abs(v);
  if (a < 0.08) return 0;
  return Math.sign(v) * Math.min(1, (a - 0.08) / (STICK_ON - 0.08));
}

function loop(now) {
  poll(now);
  tickRepeat(now);
  requestAnimationFrame(loop);
}

// ------------------------------------------------------------- keyboard

const KEYS = {
  ArrowUp: "up", ArrowDown: "down", ArrowLeft: "left", ArrowRight: "right",
  Enter: "accept", " ": "accept", Escape: "back", Backspace: "back", BrowserBack: "back", GoBack: "back",
  ContextMenu: "menu", m: "menu", Home: "guide", F1: "guide", BrowserHome: "guide",
  x: "x", y: "y", q: "lb", e: "rb", v: "view", PageUp: "lb", PageDown: "rb",
  MediaPlayPause: "accept",
};
const keyHeld = new Set();
let keyboardTarget = null;

/** While a text field (the OSK) is active it receives raw key presses. */
export function setKeyboardTarget(fn) { keyboardTarget = fn; }

function onKeyDown(e) {
  if (keyboardTarget && keyboardTarget(e)) { e.preventDefault(); return; }
  const action = KEYS[e.key] || KEYS[e.key.toLowerCase()];
  if (!action) return;
  e.preventDefault();
  if (e.repeat) {
    if (REPEATABLE.has(action)) fire(action, true);
    return;
  }
  keyHeld.add(action);
  if (action === "guide") {
    // keyboard Guide: Home = short press, hold for Control Center
    held.set(action, { since: performance.now(), next: Infinity, interval: 0 });
    fire(action);
    return;
  }
  fire(action);
}

function onKeyUp(e) {
  const action = KEYS[e.key] || KEYS[e.key.toLowerCase()];
  if (!action) return;
  keyHeld.delete(action);
  if (action === "guide") release(action, performance.now());
}

// ----------------------------------------------------------- phone remote
// Used when the server cannot create a virtual controller (development).

const REMOTE = {
  A: "accept", B: "back", X: "x", Y: "y", LB: "lb", RB: "rb", LT: "lt", RT: "rt", VIEW: "view",
  MENU: "menu", GUIDE: "guide", UP: "up", DOWN: "down", LEFT: "left", RIGHT: "right", LS: "ls", RS: "rs",
};

export function remoteButton(button, down) {
  const action = REMOTE[button];
  if (!action) return;
  const now = performance.now();
  if (!down) {
    keyHeld.delete(action);
    release(action, now);
    return;
  }
  keyHeld.add(action);
  if (action === "guide") {
    held.set(action, { since: now, next: Infinity, interval: 0 });
    fire(action);
  } else {
    press(action, now);
  }
}

let textTarget = null;
/** The open on-screen keyboard receives text typed on the phone. */
export function setTextTarget(fn) { textTarget = fn; }
export function remoteText(text, submit) {
  if (!textTarget) return false;
  textTarget(text, submit);
  return true;
}

export function start() {
  window.addEventListener("keydown", onKeyDown);
  window.addEventListener("keyup", onKeyUp);
  window.addEventListener("gamepadconnected", () => handlers.activity && handlers.activity());
  requestAnimationFrame(loop);
}
