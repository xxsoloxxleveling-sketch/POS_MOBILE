import assert from 'node:assert/strict';
import test from 'node:test';
import { readFile } from 'node:fs/promises';

const page = await readFile(new URL('../pages/Dashboard.tsx', import.meta.url), 'utf8');

test('dashboard uses one typed authoritative summary and safe preview', () => {
  assert.match(page, /reportsClient\.getDashboardSummary\(range\)/);
  assert.match(page, /Read-only browser preview/);
  assert.match(page, /Native dashboard metrics are unavailable/);
  assert.match(page, /if \(!desktopEnabled\)/);
  assert.doesNotMatch(page, /getProfitLoss|grossProfitMinor\s*-/);
});

test('dashboard exposes period presets, refresh busy state, and safe errors', () => {
  assert.match(page, /Current report day/);
  assert.match(page, /Last 7 days/);
  assert.match(page, /Last 30 days/);
  assert.match(page, /Apply custom range/);
  assert.match(page, /aria-busy=\{loading\}/);
  assert.match(page, /ErrorState/);
  assert.match(page, /onRetry/);
});

test('dashboard labels current state and payment activity distinctly', () => {
  assert.match(page, /Financial summary · selected period/);
  assert.match(page, /Current operational health/);
  assert.match(page, /Current inventory value/);
  assert.match(page, /Outstanding credit now/);
  assert.match(page, /Payment activity · selected period/);
  assert.match(page, /not revenue/);
  assert.match(page, /href="\/udhaar"/);
  assert.match(page, /href="\/reports"/);
});
