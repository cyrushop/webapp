import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { WebSocketServer } from 'ws';
import { Engine } from './engine.js';
import { AdbBridge } from './adb.js';
import { DeviceLink } from './device.js';
import { IosBridge } from './ios.js';
import { dataDir, findAdb, installAdb, loadHome, resolveIosPython, saveConfig, setupIos } from './setup.js';
import { RouteStore } from './routes-store.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const WEB_ROOT = path.resolve(__dirname, '../../web');
// Leaflet is served from node_modules so the UI works without any CDN.
const LEAFLET_ROOT = path.resolve(__dirname, '../node_modules/leaflet/dist');

const PORT = Number(process.env.PORT || 8787);
const HOST = process.env.HOST || '127.0.0.1';
const TICK_MS = Math.max(200, Number(process.env.TICK_MS || 1000));
const DRY_RUN = /^(1|true|yes)$/i.test(process.env.DRY_RUN || '');
// auto: use the phone's WebSocket link when connected, else fall back to `am broadcast`.
const TRANSPORT = ['auto', 'ws', 'adb'].includes(process.env.TRANSPORT) ? process.env.TRANSPORT : 'auto';
// Allow phones on the LAN (Wi-Fi, no USB) to open /device. Off by default.
const DEVICE_ALLOW_LAN = /^(1|true|yes)$/i.test(process.env.DEVICE_ALLOW_LAN || '');

// The phone starts at the saved "home" location every time the bridge launches.
let home = loadHome();
const engine = new Engine({ tickMs: TICK_MS, start: { lat: home.lat, lng: home.lng } });
const adb = new AdbBridge({
  adbPath: findAdb(),
  serial: process.env.ADB_SERIAL || '',
  pkg: process.env.MOCK_PKG || 'com.pikminbridge.mock',
  dryRun: DRY_RUN,
  reversePort: TRANSPORT === 'adb' ? 0 : PORT,
});
const device = new DeviceLink();
const routes = new RouteStore(dataDir());
// adb may be installed or moved while the bridge runs (and re-opening the app doesn't restart
// it), so look for it again whenever the current path isn't usable.
function refreshAdbPath() {
  if (process.env.ADB_PATH || DRY_RUN) return;
  const usable = path.isAbsolute(adb.adbPath) && fs.existsSync(adb.adbPath) && !adb.status.adbMissing;
  if (usable) return;
  const found = findAdb();
  if (found !== adb.adbPath) {
    console.log(`adb: using ${found}`);
    adb.adbPath = found;
    adb.lastError = '';
  }
}
// iPhone (iOS 17.4+) via ios/ios_bridge.py. IOS=1 starts it at launch; the UI can toggle it too.
const VENV_PY = path.resolve(__dirname, '../../ios/.venv/bin/python');
const ios = new IosBridge({
  python: resolveIosPython(VENV_PY),
  udid: process.env.IOS_UDID || '',
});

// ---------------- static file server ----------------
const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.ico': 'image/x-icon',
};

const server = http.createServer((req, res) => {
  const url = new URL(req.url, 'http://localhost');
  let rel = decodeURIComponent(url.pathname);
  if (rel === '/') rel = '/index.html';
  let root = WEB_ROOT;
  if (rel === '/lib/planting.js') {
    root = __dirname;
    rel = '/planting.js';
  } else if (rel.startsWith('/vendor/leaflet/')) {
    root = LEAFLET_ROOT;
    rel = rel.slice('/vendor/leaflet'.length);
  }
  const file = path.resolve(root, '.' + rel);
  if (!file.startsWith(root + path.sep)) {
    res.writeHead(403).end('forbidden');
    return;
  }
  fs.readFile(file, (err, data) => {
    if (err) {
      res.writeHead(404, { 'content-type': 'text/plain' }).end('not found');
      return;
    }
    res.writeHead(200, {
      'content-type': MIME[path.extname(file)] || 'application/octet-stream',
      'cache-control': 'no-cache',
    });
    res.end(data);
  });
});

// ---------------- websocket ----------------
// The bridge can drive adb, so refuse WebSocket connections from other websites
// (browsers let any page open a WS to localhost). Only same-host origins are accepted.
function originAllowed(origin, hostHeader) {
  if (!origin) return true; // non-browser clients (curl, scripts) on this machine
  try {
    const o = new URL(origin);
    if (['localhost', '127.0.0.1', '[::1]'].includes(o.hostname)) return true;
    return o.host === hostHeader;
  } catch {
    return false;
  }
}

