import assert from 'node:assert/strict';
import test from 'node:test';
import { createInventoryClient, INVENTORY_COMMANDS } from '../lib/inventoryClientCore.mjs';
import {
  QUICK_CREATE_CONFIG,
  QUICK_CREATE_KINDS,
  QUICK_CREATE_OPTION_VALUE,
  applyCreatedReferenceToForm,
  buildReferenceSelectOptions,
  isQuickCreateSelection,
  mergeDeviceModel,
  mergeReferenceOption,
  quickCreateConfig,
  referencePlaceholder,
  resolveDeviceModelInitialBrand,
  resolveDialogEscape,
  seedQuickCreateValues,
  submitQuickCreate,
} from '../lib/quickCreateReferenceCore.mjs';

// A recording fake invoke + passthrough error mapper, mirroring the real client
// contract so quick-create submits can be asserted end to end without a DOM.
const makeHarness = ({ runningInsideTauri = true, reject = null, resolve = { id: 42, name: 'New' } } = {}) => {
  const calls = [];
  const invoke = (command, args) => {
    calls.push({ command, args });
    if (reject) {
      return Promise.reject(reject);
    }
    return Promise.resolve(resolve);
  };
  const toClientError = (error) =>
    error && typeof error === 'object' && 'code' in error
      ? { code: String(error.code), message: String(error.message ?? ''), recoverable: error.code !== 'validation_error' }
      : { code: 'tauri_invoke_failed', message: 'failed', recoverable: true };
  const client = createInventoryClient({ invoke, runningInsideTauri, toClientError });
  return { calls, client };
};

const baseItemForm = {
  name: 'USB-C Cable',
  sku: 'SKU-1',
  barcode: '',
  brandId: '',
  categoryId: '',
  partTypeId: '',
  primarySupplierId: '',
  compatibleDeviceModelIds: [],
  description: '',
  imagePath: '',
  salePriceMajor: '15.00',
  averageCostMajor: '8.00',
  openingStock: '',
  reorderThreshold: '0',
  trackStock: true,
  isService: false,
};

// ---- Select options & empty states ----------------------------------------

test('every quick-create select always ends with a create action, even when empty', () => {
  for (const kind of QUICK_CREATE_KINDS) {
    const empty = buildReferenceSelectOptions([], kind);
    const last = empty[empty.length - 1];
    assert.equal(last.value, QUICK_CREATE_OPTION_VALUE, `${kind} exposes the create action`);
    assert.match(last.label, /^\+ Create /);
    assert.equal(empty.length, 1, `${kind} empty dropdown is never blank`);
  }
});

test('empty category dropdown surfaces an actionable empty state', () => {
  assert.equal(referencePlaceholder('categories', { isEmpty: true }), 'No categories yet — Create category');
  const options = buildReferenceSelectOptions([], 'categories');
  assert.equal(options.find((o) => o.value === QUICK_CREATE_OPTION_VALUE).label, '+ Create category');
});

test('empty brand dropdown surfaces an actionable empty state', () => {
  assert.equal(referencePlaceholder('brands', { isEmpty: true }), 'No brands yet — Create brand');
  assert.equal(buildReferenceSelectOptions([], 'brands').at(-1).label, '+ Create brand');
});

test('empty part-type dropdown surfaces an actionable empty state', () => {
  assert.equal(referencePlaceholder('partTypes', { isEmpty: true }), 'No part types yet — Create part type');
  assert.equal(buildReferenceSelectOptions([], 'partTypes').at(-1).label, '+ Create part type');
});

test('empty supplier dropdown surfaces an actionable empty state', () => {
  assert.equal(referencePlaceholder('suppliers', { isEmpty: true }), 'No suppliers yet — Create supplier');
  assert.equal(buildReferenceSelectOptions([], 'suppliers').at(-1).label, '+ Create supplier');
});

test('empty device-model dropdown surfaces an actionable empty state', () => {
  assert.equal(referencePlaceholder('deviceModels', { isEmpty: true }), 'No device models yet — Create device model');
});

test('non-empty optional selects keep a clear option and non-empty required selects prompt a choice', () => {
  assert.equal(referencePlaceholder('brands', { isEmpty: false }), 'No brand');
  assert.equal(referencePlaceholder('partTypes', { isEmpty: false }), 'No part type');
  assert.equal(referencePlaceholder('suppliers', { isEmpty: false }), 'No supplier');
  assert.equal(referencePlaceholder('categories', { isEmpty: false }), 'Select a category');
});

test('real reference options are preserved before the create action', () => {
  const options = buildReferenceSelectOptions([{ value: '3', label: 'Batteries' }], 'categories');
  assert.deepEqual(options[0], { value: '3', label: 'Batteries' });
  assert.equal(options[1].value, QUICK_CREATE_OPTION_VALUE);
});

