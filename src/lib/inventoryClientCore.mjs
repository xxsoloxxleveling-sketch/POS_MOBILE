// Pure, dependency-free core for the inventory feature.
//
// Everything here is unit-testable under `node --test` without a DOM, React, or
// `@tauri-apps/api`: the backend command-name map, the injectable client factory
// (which performs NO invoke in browser preview and maps every backend error to a
// safe ClientError), integer-safe form validation and conversions, currency
// formatting, margin and stock-status derivation, and pagination math. The typed
// `inventoryClient.ts` wrapper is the only place that actually calls `invoke`.
//
// Money is integer minor units end to end. Conversions reuse the same
// string-decomposition helpers as store settings — never `parseFloat(x) * 100` —
// so no floating-point rounding error can reach a persisted value.

import { majorToMinor, minorToMajor } from './storeSettingsFormCore.mjs';

/** Backend command names. Centralized so no component hardcodes a string. */
export const INVENTORY_COMMANDS = Object.freeze({
  // Simple reference data (brands, categories, part types share a shape).
  listBrands: 'list_brands',
  getBrand: 'get_brand',
  createBrand: 'create_brand',
  updateBrand: 'update_brand',
  deactivateBrand: 'deactivate_brand',
  reactivateBrand: 'reactivate_brand',
  listCategories: 'list_categories',
  getCategory: 'get_category',
  createCategory: 'create_category',
  updateCategory: 'update_category',
  deactivateCategory: 'deactivate_category',
  reactivateCategory: 'reactivate_category',
  listPartTypes: 'list_part_types',
  getPartType: 'get_part_type',
  createPartType: 'create_part_type',
  updatePartType: 'update_part_type',
  deactivatePartType: 'deactivate_part_type',
  reactivatePartType: 'reactivate_part_type',
  // Device models (brand-scoped).
  listDeviceModels: 'list_device_models',
  getDeviceModel: 'get_device_model',
  createDeviceModel: 'create_device_model',
  updateDeviceModel: 'update_device_model',
  deactivateDeviceModel: 'deactivate_device_model',
  reactivateDeviceModel: 'reactivate_device_model',
  // Suppliers.
  listSuppliers: 'list_suppliers',
  getSupplier: 'get_supplier',
  createSupplier: 'create_supplier',
  updateSupplier: 'update_supplier',
  deactivateSupplier: 'deactivate_supplier',
  reactivateSupplier: 'reactivate_supplier',
  // Items and stock.
  listItems: 'list_items',
  getItem: 'get_item',
  createItem: 'create_item',
  updateItem: 'update_item',
  archiveItem: 'archive_item',
  reactivateItem: 'reactivate_item',
  adjustItemStock: 'adjust_item_stock',
  listItemStockMovements: 'list_item_stock_movements',
  getInventorySummary: 'get_inventory_summary',
});

/** Page-size options offered by the inventory list. */
export const PAGE_SIZE_OPTIONS = Object.freeze([25, 50, 100]);

/** Allowed manual stock-adjustment reasons, matching the backend enum. */
export const ADJUSTMENT_REASONS = Object.freeze([
  { value: 'manual_increase', label: 'Manual increase', sign: 'positive' },
  { value: 'manual_decrease', label: 'Manual decrease', sign: 'negative' },
  { value: 'correction', label: 'Correction', sign: 'any' },
  { value: 'damage', label: 'Damage', sign: 'negative' },
  { value: 'internal_use', label: 'Internal use', sign: 'negative' },
]);

const REASON_BY_VALUE = new Map(ADJUSTMENT_REASONS.map((r) => [r.value, r]));

/**
 * Stable, frontend-safe error returned when an action is attempted outside the
 * desktop runtime. Never passes through invoke and never reports success.
 */
export const browserUnavailableError = () =>
  Object.freeze({
    code: 'unavailable',
    message: 'This action requires the desktop application.',
    recoverable: false,
  });

/**
 * Build the inventory client from injected primitives so it is fully testable.
 *
 * - `runningInsideTauri` false → browser preview: every method rejects with
 *   {@link browserUnavailableError} WITHOUT calling `invoke`. No fabricated data,
 *   no false success.
 * - Otherwise each method calls `invoke(command, args)` and, on rejection, maps
 *   the raw error through `toClientError` so only a safe code/message reaches the
 *   UI. `validation_error`, `conflict`, `not_found`, and database errors keep
 *   their backend code; unknown rejections become a generic recoverable error.
 */
