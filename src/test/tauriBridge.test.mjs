import assert from 'node:assert/strict';
import test from 'node:test';
import {
  browserApplicationInfo,
  isTauriRuntime,
  normalizeApplicationInfo,
  toTauriBridgeError,
} from '../lib/tauriBridgeCore.mjs';

test('Tauri runtime detection prefers the official runtime probe', () => {
  assert.equal(isTauriRuntime(() => true, {}), true);
});

test('Tauri runtime detection falls back to browser globals', () => {
  assert.equal(isTauriRuntime(() => false, { window: { __TAURI_INTERNALS__: {} } }), true);
  assert.equal(isTauriRuntime(() => false, { window: {} }), false);
});

test('browser fallback returns safe application info', () => {
  assert.deepEqual(browserApplicationInfo, {
    applicationName: 'Mobile Spare Parts POS',
    applicationVersion: '0.0.0',
    operatingSystem: 'browser',
    mode: 'development',
    runningInsideTauri: false,
  });
});

test('application info payloads are normalized to typed safe values', () => {
  assert.deepEqual(
    normalizeApplicationInfo({
      applicationName: 'Mobile Spare Parts POS',
      applicationVersion: '1.2.3',
      operatingSystem: 'windows',
      mode: 'production',
      runningInsideTauri: true,
    }),
    {
      applicationName: 'Mobile Spare Parts POS',
      applicationVersion: '1.2.3',
      operatingSystem: 'windows',
      mode: 'production',
      runningInsideTauri: true,
    },
  );
});

test('invoke failures map to safe frontend errors', () => {
  assert.deepEqual(toTauriBridgeError(new Error('raw failure')), {
    code: 'tauri_invoke_failed',
    message: 'The desktop runtime could not complete the request.',
  });

  assert.deepEqual(toTauriBridgeError({ code: 'known_error', message: 'Safe message.' }), {
    code: 'known_error',
    message: 'Safe message.',
  });
});