// Two WebSocket endpoints on one HTTP server: /ws for the browser UI, /device for the phone.
const wss = new WebSocketServer({ noServer: true });
const deviceWss = new WebSocketServer({ noServer: true, maxPayload: 16 * 1024 });

function isLoopback(addr = '') {
  return addr === '127.0.0.1' || addr === '::1' || addr === '::ffff:127.0.0.1';
}

server.on('upgrade', (req, socket, head) => {
  const { pathname } = new URL(req.url, 'http://localhost');
  const reject = (code, msg) => {
    socket.write(`HTTP/1.1 ${code} ${msg}\r\nConnection: close\r\n\r\n`);
    socket.destroy();
  };
  if (pathname === '/ws') {
    if (!originAllowed(req.headers.origin, req.headers.host)) return reject(401, 'Unauthorized');
    wss.handleUpgrade(req, socket, head, (ws) => wss.emit('connection', ws, req));
  } else if (pathname === '/device') {
    // Browsers always send Origin; the Android app does not. Refusing Origin-bearing requests
    // stops web pages from impersonating the phone.
    if (req.headers.origin) return reject(401, 'Unauthorized');
    if (!DEVICE_ALLOW_LAN && !isLoopback(req.socket.remoteAddress)) return reject(403, 'Forbidden');
    deviceWss.handleUpgrade(req, socket, head, (ws) => device.attach(ws));
  } else {
    reject(404, 'Not Found');
  }
});

function send(ws, type, data) {
  if (ws.readyState === ws.OPEN) ws.send(JSON.stringify({ type, data }));
}
function broadcast(type, data) {
  for (const ws of wss.clients) send(ws, type, data);
}

// Coalesce state updates to at most ~10/s.
let stateQueued = false;
engine.on('state', () => {
  if (stateQueued) return;
  stateQueued = true;
  setTimeout(() => {
    stateQueued = false;
    broadcast('state', fullState());
  }, 100);
});
engine.on('route', (points) => broadcast('route', points));
/** Every target that gets fixes right now: Android direct link (else adb fallback) and/or iPhone. */
function activeTransports() {
  const t = [];
  if (TRANSPORT !== 'adb' && device.connected) t.push('ws');
  else if (TRANSPORT !== 'ws' && adb.status.connected) t.push('adb');
  if (ios.ready) t.push('ios');
  return t;
}
function activeTransport() {
  return activeTransports().join('+') || 'none';
}
function fullState() {
  return {
    ...engine.snapshot(),
    adb: adb.status,
    device: device.status,
    ios: ios.status,
    home,
    transport: activeTransport(),
    transportMode: TRANSPORT,
  };
}
engine.on('location', (fix) => {
  const t = activeTransports();
  if (t.includes('ws')) device.sendFix(fix);
  else if (t.includes('adb')) adb.sendLocation(fix);
  if (t.includes('ios')) ios.sendFix(fix);
});
engine.on('stopMocking', () => {
  device.sendStop();
  adb.sendStop();
  ios.sendStop();
});
ios.on('status', (st) => broadcast('ios', { ...st, transport: activeTransport() }));
adb.on('status', (st) => broadcast('adb', st));
device.on('status', (st) => {
  broadcast('device', { ...st, transport: activeTransport() });
});