export const createInventoryClient = ({ invoke, runningInsideTauri, toClientError }) => {
  const call = async (command, args) => {
    if (!runningInsideTauri) {
      throw browserUnavailableError();
    }
    try {
      return await invoke(command, args);
    } catch (error) {
      throw toClientError(error);
    }
  };

  const C = INVENTORY_COMMANDS;

  // Simple-reference command families share create/update/list/get/toggle shapes.
  const referenceFamily = (names) => ({
    list: (params) => call(names.list, { params }),
    get: (id) => call(names.get, { id }),
    create: (request) => call(names.create, { request }),
    update: (id, request) => call(names.update, { id, request }),
    deactivate: (id) => call(names.deactivate, { id }),
    reactivate: (id) => call(names.reactivate, { id }),
  });

  return {
    brands: referenceFamily({
      list: C.listBrands,
      get: C.getBrand,
      create: C.createBrand,
      update: C.updateBrand,
      deactivate: C.deactivateBrand,
      reactivate: C.reactivateBrand,
    }),
    categories: referenceFamily({
      list: C.listCategories,
      get: C.getCategory,
      create: C.createCategory,
      update: C.updateCategory,
      deactivate: C.deactivateCategory,
      reactivate: C.reactivateCategory,
    }),
    partTypes: referenceFamily({
      list: C.listPartTypes,
      get: C.getPartType,
      create: C.createPartType,
      update: C.updatePartType,
      deactivate: C.deactivatePartType,
      reactivate: C.reactivatePartType,
    }),
    deviceModels: {
      list: (params) => call(C.listDeviceModels, { params }),
      get: (id) => call(C.getDeviceModel, { id }),
      create: (request) => call(C.createDeviceModel, { request }),
      update: (id, request) => call(C.updateDeviceModel, { id, request }),
      deactivate: (id) => call(C.deactivateDeviceModel, { id }),
      reactivate: (id) => call(C.reactivateDeviceModel, { id }),
    },
    suppliers: {
      list: (params) => call(C.listSuppliers, { params }),
      get: (id) => call(C.getSupplier, { id }),
      create: (request) => call(C.createSupplier, { request }),
      update: (id, request) => call(C.updateSupplier, { id, request }),
      deactivate: (id) => call(C.deactivateSupplier, { id }),
      reactivate: (id) => call(C.reactivateSupplier, { id }),
    },
    items: {
      list: (params) => call(C.listItems, { params }),
      get: (id) => call(C.getItem, { id }),
      create: (request) => call(C.createItem, { request }),
      update: (id, request) => call(C.updateItem, { id, request }),
      archive: (id) => call(C.archiveItem, { id }),
      reactivate: (id) => call(C.reactivateItem, { id }),
      adjustStock: (request) => call(C.adjustItemStock, { request }),
      listMovements: (itemId, params) => call(C.listItemStockMovements, { itemId, params }),
      summary: () => call(C.getInventorySummary),
    },
  };
};

// ---- Reference label resolution -------------------------------------------

/**
 * Resolve a reference id (category, part type, …) to its human-readable label
 * using already-loaded `{ value, label }` options. Ids are compared as strings
 * so numeric ids and string option values match.
 *
 * - `id` null/undefined → `unassigned` (a legitimately empty optional reference).
 * - id present but not in the active options (missing, inactive, or deleted) →
 *   `fallback`.
 * The raw internal id is never returned as the user-facing value.
 */
export const resolveReferenceLabel = (
  options,
  id,
  { fallback = 'Unknown', unassigned = 'Not assigned' } = {},
) => {
  if (id === null || id === undefined || id === '') {
    return unassigned;
  }
  const key = String(id);
  const match = Array.isArray(options)
    ? options.find((option) => String(option?.value) === key)
    : undefined;
  return match ? match.label : fallback;
};

// ---- Numeric parsing helpers ---------------------------------------------

