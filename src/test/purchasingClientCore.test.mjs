import assert from 'node:assert/strict';
import test from 'node:test';
import {
  PURCHASING_COMMANDS,
  beginCreatePurchaseEditorState,
  buildPurchaseActionIntent,
  buildPurchaseListParams,
  buildPurchaseSaveIntent,
  createPurchasingClient,
  lineTotalMinor,
  purchaseDetailActionVisibility,
  purchaseEditorState,
  purchaseToastForClientError,
  purchaseTotalMinor,
  shouldAutoSelectPurchaseRow,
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

test('selecting a received purchase renders read-only details', () => {
  const state = purchaseEditorState('received');

  assert.equal(state.readOnly, true);
  assert.equal(state.statusLabel, 'Received');
  assert.equal(state.canEdit, false);
});

test('received purchase has no enabled save, receive, or cancel action', () => {
  const state = purchaseEditorState('received');
  const actions = purchaseDetailActionVisibility('received');

  assert.equal(state.canSave, false);
  assert.equal(state.canReceive, false);
  assert.equal(state.canCancel, false);
  assert.deepEqual(actions, { showEdit: false, showCancel: false, showReceive: false });
  assert.equal(buildPurchaseActionIntent({ action: 'receive', persistedId: 4, persistedStatus: 'received' }).ok, false);
});

test('cancelled purchase renders read-only details', () => {
  const state = purchaseEditorState('cancelled');

  assert.equal(state.readOnly, true);
  assert.equal(state.statusLabel, 'Cancelled');
  assert.equal(state.canSave, false);
  assert.equal(state.canReceive, false);
  assert.equal(state.canCancel, false);
  assert.deepEqual(purchaseDetailActionVisibility('cancelled'), { showEdit: false, showCancel: false, showReceive: false });
});

test('draft view shows edit, cancel, and receive actions', () => {
  const state = purchaseEditorState('draft');

  assert.equal(state.readOnly, false);
  assert.equal(state.canEdit, true);
  assert.deepEqual(purchaseDetailActionVisibility('draft'), { showEdit: true, showCancel: true, showReceive: true });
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

test('clicking New purchase after viewing a received record clears the old ID', () => {
  const state = beginCreatePurchaseEditorState();
  const intent = buildPurchaseSaveIntent({
    editorMode: 'create',
    persistedId: state.selectedId,
    persistedStatus: null,
  });

  assert.deepEqual(state, { editorMode: 'create', selectedId: null, detail: null, editingId: null });
  assert.deepEqual(intent, { ok: true, mode: 'create', id: null });
  assert.equal(buildPurchaseSaveIntent({ editorMode: 'create', persistedId: 4, persistedStatus: 'received' }).ok, false);
});

test('new purchase enters create mode and cannot be overwritten by auto-selection', () => {
  const state = beginCreatePurchaseEditorState();

  assert.equal(state.editorMode, 'create');
  assert.equal(state.selectedId, null);
  assert.equal(state.detail, null);
  assert.equal(shouldAutoSelectPurchaseRow({ editorMode: state.editorMode, selectedId: state.selectedId, firstRowId: 4 }), false);
  assert.equal(shouldAutoSelectPurchaseRow({ editorMode: 'edit', selectedId: null, firstRowId: 4 }), false);
  assert.equal(shouldAutoSelectPurchaseRow({ editorMode: 'view', selectedId: null, firstRowId: 4 }), true);
  assert.equal(shouldAutoSelectPurchaseRow({ editorMode: 'view', selectedId: 9, firstRowId: 4 }), false);
});

test('new purchase save calls create_purchase, not update_purchase', async () => {
  const calls = [];
  const client = {
    create: async (request) => {
      calls.push({ method: 'create', request });
      return { id: 20, status: 'draft', ...request };
    },
    update: async () => {
      calls.push({ method: 'update' });
      throw new Error('update should not be called');
    },
  };

  const result = await submitPurchase({
    canPersist: true,
    saving: false,
    values: baseForm,
    mode: 'create',
    id: null,
    status: null,
    client,
  });

  assert.equal(result.status, 'saved');
  assert.deepEqual(calls.map((call) => call.method), ['create']);
});

test('edit draft save calls update_purchase with the persisted draft ID', async () => {
  const calls = [];
  const client = {
    create: async () => {
      calls.push({ method: 'create' });
      throw new Error('create should not be called');
    },
    update: async (id, request) => {
      calls.push({ method: 'update', id, request });
      return { id, status: 'draft', ...request };
    },
  };

  const result = await submitPurchase({
    canPersist: true,
    saving: false,
    values: baseForm,
    mode: 'edit',
    id: 20,
    status: 'draft',
    client,
  });

  assert.equal(result.status, 'saved');
  assert.deepEqual(calls.map((call) => call.method), ['update']);
  assert.equal(calls[0].id, 20);
});

test('closing create mode returns to normal view without a stale selected record', () => {
  const state = beginCreatePurchaseEditorState();
  const closed = { ...state, editorMode: 'view' };

  assert.equal(closed.editorMode, 'view');
  assert.equal(closed.selectedId, null);
  assert.equal(closed.detail, null);
});

test('successful create selects the new persisted draft', async () => {
  const client = {
    create: async (request) => ({ id: 44, status: 'draft', ...request }),
    update: async () => {
      throw new Error('not used');
    },
  };

  const result = await submitPurchase({
    canPersist: true,
    saving: false,
    values: baseForm,
    mode: 'create',
    id: null,
    status: null,
    client,
  });
  const selectedId = result.status === 'saved' ? result.record.id : null;

  assert.equal(result.status, 'saved');
  assert.equal(selectedId, 44);
  assert.equal(result.record.status, 'draft');
});

test('receiving a draft transitions away from editable state', () => {
  const receiveIntent = buildPurchaseActionIntent({ action: 'receive', persistedId: 12, persistedStatus: 'draft' });
  const receivedState = purchaseEditorState('received');

  assert.deepEqual(receiveIntent, { ok: true, action: 'receive', id: 12 });
  assert.equal(receivedState.readOnly, true);
  assert.equal(receivedState.canSave, false);
  assert.deepEqual(purchaseDetailActionVisibility('received'), { showEdit: false, showCancel: false, showReceive: false });
});

test('cancelling a draft transitions to cancelled read-only state', () => {
  const cancelIntent = buildPurchaseActionIntent({ action: 'cancel', persistedId: 12, persistedStatus: 'draft' });
  const cancelledState = purchaseEditorState('cancelled');

  assert.deepEqual(cancelIntent, { ok: true, action: 'cancel', id: 12 });
  assert.equal(cancelledState.readOnly, true);
  assert.deepEqual(purchaseDetailActionVisibility('cancelled'), { showEdit: false, showCancel: false, showReceive: false });
});

test('creating another purchase after receiving uses no stale ID', async () => {
  const calls = [];
  const client = {
    create: async (request) => {
      calls.push({ method: 'create', request });
      return { id: 31, status: 'draft', ...request };
    },
    update: async (id) => {
      calls.push({ method: 'update', id });
      throw new Error('stale update should not be called');
    },
  };

  assert.equal(purchaseEditorState('received').readOnly, true);
  const result = await submitPurchase({
    canPersist: true,
    saving: false,
    values: baseForm,
    mode: 'create',
    id: null,
    status: null,
    client,
  });

  assert.equal(result.status, 'saved');
  assert.deepEqual(calls.map((call) => call.method), ['create']);
});

test('repeated Receive is blocked in the UI guard', () => {
  const firstIntent = buildPurchaseActionIntent({ action: 'receive', persistedId: 12, persistedStatus: 'draft' });
  const repeatedIntent = buildPurchaseActionIntent({ action: 'receive', persistedId: 12, persistedStatus: 'received' });

  assert.equal(firstIntent.ok, true);
  assert.equal(repeatedIntent.ok, false);
  assert.equal(repeatedIntent.reason, 'not_draft');
});

test('invalid_state uses error toast styling and a safe message', () => {
  const toast = purchaseToastForClientError({
    code: 'invalid_state',
    message: 'The record is not in a valid state for this action.',
  });

  assert.equal(toast.tone, 'danger');
  assert.equal(toast.title, 'This purchase is no longer a draft. Refresh it before continuing.');
  assert.equal(toast.refreshSelectedPurchase, true);
});

test('conflict and validation_error use error toast styling', () => {
  const conflictToast = purchaseToastForClientError({ code: 'conflict', message: 'Duplicate invoice.' });
  const validationToast = purchaseToastForClientError({ code: 'validation_error', message: 'Check the purchase lines.' });

  assert.equal(conflictToast.tone, 'danger');
  assert.equal(conflictToast.title, 'Duplicate invoice.');
  assert.equal(validationToast.tone, 'danger');
  assert.equal(validationToast.title, 'Check the purchase lines.');
});

test('failed save preserves entered draft fields and reports no false success', async () => {
  const values = {
    ...baseForm,
    invoiceReference: 'KEEP-77',
    notes: 'preserve this draft',
    lines: [{ itemId: '8', quantity: '5', unitCostMajor: '12.50', notes: 'do not clear' }],
  };
  const client = {
    create: async () => {
      throw { code: 'validation_error', message: 'Invalid purchase.' };
    },
    update: async () => {
      throw new Error('not used');
    },
  };

  const result = await submitPurchase({
    canPersist: true,
    saving: false,
    values,
    mode: 'create',
    id: null,
    status: null,
    client,
  });

  assert.equal(result.status, 'error');
  assert.deepEqual(values, {
    ...baseForm,
    invoiceReference: 'KEEP-77',
    notes: 'preserve this draft',
    lines: [{ itemId: '8', quantity: '5', unitCostMajor: '12.50', notes: 'do not clear' }],
  });
});
