import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { distance, isValidLatLng } from './geo.js';
import { LOOP_MODES } from './route.js';

// Saved routes live in <dataDir>/routes.json so they survive restarts and app updates and are
// shared by every browser tab on this computer.

const MAX_ROUTES = 500;
const MAX_POINTS = 50000;

function cleanPoints(list, max) {
  if (!Array.isArray(list)) return [];
  return list
    .slice(0, max)
    .map((p) => ({ lat: Number(p?.lat), lng: Number(p?.lng) }))
    .filter(isValidLatLng)
    .map((p) => ({ lat: +p.lat.toFixed(7), lng: +p.lng.toFixed(7) }));
}

function lengthOf(points) {
  let m = 0;
  for (let i = 1; i < points.length; i++) m += distance(points[i - 1], points[i]);
  return m;
}

export class RouteStore {
  constructor(dir) {
    this.file = path.join(dir, 'routes.json');
  }

  readAll() {
    try {
      const j = JSON.parse(fs.readFileSync(this.file, 'utf8'));
      return Array.isArray(j) ? j : [];
    } catch {
      return [];
    }
  }

  writeAll(list) {
    const tmp = `${this.file}.tmp`;
    fs.writeFileSync(tmp, JSON.stringify(list));
    fs.renameSync(tmp, this.file); // atomic replace: a crash never leaves half a file
  }

  /** Metadata only (no geometry) for the list view, newest first. */
  list() {
    return this.readAll()
      .map(({ geometry, waypoints, ...meta }) => ({ ...meta, waypointCount: waypoints?.length || 0 }))
      .sort((a, b) => (b.updatedAt || 0) - (a.updatedAt || 0));
  }

  get(id) {
    return this.readAll().find((r) => r.id === id) || null;
  }

  save({ id, name, waypoints, geometry, loopMode, routing }) {
    const wp = cleanPoints(waypoints, 2000);
    const geom = cleanPoints(geometry && geometry.length ? geometry : waypoints, MAX_POINTS);
    if (wp.length < 2 && geom.length < 2) return { ok: false, error: '路線至少需要 2 個點' };
    const nm = String(name || '').trim().slice(0, 80) || '未命名路線';
    const list = this.readAll();
    const now = Date.now();
    const existing = id ? list.find((r) => r.id === id) : null;
    const rec = {
      id: existing?.id || crypto.randomUUID(),
      name: nm,
      waypoints: wp.length >= 2 ? wp : geom.slice(0, 2000),
      geometry: geom,
      loopMode: LOOP_MODES.includes(loopMode) ? loopMode : 'circuit',
      routing: routing === 'straight' ? 'straight' : 'road',
      lengthM: Math.round(lengthOf(geom)),
      createdAt: existing?.createdAt || now,
      updatedAt: now,
    };
    if (existing) Object.assign(existing, rec);
    else {
      if (list.length >= MAX_ROUTES) return { ok: false, error: `最多儲存 ${MAX_ROUTES} 條路線` };
      list.push(rec);
    }
    this.writeAll(list);
    return { ok: true, route: { ...rec, geometry: undefined } };
  }

  rename(id, name) {
    const list = this.readAll();
    const r = list.find((x) => x.id === id);
    if (!r) return { ok: false, error: '找不到路線' };
    r.name = String(name || '').trim().slice(0, 80) || r.name;
    r.updatedAt = Date.now();
    this.writeAll(list);
    return { ok: true };
  }

  remove(id) {
    const list = this.readAll();
    const next = list.filter((r) => r.id !== id);
    if (next.length === list.length) return { ok: false, error: '找不到路線' };
    this.writeAll(next);
    return { ok: true };
  }

  /** Import routes from a backup; duplicates (same name + same geometry length) are skipped. */
  importMany(items) {
    if (!Array.isArray(items)) return { ok: false, error: '格式不符' };
    let added = 0;
    for (const it of items) {
      const existing = this.readAll();
      const dup = existing.some((r) => r.name === it?.name && r.geometry?.length === it?.geometry?.length);
      if (dup) continue;
      const r = this.save({ ...it, id: undefined });
      if (r.ok) added++;
    }
    return { ok: true, added };
  }

  exportAll() {
    return this.readAll();
  }
}
