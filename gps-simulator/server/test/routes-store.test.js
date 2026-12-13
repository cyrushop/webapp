import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { RouteStore } from '../src/routes-store.js';

const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), 'routes-'));
const A = { lat: 22.3, lng: 114.1 };
const B = { lat: 22.301, lng: 114.1 };
const C = { lat: 22.301, lng: 114.101 };

test('save, list (no geometry), get, rename, delete', () => {
  const s = new RouteStore(tmp());
  const r = s.save({ name: '公園圈', waypoints: [A, B, C], geometry: [A, B, C, A], loopMode: 'circuit', routing: 'road' });
  assert.equal(r.ok, true);
  const list = s.list();
  assert.equal(list.length, 1);
  assert.equal(list[0].geometry, undefined);
  assert.equal(list[0].waypointCount, 3);
  assert.ok(list[0].lengthM > 300 && list[0].lengthM < 400, `len ${list[0].lengthM}`);
  const full = s.get(r.route.id);
  assert.equal(full.geometry.length, 4);
  assert.equal(s.rename(r.route.id, '新名').ok, true);
  assert.equal(s.get(r.route.id).name, '新名');
  assert.equal(s.remove(r.route.id).ok, true);
  assert.equal(s.list().length, 0);
});

test('update in place keeps id and createdAt', () => {
  const s = new RouteStore(tmp());
  const r1 = s.save({ name: 'x', waypoints: [A, B] });
  const r2 = s.save({ id: r1.route.id, name: 'x2', waypoints: [A, B, C] });
  assert.equal(r2.route.id, r1.route.id);
  assert.equal(s.list().length, 1);
  assert.equal(s.get(r1.route.id).waypoints.length, 3);
  assert.equal(s.get(r1.route.id).createdAt, r1.route.createdAt);
});

test('rejects bad input and survives a corrupt file', () => {
  const dir = tmp();
  const s = new RouteStore(dir);
  assert.equal(s.save({ name: 'bad', waypoints: [A, { lat: 999, lng: 0 }] }).ok, false);
  fs.writeFileSync(path.join(dir, 'routes.json'), '{oops');
  assert.deepEqual(s.list(), []);
  assert.equal(s.save({ name: 'ok', waypoints: [A, B] }).ok, true);
});

test('import skips duplicates', () => {
  const s = new RouteStore(tmp());
  s.save({ name: 'a', waypoints: [A, B] });
  const backup = s.exportAll();
  assert.equal(s.importMany(backup).added, 0);
  assert.equal(s.importMany([{ name: 'b', waypoints: [A, C] }]).added, 1);
  assert.equal(s.list().length, 2);
});
