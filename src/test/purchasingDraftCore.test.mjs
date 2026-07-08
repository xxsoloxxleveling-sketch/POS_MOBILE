import assert from 'node:assert/strict';
import test from 'node:test';
import { createInventoryClient, INVENTORY_COMMANDS } from '../lib/inventoryClientCore.mjs';
import { makeFocusRestorer } from '../lib/quickCreateReferenceCore.mjs';
import { submitQuickCreate } from '../lib/quickCreateReferenceCore.mjs';
import {
  EMPTY_PURCHASE_ITEM_MESSAGE,
  QUICK_CREATE_OPTION_VALUE,
  applyCreatedSupplierToPurchaseForm,
  buildPurchaseSupplierOptions,
  isCreateSupplierSelection,
  purchaseItemPlaceholder,
  supplierPlaceholder,
} from '../lib/purchasingDraftCore.mjs';

const makeInventoryHarness = ({ runningInsideTauri = true, reject = null, resolve = { id: 42, name: 'Parts Hub' } } = {}) => {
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
  return { calls, client: createInventoryClient({ invoke, runningInsideTauri, toClientError }) };
};

const purchaseForm = {
  supplierId: '',
  invoiceReference: 'INV-77',
  purchaseDate: '2026-07-09',
  notes: 'keep this note',
  lines: [
    { itemId: '8', quantity: '2', unitCostMajor: '12.50', notes: 'screen batch' },
    { itemId: '9', quantity: '1', unitCostMajor: '4.00', notes: '' },
  ],
};

test('empty supplier list shows a clear state and create supplier action', () => {
  assert.equal(supplierPlaceholder([]), 'No suppliers yet');
  assert.deepEqual(buildPurchaseSupplierOptions([]), [
    { value: QUICK_CREATE_OPTION_VALUE, label: '+ Create supplier' },
  ]);
});

test('existing suppliers stay selectable and the create supplier action remains available', () => {
  const options = buildPurchaseSupplierOptions([{ value: '3', label: 'Parts Hub' }]);
  assert.deepEqual(options, [
    { value: '3', label: 'Parts Hub' },
    { value: QUICK_CREATE_OPTION_VALUE, label: '+ Create supplier' },
  ]);
  assert.equal(supplierPlaceholder([{ value: '3', label: 'Parts Hub' }]), 'Select supplier');
  assert.equal(isCreateSupplierSelection(QUICK_CREATE_OPTION_VALUE), true);
  assert.equal(isCreateSupplierSelection('3'), false);
});

test('purchasing supplier quick create sends create_supplier with the expected request shape', async () => {
  const { calls, client } = makeInventoryHarness({ resolve: { id: 10, name: 'Acme Parts' } });
  const result = await submitQuickCreate({
    canPersist: true,
    saving: false,
    kind: 'suppliers',
    values: {
      name: ' Acme Parts ',
      phone: ' 0300-1234567 ',
      email: 'parts@example.test',
      address: '',
      notes: ' bring original invoice ',
    },
    client,
  });

  assert.equal(result.status, 'saved');
  assert.equal(calls[0].command, INVENTORY_COMMANDS.createSupplier);
  assert.deepEqual(calls[0].args, {
    request: {
      name: 'Acme Parts',
      phone: '0300-1234567',
      email: 'parts@example.test',
      address: null,
      notes: 'bring original invoice',
    },
  });
});

test('newly created supplier is selected without changing existing purchase header fields', () => {
  const next = applyCreatedSupplierToPurchaseForm(purchaseForm, { id: 10, name: 'Acme Parts' });
  assert.equal(next.supplierId, '10');
  assert.equal(next.purchaseDate, purchaseForm.purchaseDate);
  assert.equal(next.invoiceReference, purchaseForm.invoiceReference);
  assert.equal(next.notes, purchaseForm.notes);
});

test('newly created supplier selection preserves existing purchase lines', () => {
  const next = applyCreatedSupplierToPurchaseForm(purchaseForm, { id: 10, name: 'Acme Parts' });
  assert.deepEqual(next.lines, purchaseForm.lines);
  assert.equal(next.lines, purchaseForm.lines, 'line array is not rebuilt or cleared');
});

test('duplicate supplier conflict stays as an error and does not report success', async () => {
  const { client } = makeInventoryHarness({ reject: { code: 'conflict', message: 'duplicate supplier' } });
  const result = await submitQuickCreate({
    canPersist: true,
    saving: false,
    kind: 'suppliers',
    values: { name: 'Acme Parts', phone: '', email: '', address: '', notes: '' },
    client,
  });

  assert.equal(result.status, 'error');
  assert.equal(result.error.code, 'conflict');
  assert.notEqual(result.status, 'saved');
});

test('failed supplier creation preserves entered supplier values for the dialog', async () => {
  const values = { name: 'Acme Parts', phone: '0300', email: '', address: 'Market', notes: 'cash only' };
  const { client } = makeInventoryHarness({ reject: { code: 'validation_error', message: 'bad input' } });
  const result = await submitQuickCreate({ canPersist: true, saving: false, kind: 'suppliers', values, client });

  assert.equal(result.status, 'error');
  assert.deepEqual(values, { name: 'Acme Parts', phone: '0300', email: '', address: 'Market', notes: 'cash only' });
});

test('supplier quick create prevents duplicate submission', async () => {
  const { calls, client } = makeInventoryHarness();
  const result = await submitQuickCreate({
    canPersist: true,
    saving: true,
    kind: 'suppliers',
    values: { name: 'Acme Parts', phone: '', email: '', address: '', notes: '' },
    client,
  });

  assert.equal(result.status, 'blocked');
  assert.equal(result.reason, 'saving');
  assert.equal(calls.length, 0);
});

test('closing supplier quick-create can restore focus to the originating action', () => {
  let focused = false;
  const restore = makeFocusRestorer({ focus: () => { focused = true; } });
  restore();
  assert.equal(focused, true);
});

test('browser preview supplier quick create performs no invoke and shows no false success', async () => {
  const { calls, client } = makeInventoryHarness({ runningInsideTauri: false });
  const result = await submitQuickCreate({
    canPersist: false,
    saving: false,
    kind: 'suppliers',
    values: { name: 'Acme Parts', phone: '', email: '', address: '', notes: '' },
    client,
  });

  assert.equal(result.status, 'blocked');
  assert.equal(result.reason, 'not_persistable');
  assert.notEqual(result.status, 'saved');
  assert.equal(calls.length, 0);
});

test('empty purchase item list shows clear Inventory guidance', () => {
  assert.equal(purchaseItemPlaceholder([]), EMPTY_PURCHASE_ITEM_MESSAGE);
  assert.equal(purchaseItemPlaceholder([{ value: '8', label: 'SCR-1 - Screen' }]), 'Select item');
});