/** Parse a plain non-negative integer string (no sign, no decimals), or null. */
export const parseNonNegativeInt = (raw) => {
  if (typeof raw === 'number' && Number.isInteger(raw) && raw >= 0) {
    return raw;
  }
  if (typeof raw !== 'string') {
    return null;
  }
  const trimmed = raw.trim();
  if (!/^\d+$/.test(trimmed)) {
    return null;
  }
  return Number.parseInt(trimmed, 10);
};

/** Parse a signed integer string (optional leading `-`), or null. */
export const parseSignedInt = (raw) => {
  if (typeof raw === 'number' && Number.isInteger(raw)) {
    return raw;
  }
  if (typeof raw !== 'string') {
    return null;
  }
  const trimmed = raw.trim();
  if (!/^-?\d+$/.test(trimmed)) {
    return null;
  }
  return Number.parseInt(trimmed, 10);
};

/** Parse an optional positive reference id from a select value ('' → null). */
export const parseOptionalId = (raw) => {
  if (raw == null || raw === '') {
    return { ok: true, value: null };
  }
  const parsed = parseNonNegativeInt(raw);
  if (parsed === null || parsed <= 0) {
    return { ok: false, value: null };
  }
  return { ok: true, value: parsed };
};

// ---- Currency / margin formatting ----------------------------------------

/** Insert thousands separators into a non-negative whole-number string. */
const groupWhole = (whole) => whole.replace(/\B(?=(\d{3})+(?!\d))/g, ',');

/**
 * Format integer minor units into a display string using the store currency.
 * Integer-safe (decomposes via `minorToMajor`); handles negatives for margins.
 * When `currencyCode` is provided it is prefixed, e.g. `PKR 1,500.00`.
 */
export const formatMinorUnits = (minor, currencyCode = '') => {
  if (!Number.isInteger(minor)) {
    return currencyCode ? `${currencyCode} 0.00` : '0.00';
  }
  const negative = minor < 0;
  const major = minorToMajor(Math.abs(minor)) ?? '0.00';
  const [whole, fraction] = major.split('.');
  const grouped = `${groupWhole(whole)}.${fraction}`;
  const signed = negative ? `-${grouped}` : grouped;
  return currencyCode ? `${currencyCode} ${signed}` : signed;
};

/**
 * Compute a margin from confirmed integer minor units. The amount is exact;
 * the percentage is a display-only figure rounded to one decimal, and null when
 * average cost is zero (undefined margin percentage).
 */
export const computeMargin = (salePriceMinor, averageCostMinor) => {
  const amountMinor = salePriceMinor - averageCostMinor;
  if (!Number.isInteger(averageCostMinor) || averageCostMinor <= 0) {
    return { amountMinor, percent: null };
  }
  // Round to one decimal without a float multiply on persisted values.
  const percent = Math.round((amountMinor * 1000) / averageCostMinor) / 10;
  return { amountMinor, percent };
};

/** Format a margin percentage (or a dash when undefined). */
export const formatMarginPercent = (percent) =>
  percent === null || percent === undefined ? '—' : `${percent.toFixed(1)}%`;

// ---- Stock status ---------------------------------------------------------

/**
 * Describe an item's stock status for display. Distinguishes Service from
 * Not-tracked (the backend collapses both to `non_stock`) using the item flags,
 * and never relies on color alone — every status carries an explicit label.
 */
export const describeStockStatus = (row) => {
  if (row?.isService) {
    return { key: 'service', label: 'Service', tone: 'neutral' };
  }
  if (row && row.trackStock === false) {
    return { key: 'not_tracked', label: 'Not tracked', tone: 'neutral' };
  }
  switch (row?.stockStatus) {
    case 'healthy':
      return { key: 'healthy', label: 'Healthy', tone: 'success' };
    case 'low':
      return { key: 'low', label: 'Low stock', tone: 'warning' };
    case 'out_of_stock':
      return { key: 'out_of_stock', label: 'Out of stock', tone: 'danger' };
    default:
      return { key: 'unknown', label: 'Unknown', tone: 'neutral' };
  }
};

// ---- Pagination -----------------------------------------------------------

/**
 * Derive page navigation info from a backend page envelope. `limit` is the
 * clamped page size the backend actually used.
 */