test('isQuickCreateSelection only matches the sentinel', () => {
  assert.equal(isQuickCreateSelection(QUICK_CREATE_OPTION_VALUE), true);
  assert.equal(isQuickCreateSelection('7'), false);
  assert.equal(isQuickCreateSelection(''), false);
});

// ---- Quick-create submit: command + request shape --------------------------

test('category quick create sends create_category with the exact request shape', async () => {
  const { calls, client } = makeHarness({ resolve: { id: 5, name: 'Accessories' } });
  const result = await submitQuickCreate({
    canPersist: true,
    saving: false,
    values: { name: '  Accessories ' },
    kind: 'categories',
    client,
  });
  assert.equal(result.status, 'saved');
  assert.deepEqual(result.record, { id: 5, name: 'Accessories' });
  assert.equal(calls.length, 1);
  assert.equal(calls[0].command, INVENTORY_COMMANDS.createCategory);
  assert.deepEqual(calls[0].args, { request: { name: 'Accessories' } });
});

test('brand quick create sends create_brand with a trimmed name', async () => {
  const { calls, client } = makeHarness({ resolve: { id: 9, name: 'Samsung' } });
  const result = await submitQuickCreate({ canPersist: true, saving: false, values: { name: 'Samsung' }, kind: 'brands', client });
  assert.equal(result.status, 'saved');
  assert.equal(calls[0].command, INVENTORY_COMMANDS.createBrand);
  assert.deepEqual(calls[0].args, { request: { name: 'Samsung' } });
});

test('part-type quick create sends create_part_type', async () => {
  const { calls, client } = makeHarness({ resolve: { id: 3, name: 'Screen' } });
  await submitQuickCreate({ canPersist: true, saving: false, values: { name: 'Screen' }, kind: 'partTypes', client });
  assert.equal(calls[0].command, INVENTORY_COMMANDS.createPartType);
  assert.deepEqual(calls[0].args, { request: { name: 'Screen' } });
});

test('supplier quick create sends create_supplier with optional contact fields', async () => {
  const { calls, client } = makeHarness({ resolve: { id: 2, name: 'Acme' } });
  await submitQuickCreate({
    canPersist: true,
    saving: false,
    values: { name: 'Acme', phone: ' 0300 ', email: '', address: '', notes: 'preferred' },
    kind: 'suppliers',
    client,
  });
  assert.equal(calls[0].command, INVENTORY_COMMANDS.createSupplier);
  assert.deepEqual(calls[0].args, {
    request: { name: 'Acme', phone: '0300', email: null, address: null, notes: 'preferred' },
  });
});

test('device-model quick create with a selected brand sends create_device_model', async () => {
  const { calls, client } = makeHarness({ resolve: { id: 11, name: 'Galaxy A10', brandId: 4 } });
  const result = await submitQuickCreate({
    canPersist: true,
    saving: false,
    values: { name: 'Galaxy A10', brandId: '4', modelCode: ' SM-A105 ' },
    kind: 'deviceModels',
    client,
  });
  assert.equal(result.status, 'saved');
  assert.equal(calls[0].command, INVENTORY_COMMANDS.createDeviceModel);
  assert.deepEqual(calls[0].args, { request: { brandId: 4, name: 'Galaxy A10', modelCode: 'SM-A105' } });
});

test('device-model quick create without a brand is blocked before any invoke', async () => {
  const { calls, client } = makeHarness();
  const result = await submitQuickCreate({
    canPersist: true,
    saving: false,
    values: { name: 'Galaxy A10', brandId: '', modelCode: '' },
    kind: 'deviceModels',
    client,
  });
  assert.equal(result.status, 'invalid');
  assert.ok(result.errors.brandId);
  assert.equal(calls.length, 0, 'invalid device model never reaches the backend');
});

// ---- Auto-select & value preservation --------------------------------------

test('a newly created simple reference is selected without disturbing other fields', () => {
  const next = applyCreatedReferenceToForm(baseItemForm, 'categories', { id: 7, name: 'Mobile' });
  assert.equal(next.categoryId, '7');
  // Every other value is untouched.
  assert.equal(next.name, baseItemForm.name);
  assert.equal(next.sku, baseItemForm.sku);
  assert.equal(next.salePriceMajor, baseItemForm.salePriceMajor);
  assert.notEqual(next, baseItemForm, 'returns a new object');
});

test('created brand, part type, and supplier land in their own fields only', () => {
  assert.equal(applyCreatedReferenceToForm(baseItemForm, 'brands', { id: 4, name: 'X' }).brandId, '4');
  assert.equal(applyCreatedReferenceToForm(baseItemForm, 'partTypes', { id: 6, name: 'X' }).partTypeId, '6');
  assert.equal(applyCreatedReferenceToForm(baseItemForm, 'suppliers', { id: 8, name: 'X' }).primarySupplierId, '8');
});

