import assert from 'node:assert/strict';
import test from 'node:test';
import { getRouteMetaByPath, routeManifest } from '../routes/routeManifest.js';

test('route manifest exposes stable primary navigation routes', () => {
  assert.deepEqual(
    routeManifest.map((route) => route.path),
    ['/', '/pos', '/inventory', '/purchasing', '/repairs', '/udhaar', '/reports', '/settings', '/expenses'],
  );
});

test('every route has shell metadata', () => {
  for (const route of routeManifest) {
    assert.equal(typeof route.id, 'string');
    assert.equal(typeof route.label, 'string');
    assert.equal(typeof route.title, 'string');
    assert.ok(Array.isArray(route.breadcrumb));
    assert.ok(route.breadcrumb.length >= 2);
  }
});

test('unknown paths fall back to dashboard metadata', () => {
  assert.equal(getRouteMetaByPath('/missing').id, 'dashboard');
});
