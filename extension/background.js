// GlaceOS companion — service worker.
// Bridges the pages of this web app and the local GlaceOS server: pages
// cannot open ws://127.0.0.1 themselves (mixed content, origin checks), the
// extension origin can.

const SERVER = "127.0.0.1:8787";
const ports = new Set();
let ws = null;
let retry = 0;
let language = "fr";
const outbox = [];

function broadcast(message) {
  for (const port of ports) {
    try { port.postMessage(message); } catch { ports.delete(port); }
  }
}

async function loadLanguage() {
  try {
    const res = await fetch(`http://${SERVER}/api/settings`);
    const settings = await res.json();
    language = settings.language || "fr";
    broadcast({ type: "language", data: language });
  } catch {
    /* server not up yet: keep the default */
  }
}

function connect() {
  if (ws && ws.readyState <= WebSocket.OPEN) return;
  ws = new WebSocket(`ws://${SERVER}/ws?client=extension`);
  ws.onopen = () => {
    retry = 0;
    loadLanguage();
    while (outbox.length && ws.readyState === WebSocket.OPEN) ws.send(outbox.shift());
  };
  ws.onmessage = (event) => {
    let message;
    try { message = JSON.parse(event.data); } catch { return; }
    if (message.type === "settings" && message.data && message.data.language) {
      language = message.data.language;
      broadcast({ type: "language", data: language });
    }
    broadcast(message);
  };
  ws.onclose = () => {
    ws = null;
    if (!ports.size) return;
    retry = Math.min(retry + 1, 6);
    setTimeout(connect, 500 * 2 ** retry);
  };
  ws.onerror = () => { try { ws.close(); } catch { /* ignore */ } };
}

function send(message) {
  const text = JSON.stringify(message);
  if (ws && ws.readyState === WebSocket.OPEN) ws.send(text);
  else {
    outbox.push(text);
    if (outbox.length > 20) outbox.shift();
    connect();
  }
}

chrome.runtime.onConnect.addListener((port) => {
  if (port.name !== "glace") return;
  ports.add(port);
  port.postMessage({ type: "language", data: language });
  connect();
  port.onMessage.addListener((message) => {
    // "keepalive" only exists to keep this worker awake while pages are open.
    if (message && message.type && message.type !== "keepalive") send(message);
  });
  port.onDisconnect.addListener(() => {
    ports.delete(port);
    if (!ports.size) send({ type: "osk", open: false });
  });
});