test('a newly created device model is appended and existing compatibility is preserved', () => {
  const withExisting = { ...baseItemForm, compatibleDeviceModelIds: [1, 2] };
  const next = applyCreatedReferenceToForm(withExisting, 'deviceModels', { id: 3, name: 'Note 10' });
  assert.deepEqual(next.compatibleDeviceModelIds, [1, 2, 3]);
  // The original selection array is not mutated.
  assert.deepEqual(withExisting.compatibleDeviceModelIds, [1, 2]);
});

test('appending an already-selected device model does not duplicate it', () => {
  const withExisting = { ...baseItemForm, compatibleDeviceModelIds: [3] };
  const next = applyCreatedReferenceToForm(withExisting, 'deviceModels', { id: 3, name: 'Note 10' });
  assert.deepEqual(next.compatibleDeviceModelIds, [3]);
});

test('merged reference options make the new record immediately selectable and de-duplicate', () => {
  const merged = mergeReferenceOption([{ value: '1', label: 'A' }], { id: 2, name: 'B' });
  assert.deepEqual(merged, [{ value: '1', label: 'A' }, { value: '2', label: 'B' }]);
  const again = mergeReferenceOption(merged, { id: 2, name: 'B' });
  assert.equal(again.length, 2, 'no duplicate option value');
});

test('merged device models de-duplicate by id', () => {
  const merged = mergeDeviceModel([{ id: 1, name: 'A' }], { id: 2, name: 'B' });
  assert.equal(merged.length, 2);
  assert.equal(mergeDeviceModel(merged, { id: 2, name: 'B' }).length, 2);
});

// ---- Duplicate conflict & duplicate-submit prevention ----------------------

test('a duplicate conflict is reported as an error and keeps the dialog open (no success)', async () => {
  const { client } = makeHarness({ reject: { code: 'conflict', message: 'dup' } });
  const result = await submitQuickCreate({ canPersist: true, saving: false, values: { name: 'Mobile' }, kind: 'categories', client });
  assert.equal(result.status, 'error');
  assert.equal(result.error.code, 'conflict');
});

test('duplicate submission is prevented while a save is in flight', async () => {
  const { calls, client } = makeHarness();
  const result = await submitQuickCreate({ canPersist: true, saving: true, values: { name: 'Mobile' }, kind: 'categories', client });
  assert.equal(result.status, 'blocked');
  assert.equal(result.reason, 'saving');
  assert.equal(calls.length, 0, 'no invoke while already saving');
});

// ---- Browser preview safety ------------------------------------------------

test('browser preview performs no invoke and shows no false success', async () => {
  const { calls, client } = makeHarness({ runningInsideTauri: false });
  const result = await submitQuickCreate({ canPersist: false, saving: false, values: { name: 'Mobile' }, kind: 'categories', client });
  assert.equal(result.status, 'blocked');
  assert.equal(result.reason, 'not_persistable');
  assert.notEqual(result.status, 'saved');
  assert.equal(calls.length, 0, 'no Tauri invoke in browser preview');
});

// ---- Brand preselection & seeding ------------------------------------------

test('device-model brand is preselected from the item form when a brand is chosen', () => {
  assert.equal(resolveDeviceModelInitialBrand('4'), '4');
  assert.equal(resolveDeviceModelInitialBrand(''), '');
  assert.equal(resolveDeviceModelInitialBrand('0'), '');
  assert.equal(resolveDeviceModelInitialBrand(undefined), '');
});

test('seedQuickCreateValues seeds blank strings for every text field of a kind', () => {
  assert.deepEqual(seedQuickCreateValues('categories'), { name: '' });
  assert.deepEqual(seedQuickCreateValues('suppliers'), { name: '', phone: '', email: '', address: '', notes: '' });
  assert.deepEqual(seedQuickCreateValues('deviceModels'), { name: '', modelCode: '' });
});

test('quickCreateConfig throws on an unknown kind', () => {
  assert.throws(() => quickCreateConfig('widgets'), /Unknown quick-create kind/);
  assert.equal(quickCreateConfig('categories'), QUICK_CREATE_CONFIG.categories);
});

// ---- Dialog escape / focus contract ---------------------------------------

test('escape closes only the quick-create dialog and stops the parent drawer handler', () => {
  const result = resolveDialogEscape({ key: 'Escape', hasNestedOpen: false });
  assert.deepEqual(result, { handled: true, close: true, stop: true });
});

test('escape is delegated to a nested dialog when one is open', () => {
  const result = resolveDialogEscape({ key: 'Escape', hasNestedOpen: true });
  assert.equal(result.close, false);
  assert.equal(result.delegateToNested, true);
});

test('non-escape keys are not handled by the escape resolver', () => {
  assert.equal(resolveDialogEscape({ key: 'Enter' }).handled, false);
});
