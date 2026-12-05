// Talking to glace-server: JSON API + a WebSocket for live events.

const HEADERS = { "Content-Type": "application/json", "X-Glace": "1" };
const listeners = new Map();

async function request(method, path, body) {
  const res = await fetch(`/api/${path}`, {
    method,
    headers: method === "GET" ? {} : HEADERS,
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  let data = null;
  try { data = await res.json(); } catch { /* empty body */ }
  if (!res.ok) {
    const err = new Error((data && data.error) || res.statusText);
    err.status = res.status;
    throw err;
  }
  return data;
}

export const api = {
  get: (path) => request("GET", path),
  post: (path, body = {}) => request("POST", path, body),
  patch: (path, body) => request("PATCH", path, body),
  del: (path) => request("DELETE", path),
};

export function on(type, fn) {
  if (!listeners.has(type)) listeners.set(type, new Set());
  listeners.get(type).add(fn);
  return () => listeners.get(type).delete(fn);
}

export function emit(type, data) {
  for (const fn of listeners.get(type) || []) {
    try { fn(data); } catch (err) { console.error(`handler for ${type} failed`, err); }
  }
}

let socket = null;
let retry = 500;

export function connect() {
  const url = `${location.protocol === "https:" ? "wss" : "ws"}://${location.host}/ws?client=shell`;
  socket = new WebSocket(url);
  socket.onopen = () => { retry = 500; emit("connection", true); };
  socket.onmessage = (msg) => {
    let event;
    try { event = JSON.parse(msg.data); } catch { return; }
    emit(event.type, event.data);
  };
  socket.onclose = () => {
    emit("connection", false);
    setTimeout(connect, retry);
    retry = Math.min(retry * 2, 5000);
  };
}

export function send(data) {
  if (socket && socket.readyState === WebSocket.OPEN) socket.send(JSON.stringify(data));
}
