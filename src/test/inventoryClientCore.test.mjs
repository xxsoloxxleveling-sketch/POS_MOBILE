import assert from 'node:assert/strict';
import test from 'node:test';
import {
  ADJUSTMENT_REASONS,
  INVENTORY_COMMANDS,
  browserUnavailableError,
  buildItemListParams,
  buildPageInfo,
  computeMargin,
  createInventoryClient,
  describeStockStatus,
  emptyItemFilters,
  formatMarginPercent,
  formatMinorUnits,
  hasActiveItemFilters,
  itemDetailToFormValues,
  parseNonNegativeInt,
  parseSignedInt,
  previewResultingQuantity,
  resolveReferenceLabel,
  submitEntity,
  validateDeviceModelForm,
  validateItemForm,
  validateReferenceName,
  validateStockAdjustment,
  validateSupplierForm,
} from '../lib/inventoryClientCore.mjs';

// A recording fake invoke + a passthrough toClientError that preserves the
// backend {code,message} shape (mirrors the real toClientError contract).
const makeHarness = ({ runningInsideTauri = true, reject = null, resolve = { ok: true } } = {}) => {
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

// ---- Typed client: command names & argument shapes ------------------------

test('client sends the correct command names and argument wrapper shapes', async () => {
  const { calls, client } = makeHarness();

  await client.items.list({ search: 'x' });
  await client.items.get(7);
  await client.items.create({ sku: 'A' });
  await client.items.update(7, { sku: 'A' });
  await client.items.archive(7);
  await client.items.reactivate(7);
  await client.items.adjustStock({ itemId: 7, quantityDelta: 1 });
  await client.items.listMovements(7, { limit: 10 });
  await client.items.summary();
  await client.brands.create({ name: 'Samsung' });
  await client.deviceModels.create({ brandId: 1, name: 'Galaxy' });
  await client.suppliers.deactivate(3);

  const byCommand = Object.fromEntries(calls.map((c) => [c.command, c.args]));
  assert.deepEqual(byCommand[INVENTORY_COMMANDS.listItems], { params: { search: 'x' } });
  assert.deepEqual(byCommand[INVENTORY_COMMANDS.getItem], { id: 7 });
  assert.deepEqual(byCommand[INVENTORY_COMMANDS.createItem], { request: { sku: 'A' } });
  assert.deepEqual(byCommand[INVENTORY_COMMANDS.updateItem], { id: 7, request: { sku: 'A' } });
  assert.deepEqual(byCommand[INVENTORY_COMMANDS.archiveItem], { id: 7 });
  assert.deepEqual(byCommand[INVENTORY_COMMANDS.reactivateItem], { id: 7 });
  assert.deepEqual(byCommand[INVENTORY_COMMANDS.adjustItemStock], { request: { itemId: 7, quantityDelta: 1 } });
  assert.deepEqual(byCommand[INVENTORY_COMMANDS.listItemStockMovements], { itemId: 7, params: { limit: 10 } });
  assert.deepEqual(byCommand[INVENTORY_COMMANDS.getInventorySummary], undefined);
  assert.deepEqual(byCommand[INVENTORY_COMMANDS.createBrand], { request: { name: 'Samsung' } });
  assert.deepEqual(byCommand[INVENTORY_COMMANDS.createDeviceModel], { request: { brandId: 1, name: 'Galaxy' } });
  assert.deepEqual(byCommand[INVENTORY_COMMANDS.deactivateSupplier], { id: 3 });
});

test('browser preview performs NO invoke and rejects with an unavailable error', async () => {
  const { calls, client } = makeHarness({ runningInsideTauri: false });
  await assert.rejects(client.items.list({}), (error) => {
    assert.equal(error.code, 'unavailable');
    assert.equal(error.recoverable, false);
    return true;
  });
  await assert.rejects(client.items.create({ sku: 'A' }), (error) => error.code === 'unavailable');
  assert.equal(calls.length, 0, 'no invoke calls in browser preview');
});

test('backend rejections are mapped to safe client errors', async () => {
  const { client } = makeHarness({ reject: { code: 'conflict', message: 'dup' } });
  await assert.rejects(client.items.create({ sku: 'A' }), (error) => {
    assert.equal(error.code, 'conflict');
    assert.equal(error.message, 'dup');
    return true;
  });

  const validation = makeHarness({ reject: { code: 'validation_error', message: 'bad' } });
  await assert.rejects(validation.client.items.adjustStock({ itemId: 1, quantityDelta: 0 }), (error) => {
    assert.equal(error.code, 'validation_error');
    assert.equal(error.recoverable, false);
    return true;
  });

  const unknown = makeHarness({ reject: new Error('SELECT * FROM secret') });
  await assert.rejects(unknown.client.items.summary(), (error) => error.code === 'tauri_invoke_failed');
});

test('browserUnavailableError is a stable non-recoverable code', () => {
  assert.equal(browserUnavailableError().code, 'unavailable');
  assert.equal(browserUnavailableError().recoverable, false);
});

// ---- Reference label resolution -------------------------------------------

const referenceOptions = [
  { value: '3', label: 'Batteries' },
  { value: '7', label: 'Screens' },
];

test('resolveReferenceLabel resolves a category id to its name', () => {
  assert.equal(resolveReferenceLabel(referenceOptions, 3), 'Batteries');
});

test('resolveReferenceLabel resolves a part-type id to its name', () => {
  assert.equal(resolveReferenceLabel(referenceOptions, 7), 'Screens');
});

test('resolveReferenceLabel treats a null part type as unassigned', () => {
  assert.equal(resolveReferenceLabel(referenceOptions, null), 'Not assigned');
  assert.equal(resolveReferenceLabel(referenceOptions, undefined), 'Not assigned');
  assert.equal(resolveReferenceLabel(referenceOptions, ''), 'Not assigned');
});

test('resolveReferenceLabel falls back when the reference is missing or inactive', () => {
  assert.equal(resolveReferenceLabel(referenceOptions, 99), 'Unknown');
  assert.equal(resolveReferenceLabel([], 3), 'Unknown');
});

test('resolveReferenceLabel never renders the raw id as the display label', () => {
  const unresolved = resolveReferenceLabel(referenceOptions, 99);
  assert.equal(unresolved.includes('99'), false);
  assert.equal(unresolved.startsWith('#'), false);
  // A present, unassigned, and resolved value are all human-readable text.
  assert.equal(resolveReferenceLabel(referenceOptions, null).includes('#'), false);
  assert.equal(resolveReferenceLabel(referenceOptions, 3), 'Batteries');
});

// ---- Numeric parsing ------------------------------------------------------

test('parseNonNegativeInt rejects signs, decimals, and blanks', () => {
  assert.equal(parseNonNegativeInt('12'), 12);
  assert.equal(parseNonNegativeInt('0'), 0);
  assert.equal(parseNonNegativeInt(' 5 '), 5);
  assert.equal(parseNonNegativeInt('-1'), null);
  assert.equal(parseNonNegativeInt('1.5'), null);
  assert.equal(parseNonNegativeInt(''), null);
  assert.equal(parseNonNegativeInt('abc'), null);
});

test('parseSignedInt allows a leading minus but not decimals', () => {
  assert.equal(parseSignedInt('-3'), -3);
  assert.equal(parseSignedInt('4'), 4);
  assert.equal(parseSignedInt('0'), 0);
  assert.equal(parseSignedInt('-'), null);
  assert.equal(parseSignedInt('2.5'), null);
});

// ---- Currency & margin formatting -----------------------------------------

test('formatMinorUnits is integer-safe and groups thousands', () => {
  assert.equal(formatMinorUnits(150000, 'PKR'), 'PKR 1,500.00');
  assert.equal(formatMinorUnits(5, 'PKR'), 'PKR 0.05');
  assert.equal(formatMinorUnits(0, 'USD'), 'USD 0.00');
  assert.equal(formatMinorUnits(-2500, 'PKR'), 'PKR -25.00');
  assert.equal(formatMinorUnits(150000), '1,500.00');
});

test('computeMargin returns exact minor amount and rounded percent', () => {
  assert.deepEqual(computeMargin(1500, 900), { amountMinor: 600, percent: 66.7 });
  // Undefined percentage when cost is zero.
  assert.deepEqual(computeMargin(1500, 0), { amountMinor: 1500, percent: null });
  assert.equal(formatMarginPercent(66.7), '66.7%');
  assert.equal(formatMarginPercent(null), '—');
});

// ---- Stock status ---------------------------------------------------------

test('describeStockStatus distinguishes service and untracked from non_stock', () => {
  assert.equal(describeStockStatus({ stockStatus: 'healthy', trackStock: true }).label, 'Healthy');
  assert.equal(describeStockStatus({ stockStatus: 'low', trackStock: true }).key, 'low');
  assert.equal(describeStockStatus({ stockStatus: 'out_of_stock', trackStock: true }).key, 'out_of_stock');
  assert.equal(describeStockStatus({ stockStatus: 'non_stock', isService: true }).label, 'Service');
  assert.equal(describeStockStatus({ stockStatus: 'non_stock', trackStock: false }).label, 'Not tracked');
});

// ---- Pagination -----------------------------------------------------------

test('buildPageInfo derives window, page numbers, and nav availability', () => {
  const first = buildPageInfo({ total: 130, limit: 50, offset: 0 });
  assert.deepEqual(
    { page: first.page, pageCount: first.pageCount, from: first.from, to: first.to, hasPrev: first.hasPrev, hasNext: first.hasNext },
    { page: 1, pageCount: 3, from: 1, to: 50, hasPrev: false, hasNext: true },
  );
  const last = buildPageInfo({ total: 130, limit: 50, offset: 100 });
  assert.deepEqual(
    { page: last.page, from: last.from, to: last.to, hasPrev: last.hasPrev, hasNext: last.hasNext },
    { page: 3, from: 101, to: 130, hasPrev: true, hasNext: false },
  );
  const empty = buildPageInfo({ total: 0, limit: 50, offset: 0 });
  assert.deepEqual({ page: empty.page, pageCount: empty.pageCount, from: empty.from, to: empty.to }, { page: 0, pageCount: 0, from: 0, to: 0 });
});

// ---- List params ----------------------------------------------------------

test('buildItemListParams omits empty filters and sends explicit numeric ids', () => {
  const params = buildItemListParams(
    { ...emptyItemFilters, search: ' cable ', brandId: '4', stockStatus: 'low', status: 'archived' },
    { limit: 25, offset: 50 },
  );
  assert.deepEqual(params, {
    search: 'cable',
    brandId: 4,
    stockStatus: 'low',
    status: 'archived',
    limit: 25,
    offset: 50,
  });
});

test('hasActiveItemFilters ignores the default active status', () => {
  assert.equal(hasActiveItemFilters({ ...emptyItemFilters }), false);
  assert.equal(hasActiveItemFilters({ ...emptyItemFilters, brandId: '3' }), true);
  assert.equal(hasActiveItemFilters({ ...emptyItemFilters, status: 'all' }), true);
});

// ---- Item form validation & integer-safe conversions ----------------------

const baseItemForm = {
  name: 'USB-C Cable',
  sku: 'SKU-1',
  barcode: '',
  brandId: '',
  categoryId: '3',
  partTypeId: '',
  primarySupplierId: '',
  compatibleDeviceModelIds: [],
  description: '',
  imagePath: '',
  salePriceMajor: '15.00',
  averageCostMajor: '8.00',
  openingStock: '',
  reorderThreshold: '5',
  trackStock: true,
  isService: false,
};

test('validateItemForm converts money to integer minor units safely', () => {
  const result = validateItemForm({ ...baseItemForm, salePriceMajor: '15.99', averageCostMajor: '8.10' }, 'create');
  assert.equal(result.valid, true);
  assert.equal(result.request.salePriceMinor, 1599);
  assert.equal(result.request.averageCostMinor, 810);
  assert.equal(result.request.categoryId, 3);
});

test('validateItemForm requires name, sku, category, and valid money', () => {
  const missing = validateItemForm({ ...baseItemForm, name: '  ', sku: '', categoryId: '' }, 'create');
  assert.equal(missing.valid, false);
  assert.ok(missing.errors.name && missing.errors.sku && missing.errors.categoryId);

  const badMoney = validateItemForm({ ...baseItemForm, salePriceMajor: '1.234' }, 'create');
  assert.equal(badMoney.valid, false);
  assert.ok(badMoney.errors.salePriceMajor);
});

test('validateItemForm handles opening stock only on create', () => {
  const created = validateItemForm({ ...baseItemForm, openingStock: '12' }, 'create');
  assert.equal(created.request.openingStock, 12);

  const edited = validateItemForm({ ...baseItemForm, openingStock: '12' }, 'edit');
  assert.equal(edited.valid, true);
  assert.equal('openingStock' in edited.request, false, 'update request never carries opening stock');

  const serviceOpening = validateItemForm(
    { ...baseItemForm, isService: true, trackStock: false, openingStock: '5' },
    'create',
  );
  assert.equal(serviceOpening.valid, false);
  assert.ok(serviceOpening.errors.openingStock);
});

test('validateItemForm preserves null optional references and compatibility', () => {
  const result = validateItemForm(
    { ...baseItemForm, brandId: '', partTypeId: '', primarySupplierId: '', compatibleDeviceModelIds: [2, 5] },
    'create',
  );
  assert.equal(result.request.brandId, null);
  assert.equal(result.request.partTypeId, null);
  assert.equal(result.request.primarySupplierId, null);
  assert.deepEqual(result.request.compatibleDeviceModelIds, [2, 5]);

  const dup = validateItemForm({ ...baseItemForm, compatibleDeviceModelIds: [2, 2] }, 'create');
  assert.equal(dup.valid, false);
  assert.ok(dup.errors.compatibleDeviceModelIds);
});

test('itemDetailToFormValues maps minor units back to display strings and drops opening stock', () => {
  const values = itemDetailToFormValues({
    item: {
      name: 'Cable',
      sku: 'S1',
      barcode: null,
      brandId: 4,
      categoryId: 3,
      partTypeId: null,
      primarySupplierId: null,
      salePriceMinor: 1599,
      averageCostMinor: 810,
      reorderThreshold: 5,
      trackStock: true,
      isService: false,
      onHandQuantity: 20,
    },
    compatibleDeviceModelIds: [1, 2],
  });
  assert.equal(values.salePriceMajor, '15.99');
  assert.equal(values.averageCostMajor, '8.10');
  assert.equal(values.brandId, '4');
  assert.equal(values.openingStock, '');
  assert.deepEqual(values.compatibleDeviceModelIds, [1, 2]);
});

// ---- Submit orchestration (duplicate-submit prevention, success gating) ----

test('submitEntity prevents duplicate submission and browser saves', async () => {
  const perform = () => Promise.resolve({ ok: true });
  const blockedSaving = await submitEntity({ canPersist: true, saving: true, values: {}, validate: () => ({ valid: true, request: {} }), perform });
  assert.equal(blockedSaving.status, 'blocked');
  const blockedPreview = await submitEntity({ canPersist: false, saving: false, values: {}, validate: () => ({ valid: true, request: {} }), perform });
  assert.equal(blockedPreview.status, 'blocked');
});

test('submitEntity reports success only after a confirmed backend response', async () => {
  const record = { item: { id: 9, name: 'Cable' } };
  const ok = await submitEntity({
    canPersist: true,
    saving: false,
    values: baseItemForm,
    validate: (v) => validateItemForm(v, 'create'),
    perform: () => Promise.resolve(record),
  });
  assert.equal(ok.status, 'saved');
  assert.deepEqual(ok.record, record);
});

test('submitEntity surfaces validation errors and preserves values on failure', async () => {
  const invalid = await submitEntity({
    canPersist: true,
    saving: false,
    values: { ...baseItemForm, name: '' },
    validate: (v) => validateItemForm(v, 'create'),
    perform: () => Promise.reject(new Error('should not be called')),
  });
  assert.equal(invalid.status, 'invalid');
  assert.ok(invalid.errors.name);

  const failed = await submitEntity({
    canPersist: true,
    saving: false,
    values: baseItemForm,
    validate: (v) => validateItemForm(v, 'create'),
    perform: () => Promise.reject({ code: 'conflict', message: 'dup' }),
  });
  assert.equal(failed.status, 'error');
  assert.equal(failed.error.code, 'conflict');
});

// ---- Stock adjustment rules -----------------------------------------------

const trackedItem = { currentQuantity: 5, trackStock: true, isService: false };

test('stock adjustment accepts a valid positive increase', () => {
  const result = validateStockAdjustment({ reason: 'manual_increase', quantityDelta: '3', ...trackedItem });
  assert.equal(result.valid, true);
  assert.equal(result.request.quantityDelta, 3);
  assert.equal(result.request.reason, 'manual_increase');
});

test('stock adjustment accepts a valid negative decrease', () => {
  const result = validateStockAdjustment({ reason: 'damage', quantityDelta: '-2', ...trackedItem });
  assert.equal(result.valid, true);
  assert.equal(result.request.quantityDelta, -2);
});

test('stock adjustment rejects zero, wrong sign, and negative results', () => {
  assert.equal(validateStockAdjustment({ reason: 'correction', quantityDelta: '0', ...trackedItem }).valid, false);
  assert.equal(validateStockAdjustment({ reason: 'manual_increase', quantityDelta: '-1', ...trackedItem }).valid, false);
  assert.equal(validateStockAdjustment({ reason: 'manual_decrease', quantityDelta: '1', ...trackedItem }).valid, false);
  const negative = validateStockAdjustment({ reason: 'manual_decrease', quantityDelta: '-10', ...trackedItem });
  assert.equal(negative.valid, false);
  assert.ok(negative.errors.quantityDelta);
});

test('correction allows either sign', () => {
  assert.equal(validateStockAdjustment({ reason: 'correction', quantityDelta: '4', ...trackedItem }).valid, true);
  assert.equal(validateStockAdjustment({ reason: 'correction', quantityDelta: '-1', ...trackedItem }).valid, true);
});

test('stock adjustment blocks service and untracked items', () => {
  const service = validateStockAdjustment({ reason: 'manual_increase', quantityDelta: '1', currentQuantity: 5, trackStock: false, isService: true });
  assert.equal(service.valid, false);
  assert.ok(service.errors.item);
  const untracked = validateStockAdjustment({ reason: 'manual_increase', quantityDelta: '1', currentQuantity: 5, trackStock: false, isService: false });
  assert.equal(untracked.valid, false);
});

test('previewResultingQuantity applies a signed delta', () => {
  assert.equal(previewResultingQuantity(5, '3'), 8);
  assert.equal(previewResultingQuantity(5, '-2'), 3);
  assert.equal(previewResultingQuantity(5, 'x'), null);
});

test('every adjustment reason declares a sign rule', () => {
  const values = ADJUSTMENT_REASONS.map((r) => r.value);
  assert.deepEqual(values, ['manual_increase', 'manual_decrease', 'correction', 'damage', 'internal_use']);
});

// ---- Reference-data forms -------------------------------------------------

test('validateReferenceName trims and requires a name', () => {
  assert.deepEqual(validateReferenceName({ name: '  Samsung ' }), { valid: true, errors: {}, request: { name: 'Samsung' } });
  assert.equal(validateReferenceName({ name: '   ' }).valid, false);
});

test('validateDeviceModelForm requires an explicit brand id', () => {
  const missingBrand = validateDeviceModelForm({ name: 'Galaxy', brandId: '' });
  assert.equal(missingBrand.valid, false);
  assert.ok(missingBrand.errors.brandId);
  const ok = validateDeviceModelForm({ name: 'Galaxy A10', brandId: '4', modelCode: ' SM-A105 ' });
  assert.deepEqual(ok.request, { brandId: 4, name: 'Galaxy A10', modelCode: 'SM-A105' });
});

test('validateSupplierForm keeps optional contact fields null when blank', () => {
  const ok = validateSupplierForm({ name: 'Acme', phone: ' 0300 ', email: '', address: '', notes: 'preferred' });
  assert.deepEqual(ok.request, { name: 'Acme', phone: '0300', email: null, address: null, notes: 'preferred' });
  assert.equal(validateSupplierForm({ name: '' }).valid, false);
});