export const buildPageInfo = ({ total, limit, offset }) => {
  const size = Number.isInteger(limit) && limit > 0 ? limit : PAGE_SIZE_OPTIONS[1];
  const safeTotal = Number.isInteger(total) && total > 0 ? total : 0;
  const safeOffset = Number.isInteger(offset) && offset > 0 ? offset : 0;
  const pageCount = safeTotal === 0 ? 0 : Math.ceil(safeTotal / size);
  const page = safeTotal === 0 ? 0 : Math.floor(safeOffset / size) + 1;
  const from = safeTotal === 0 ? 0 : safeOffset + 1;
  const to = Math.min(safeOffset + size, safeTotal);
  return {
    page,
    pageCount,
    from,
    to,
    total: safeTotal,
    hasPrev: safeOffset > 0,
    hasNext: safeOffset + size < safeTotal,
  };
};

// ---- Inventory list params ------------------------------------------------

/** Default, empty filter state for the inventory list. */
export const emptyItemFilters = Object.freeze({
  search: '',
  brandId: '',
  categoryId: '',
  partTypeId: '',
  supplierId: '',
  stockStatus: '',
  status: 'active',
});

/** True when any filter (beyond the default active status) is set. */
export const hasActiveItemFilters = (filters) =>
  Boolean(
    filters.search?.trim() ||
      filters.brandId ||
      filters.categoryId ||
      filters.partTypeId ||
      filters.supplierId ||
      filters.stockStatus ||
      (filters.status && filters.status !== 'active'),
  );

/**
 * Build the backend `ItemListParams` from UI filter state and a page window.
 * Omits empty values so the backend applies its own defaults; ids are sent as
 * explicit numbers, never inferred from labels.
 */
export const buildItemListParams = (filters, { limit, offset }) => {
  const params = {};
  const search = filters.search?.trim();
  if (search) {
    params.search = search;
  }
  const brandId = parseNonNegativeInt(filters.brandId);
  if (brandId) {
    params.brandId = brandId;
  }
  const categoryId = parseNonNegativeInt(filters.categoryId);
  if (categoryId) {
    params.categoryId = categoryId;
  }
  const partTypeId = parseNonNegativeInt(filters.partTypeId);
  if (partTypeId) {
    params.partTypeId = partTypeId;
  }
  const supplierId = parseNonNegativeInt(filters.supplierId);
  if (supplierId) {
    params.supplierId = supplierId;
  }
  if (filters.stockStatus) {
    params.stockStatus = filters.stockStatus;
  }
  if (filters.status) {
    params.status = filters.status;
  }
  if (Number.isInteger(limit)) {
    params.limit = limit;
  }
  if (Number.isInteger(offset)) {
    params.offset = offset;
  }
  return params;
};

// ---- Item form ------------------------------------------------------------

/** Blank item-form display values. */
export const emptyItemFormValues = Object.freeze({
  name: '',
  sku: '',
  barcode: '',
  brandId: '',
  categoryId: '',
  partTypeId: '',
  primarySupplierId: '',
  compatibleDeviceModelIds: [],
  description: '',
  imagePath: '',
  salePriceMajor: '',
  averageCostMajor: '',
  openingStock: '',
  reorderThreshold: '0',
  trackStock: true,
  isService: false,
});

/** Map a confirmed item detail into editable form display values. */
export const itemDetailToFormValues = (detail) => {
  const item = detail?.item ?? detail ?? {};
  return {
    name: String(item.name ?? ''),
    sku: String(item.sku ?? ''),
    barcode: item.barcode == null ? '' : String(item.barcode),
    brandId: item.brandId == null ? '' : String(item.brandId),
    categoryId: item.categoryId == null ? '' : String(item.categoryId),
    partTypeId: item.partTypeId == null ? '' : String(item.partTypeId),
    primarySupplierId: item.primarySupplierId == null ? '' : String(item.primarySupplierId),
    compatibleDeviceModelIds: Array.isArray(detail?.compatibleDeviceModelIds)
      ? [...detail.compatibleDeviceModelIds]
      : [],
    description: item.description == null ? '' : String(item.description),
    imagePath: item.imagePath == null ? '' : String(item.imagePath),
    salePriceMajor: minorToMajor(Number(item.salePriceMinor ?? 0)) ?? '0.00',
    averageCostMajor: minorToMajor(Number(item.averageCostMinor ?? 0)) ?? '0.00',
    // Opening stock exists only during create; never seeded from an existing item.
    openingStock: '',
    reorderThreshold: String(item.reorderThreshold ?? 0),
    trackStock: item.trackStock !== false,
    isService: item.isService === true,
  };
};

