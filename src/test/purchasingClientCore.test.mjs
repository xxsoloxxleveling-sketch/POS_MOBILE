import assert from 'node:assert/strict';
import test from 'node:test';
import {
  PURCHASING_COMMANDS,
  buildPurchaseListParams,
  createPurchasingClient,
  lineTotalMinor,
  purchaseTotalMinor,
  submitPurchase,
  validatePurchaseDate,
  validatePurchaseForm,
} from '../lib/purchasingClientCore.mjs';

const makeHarness = ({ runningInsideTauri = true, reject = null, resolve = { ok: true } } = {}) => {
  const calls = [];
  const invoke = (command, args) => {
    calls.push({ command, args });
    if (reject) return Promise.reject(reject);
    return Promise.resolve(resolve);
  };
  const toClientError = (error) =>
    error && typeof error === 'object' && 'code' in error
      ? { code: String(error.code), message: String(error.message ?? ''), recoverable: error.code !== 'validation_error' }
      : { code: 'tauri_invoke_failed', message: 'failed', recoverable: true };
  return { calls, client: createPurchasingClient({ invoke, runningInsideTauri, toClientError }) };
};

const baseForm = {
  supplierId: '3',
  invoiceReference: ' INV-7 ',
  purchaseDate: '2026-07-09',
  notes: '',
  lines: [{ itemId: '8', quantity: '2', unitCostMajor: '12.50', notes: '' }],
};

test('client sends purchasing command names and argument shapes', async () => {
  const { calls, client } = makeHarness();
  await client.list({ search: 'inv' });
  await client.get(4);
  await client.create({ supplierId: 1 });
  await client.update(4, { supplierId: 1 });
  await client.cancel(4);
  await client.receive(4);

  const byCommand = Object.fromEntries(calls.map((call) => [call.command, call.args]));
  assert.deepEqual(byCommand[PURCHASING_COMMANDS.listPurchases], { params: { search: 'inv' } });
  assert.deepEqual(byCommand[PURCHASING_COMMANDS.getPurchase], { id: 4 });
  assert.deepEqual(byCommand[PURCHASING_COMMANDS.createPurchase], { request: { supplierId: 1 } });
  assert.deepEqual(byCommand[PURCHASING_COMMANDS.updatePurchase], { id: 4, request: { supplierId: 1 } });
  assert.deepEqual(byCommand[PURCHASING_COMMANDS.cancelPurchase], { id: 4 });
  assert.deepEqual(byCommand[PURCHASING_COMMANDS.receivePurchase], { id: 4 });
});

test('browser preview performs no invoke for purchasing', async () => {
  const { calls, client } = makeHarness({ runningInsideTauri: false });
  await assert.rejects(client.list({}), (error) => error.code === 'unavailable');
  await assert.rejects(client.receive(1), (error) => error.code === 'unavailable');
  assert.equal(calls.length, 0);
});

test('purchase form validates supplier, item, date, quantity, cost, and duplicates', () => {
  const ok = validatePurchaseForm(baseForm);
  assert.equal(ok.valid, true);
  assert.deepEqual(ok.request, {
    supplierId: 3,
    invoiceReference: 'INV-7',
    purchaseDate: '2026-07-09',
    notes: null,
    lines: [{ itemId: 8, quantity: 2, unitCostMinor: 1250, notes: null }],
  });

  const duplicate = validatePurchaseForm({
    ...baseForm,
    lines: [
      { itemId: '8', quantity: '1', unitCostMajor: '1.00', notes: '' },
      { itemId: '8', quantity: '1', unitCostMajor: '1.00', notes: '' },
    ],
  });
  assert.equal(duplicate.valid, false);
  assert.equal(duplicate.errors.lineErrors[1].itemId, 'Item already exists on this purchase.');

  const invalid = validatePurchaseForm({ ...baseForm, supplierId: '', purchaseDate: '2026-02-30', lines: [] });
  assert.equal(invalid.valid, false);
  assert.ok(invalid.errors.supplierId);
  assert.ok(invalid.errors.purchaseDate);
  assert.ok(invalid.errors.lines);
});

test('purchase date validation accepts only real YYYY-MM-DD dates', () => {
  assert.equal(validatePurchaseDate('2026-02-28'), '2026-02-28');
  assert.equal(validatePurchaseDate('2024-02-29'), '2024-02-29');
  assert.equal(validatePurchaseDate('2026-02-29'), null);
  assert.equal(validatePurchaseDate('07/09/2026'), null);
});

test('totals are integer-safe and overflow rejects validation', () => {
  assert.equal(lineTotalMinor(3, 1250), 3750);
  assert.equal(purchaseTotalMinor([{ quantity: 2, unitCostMinor: 100 }, { quantity: 3, unitCostMinor: 50 }]), 350);
  assert.equal(lineTotalMinor(Number.MAX_SAFE_INTEGER, 2), null);
  const overflow = validatePurchaseForm({
    ...baseForm,
    lines: [{ itemId: '8', quantity: String(Number.MAX_SAFE_INTEGER), unitCostMajor: '2.00', notes: '' }],
  });
  assert.equal(overflow.valid, false);
});

test('list params omit empty filters and preserve explicit filters', () => {
  assert.deepEqual(
    buildPurchaseListParams({ search: ' inv ', supplierId: '5', status: 'received' }, { limit: 25, offset: 50 }),
    { search: 'inv', supplierId: 5, status: 'received', limit: 25, offset: 50 },
  );
});

test('submitPurchase prevents duplicate submit and gates success on backend confirmation', async () => {
  const client = {
    create: async (request) => ({ id: 10, ...request }),
    update: async () => {
      throw new Error('not used');
    },
  };
  assert.equal((await submitPurchase({ canPersist: false, saving: false, values: baseForm, mode: 'create', client })).status, 'blocked');
  assert.equal((await submitPurchase({ canPersist: true, saving: true, values: baseForm, mode: 'create', client })).status, 'blocked');
  const saved = await submitPurchase({ canPersist: true, saving: false, values: baseForm, mode: 'create', client });
  assert.equal(saved.status, 'saved');
  assert.equal(saved.record.id, 10);
});