const handlers = {
  teleport: (d) => engine.teleport({ lat: Number(d.lat), lng: Number(d.lng) }, { force: !!d.force }),
  setRoute: (d) => engine.setRoute(d.points),
  clearRoute: () => (engine.clearRoute(), { ok: true }),
  startRoute: (d) => engine.startRoute({ teleportToStart: !!d.teleportToStart, force: !!d.force }),
  pauseRoute: () => (engine.pauseRoute(), { ok: true }),
  stopRoute: () => (engine.stopRoute(), { ok: true }),
  joystick: (d) => (engine.setJoystick(d.x, d.y), { ok: true }),
  settings: (d) => (engine.updateSettings(d), { ok: true }),
  markAction: () => (engine.markAction(), { ok: true }),
  resetPlanting: () => (engine.resetPlanting(), { ok: true }),
  clearAction: () => (engine.clearAction(), { ok: true }),
  cooldown: (d) => ({ ok: true, cooldown: engine.cooldownFor({ lat: Number(d.lat), lng: Number(d.lng) }) }),
  stopMocking: () => (engine.stopMocking(), { ok: true }),
  devices: () => (refreshAdbPath(), adb.devices()),
  selectDevice: (d) => (refreshAdbPath(), adb.selectDevice(String(d.serial || ''))),
  connect: () => (refreshAdbPath(), adb.connect()),
  setupPhone: () => adb.setupPhone(),
  reverse: () => adb.reverse(),
  iosStart: () => (ios.start(), { ok: true }),
  iosSetup: async () => {
    const r = await setupIos((line) => broadcast('iosSetupLog', line));
    if (r.ok) {
      ios.python = r.python;
      if (ios.enabled) {
        ios.stop();
        ios.start();
      }
    }
    return r;
  },
  installAdb: async () => {
    const r = await installAdb((line) => broadcast('setupLog', line));
    if (r.ok) {
      adb.adbPath = r.adbPath;
      adb.disconnect();
      const c = await adb.connect();
      broadcast('setupLog', c.ok ? `已連接手機 ${c.serial || ''}` : `adb：${c.error}`);
    }
    return r;
  },
  setHome: (d) => {
    const lat = Number(d.lat);
    const lng = Number(d.lng);
    if (!(Math.abs(lat) <= 90 && Math.abs(lng) <= 180)) return { ok: false, error: 'invalid coordinates' };
    home = { name: String(d.name || 'Home').slice(0, 80), lat, lng };
    saveConfig({ home });
    broadcast('state', fullState());
    return { ok: true, home };
  },
  goHome: (d) => engine.teleport({ lat: home.lat, lng: home.lng }, { force: !!d.force }),
  routesList: () => ({ ok: true, routes: routes.list() }),
  routeGet: (d) => {
    const r = routes.get(String(d.id || ''));
    return r ? { ok: true, route: r } : { ok: false, error: '找不到路線' };
  },
  routeSave: (d) => {
    const r = routes.save(d);
    if (r.ok) broadcast('routesChanged', {});
    return r;
  },
  routeRename: (d) => {
    const r = routes.rename(String(d.id || ''), d.name);
    if (r.ok) broadcast('routesChanged', {});
    return r;
  },
  routeDelete: (d) => {
    const r = routes.remove(String(d.id || ''));
    if (r.ok) broadcast('routesChanged', {});
    return r;
  },
  routesExport: () => ({ ok: true, routes: routes.exportAll() }),
  routesImport: (d) => {
    const r = routes.importMany(d.routes);
    if (r.ok) broadcast('routesChanged', {});
    return r;
  },
  shutdown: () => {
    setTimeout(shutdown, 300);
    return { ok: true };
  },
  iosStop: () => (ios.stop(), { ok: true }),
};

wss.on('connection', (ws) => {
  send(ws, 'hello', { version: 1, dryRun: DRY_RUN, tickMs: TICK_MS });
  send(ws, 'state', fullState());
  send(ws, 'route', engine.routePoints);

  ws.on('message', async (raw) => {
    let msg;
    try {
      msg = JSON.parse(String(raw));
    } catch {
      return;
    }
    const fn = handlers[msg.type];
    let result;
    try {
      result = fn ? await fn(msg.data || {}) : { ok: false, error: `unknown command ${msg.type}` };
    } catch (e) {
      result = { ok: false, error: e.message };
    }
    // joystick is high-frequency; skip replies for it
    if (msg.id != null && msg.type !== 'joystick') send(ws, 'reply', { id: msg.id, ...result });
  });
});

server.listen(PORT, HOST, async () => {
  const shown = HOST === '0.0.0.0' ? 'localhost' : HOST;
  console.log(
    `GPS simulator bridge on http://${shown}:${PORT}  (tick ${TICK_MS} ms, transport ${TRANSPORT}${DRY_RUN ? ', DRY RUN' : ''})`,
  );
  if (HOST !== '127.0.0.1' && HOST !== 'localhost') {
    console.warn('WARNING: listening beyond localhost — anyone on this network can control the phone location.');
  }
  engine.start();
  if (/^(1|true|yes)$/i.test(process.env.IOS || '')) ios.start();
  // Re-attach automatically after the cable is re-plugged (this also restores `adb reverse`).
  setInterval(() => {
    if (!DRY_RUN && !adb.shell && TRANSPORT !== 'ws') {
      refreshAdbPath();
      adb.connect().catch(() => {});
    }
    else if (!DRY_RUN && adb.shell && !device.connected && TRANSPORT !== 'adb' && !adb.reverseOk) adb.reverse();
  }, 5000);
  const r = await adb.connect();
  console.log(r.ok ? `adb: connected ${adb.serial || ''}${r.reverse ? ` (reverse tcp:${PORT} ok)` : ''}` : `adb: ${r.error} (UI 可重試)`);
});

function shutdown() {
  engine.stop();
  ios.stop();
  device.close();
  adb.disconnect();
  process.exit(0);
}
process.on('SIGINT', shutdown);
process.on('SIGTERM', shutdown);