/**
 * Validate item-form display values and build the backend request. `mode` is
 * 'create' or 'edit'; opening stock is only read (and only allowed) on create.
 * Integer money is computed here from strings, never with a float multiply.
 */
export const validateItemForm = (values, mode = 'create') => {
  const errors = {};

  const name = String(values?.name ?? '').trim();
  if (name === '') {
    errors.name = 'Item name is required.';
  }

  const sku = String(values?.sku ?? '').trim();
  if (sku === '') {
    errors.sku = 'SKU is required.';
  }

  const categoryId = parseNonNegativeInt(values?.categoryId);
  if (!categoryId) {
    errors.categoryId = 'Category is required.';
  }

  const brand = parseOptionalId(values?.brandId);
  if (!brand.ok) {
    errors.brandId = 'Select a valid brand.';
  }
  const partType = parseOptionalId(values?.partTypeId);
  if (!partType.ok) {
    errors.partTypeId = 'Select a valid part type.';
  }
  const supplier = parseOptionalId(values?.primarySupplierId);
  if (!supplier.ok) {
    errors.primarySupplierId = 'Select a valid supplier.';
  }

  const salePriceMinor = majorToMinor(values?.salePriceMajor);
  if (salePriceMinor === null) {
    errors.salePriceMajor = 'Enter a sale price with up to two decimals.';
  }
  const averageCostMinor = majorToMinor(values?.averageCostMajor);
  if (averageCostMinor === null) {
    errors.averageCostMajor = 'Enter an average cost with up to two decimals.';
  }

  const reorderThreshold = parseNonNegativeInt(values?.reorderThreshold);
  if (reorderThreshold === null) {
    errors.reorderThreshold = 'Reorder threshold must be zero or a whole number.';
  }

  const isService = values?.isService === true;
  const trackStock = values?.trackStock !== false;

  const compatibleDeviceModelIds = Array.isArray(values?.compatibleDeviceModelIds)
    ? values.compatibleDeviceModelIds.map((id) => Number(id)).filter((id) => Number.isInteger(id) && id > 0)
    : [];
  const uniqueCompat = [...new Set(compatibleDeviceModelIds)];
  if (uniqueCompat.length !== compatibleDeviceModelIds.length) {
    errors.compatibleDeviceModelIds = 'Duplicate compatible models are not allowed.';
  }

  let openingStock = 0;
  if (mode === 'create') {
    const rawOpening = String(values?.openingStock ?? '').trim();
    if (rawOpening !== '') {
      const parsed = parseNonNegativeInt(rawOpening);
      if (parsed === null) {
        errors.openingStock = 'Opening stock must be zero or a whole number.';
      } else {
        openingStock = parsed;
      }
    }
    if (openingStock !== 0 && (isService || !trackStock)) {
      errors.openingStock = 'Opening stock applies only to tracked, non-service items.';
    }
  }

  if (Object.keys(errors).length > 0) {
    return { valid: false, errors };
  }

  const request = {
    sku,
    barcode: emptyToNull(values?.barcode),
    name,
    brandId: brand.value,
    categoryId,
    partTypeId: partType.value,
    primarySupplierId: supplier.value,
    description: emptyToNull(values?.description),
    imagePath: emptyToNull(values?.imagePath),
    salePriceMinor,
    averageCostMinor,
    reorderThreshold,
    trackStock,
    isService,
    compatibleDeviceModelIds: uniqueCompat,
  };
  if (mode === 'create') {
    request.openingStock = openingStock;
  }

  return { valid: true, errors: {}, request };
};

const emptyToNull = (raw) => {
  const trimmed = String(raw ?? '').trim();
  return trimmed === '' ? null : trimmed;
};

// ---- Stock adjustment form ------------------------------------------------

/**
 * Validate a manual stock adjustment against the same rules the backend
 * enforces, so the UI blocks impossible submissions before any invoke:
 * tracked/non-service only, non-zero delta, sign matching the reason, and a
 * non-negative resulting balance.
 */
export const validateStockAdjustment = ({
  reason,
  quantityDelta,
  currentQuantity,
  trackStock,
  isService,
  note,
}) => {
  const errors = {};

  if (isService === true || trackStock === false) {
    return {
      valid: false,
      errors: { item: 'Service and untracked items cannot be adjusted.' },
    };
  }

  const reasonMeta = REASON_BY_VALUE.get(reason);
  if (!reasonMeta) {
    errors.reason = 'Select an adjustment reason.';
  }

  const delta = parseSignedInt(quantityDelta);
  if (delta === null) {
    errors.quantityDelta = 'Enter a whole-number quantity.';
  } else if (delta === 0) {
    errors.quantityDelta = 'Quantity cannot be zero.';
  } else if (reasonMeta) {
    if (reasonMeta.sign === 'positive' && delta < 0) {
      errors.quantityDelta = 'This reason requires a positive quantity.';
    } else if (reasonMeta.sign === 'negative' && delta > 0) {
      errors.quantityDelta = 'This reason requires a negative quantity.';
    }
  }

  if (delta !== null && !errors.quantityDelta && Number.isInteger(currentQuantity)) {
    if (currentQuantity + delta < 0) {
      errors.quantityDelta = 'Resulting stock cannot be negative.';
    }
  }

  if (Object.keys(errors).length > 0) {
    return { valid: false, errors };
  }

  return {
    valid: true,
    errors: {},
    request: {
      itemId: undefined, // filled by the caller with the confirmed item id
      quantityDelta: delta,
      reason,
      note: emptyToNull(note),
    },
  };
};

/** Compute the resulting quantity preview for a signed delta string. */
export const previewResultingQuantity = (currentQuantity, quantityDelta) => {
  const delta = parseSignedInt(quantityDelta);
  if (delta === null || !Number.isInteger(currentQuantity)) {
    return null;
  }
  return currentQuantity + delta;
};

// ---- Reference-data forms -------------------------------------------------

/** Validate a simple name-only reference record (brand/category/part type). */
export const validateReferenceName = (values) => {
  const name = String(values?.name ?? '').trim();
  if (name === '') {
    return { valid: false, errors: { name: 'Name is required.' } };
  }
  return { valid: true, errors: {}, request: { name } };
};

/** Validate a device-model form: brand is required and explicit. */
export const validateDeviceModelForm = (values) => {
  const errors = {};
  const name = String(values?.name ?? '').trim();
  if (name === '') {
    errors.name = 'Model name is required.';
  }
  const brandId = parseNonNegativeInt(values?.brandId);
  if (!brandId) {
    errors.brandId = 'Brand is required.';
  }
  if (Object.keys(errors).length > 0) {
    return { valid: false, errors };
  }
  return {
    valid: true,
    errors: {},
    request: { brandId, name, modelCode: emptyToNull(values?.modelCode) },
  };
};

/** Validate a supplier form: name required, contact fields optional. */
export const validateSupplierForm = (values) => {
  const name = String(values?.name ?? '').trim();
  if (name === '') {
    return { valid: false, errors: { name: 'Supplier name is required.' } };
  }
  return {
    valid: true,
    errors: {},
    request: {
      name,
      phone: emptyToNull(values?.phone),
      email: emptyToNull(values?.email),
      address: emptyToNull(values?.address),
      notes: emptyToNull(values?.notes),
    },
  };
};

// ---- Submit orchestrators -------------------------------------------------

/**
 * Orchestrate a create/update submit around an injected `perform` function.
 * Guards against duplicate submission (`saving`), never reports success in
 * browser preview (`canPersist` false), runs the validator, and reports the
 * confirmed backend record only after it resolves — leaving `values` for the
 * caller to preserve on failure.
 */
export const submitEntity = async ({ canPersist, saving, values, validate, perform }) => {
  if (saving) {
    return { status: 'blocked', reason: 'saving' };
  }
  if (!canPersist) {
    return { status: 'blocked', reason: 'not_persistable' };
  }
  const validation = validate(values);
  if (!validation.valid) {
    return { status: 'invalid', errors: validation.errors };
  }
  try {
    const record = await perform(validation.request);
    return { status: 'saved', record };
  } catch (error) {
    return { status: 'error', error };
  }
};
