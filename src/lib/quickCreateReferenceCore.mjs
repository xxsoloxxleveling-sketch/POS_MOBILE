// Pure, dependency-free core for inline reference-data quick-create.
//
// This module holds every piece of quick-create logic that can be unit-tested
// under `node --test` without a DOM or React: the per-kind configuration (labels,
// client key, target item-form field, validator), the select-option/empty-state
// builders, the "select the newly created record" reducers, brand preselection
// for device models, and the small focus/escape helpers the dialog relies on.
//
// It never calls `invoke` itself. Persistence goes through the injected typed
// inventory client, which already refuses to invoke in browser preview and maps
// every backend error to a safe ClientError.

import {
  parseNonNegativeInt,
  validateDeviceModelForm,
  validateReferenceName,
  validateSupplierForm,
} from './inventoryClientCore.mjs';

/**
 * Sentinel option value used to represent the "+ Create …" action inside a
 * native select. Selecting it never becomes a stored foreign key; the item form
 * intercepts it to open the quick-create dialog.
 */
export const QUICK_CREATE_OPTION_VALUE = '__quick_create__';

/** The reference kinds that support inline quick-create, in display order. */
export const QUICK_CREATE_KINDS = Object.freeze([
  'categories',
  'brands',
  'partTypes',
  'suppliers',
  'deviceModels',
]);

/**
 * Per-kind quick-create configuration. `clientKey` selects the typed inventory
 * client family; `formField` is the item-form field the created id is written to
 * (`isMulti` appends to a list instead of replacing). `validate` is the existing
 * pure validator that produces the exact backend request shape — labels are never
 * used directly as foreign keys.
 */
export const QUICK_CREATE_CONFIG = Object.freeze({
  categories: {
    clientKey: 'categories',
    singular: 'category',
    formField: 'categoryId',
    optional: false,
    isMulti: false,
    hasBrand: false,
    dialogTitle: 'Create category',
    createActionLabel: '+ Create category',
    emptyStateLabel: 'No categories yet — Create category',
    selectLabel: 'Select a category',
    noneLabel: null,
    validate: validateReferenceName,
    textFields: [{ name: 'name', label: 'Name', required: true }],
  },
  brands: {
    clientKey: 'brands',
    singular: 'brand',
    formField: 'brandId',
    optional: true,
    isMulti: false,
    hasBrand: false,
    dialogTitle: 'Create brand',
    createActionLabel: '+ Create brand',
    emptyStateLabel: 'No brands yet — Create brand',
    selectLabel: 'Select a brand',
    noneLabel: 'No brand',
    validate: validateReferenceName,
    textFields: [{ name: 'name', label: 'Name', required: true }],
  },
  partTypes: {
    clientKey: 'partTypes',
    singular: 'part type',
    formField: 'partTypeId',
    optional: true,
    isMulti: false,
    hasBrand: false,
    dialogTitle: 'Create part type',
    createActionLabel: '+ Create part type',
    emptyStateLabel: 'No part types yet — Create part type',
    selectLabel: 'Select a part type',
    noneLabel: 'No part type',
    validate: validateReferenceName,
    textFields: [{ name: 'name', label: 'Name', required: true }],
  },
  suppliers: {
    clientKey: 'suppliers',
    singular: 'supplier',
    formField: 'primarySupplierId',
    optional: true,
    isMulti: false,
    hasBrand: false,
    dialogTitle: 'Create supplier',
    createActionLabel: '+ Create supplier',
    emptyStateLabel: 'No suppliers yet — Create supplier',
    selectLabel: 'Select a supplier',
    noneLabel: 'No supplier',
    validate: validateSupplierForm,
    textFields: [
      { name: 'name', label: 'Name', required: true },
      { name: 'phone', label: 'Phone (optional)', required: false },
      { name: 'email', label: 'Email (optional)', required: false },
      { name: 'address', label: 'Address (optional)', required: false },
      { name: 'notes', label: 'Notes (optional)', required: false },
    ],
  },
  deviceModels: {
    clientKey: 'deviceModels',
    singular: 'device model',
    formField: 'compatibleDeviceModelIds',
    optional: true,
    isMulti: true,
    hasBrand: true,
    dialogTitle: 'Create device model',
    createActionLabel: '+ Create device model',
    emptyStateLabel: 'No device models yet — Create device model',
    selectLabel: 'Select a device model',
    noneLabel: null,
    validate: validateDeviceModelForm,
    textFields: [
      { name: 'name', label: 'Model name', required: true },
      { name: 'modelCode', label: 'Model code (optional)', required: false },
    ],
  },
});

/** Look up a quick-create config, throwing on an unknown kind. */
export const quickCreateConfig = (kind) => {
  const config = QUICK_CREATE_CONFIG[kind];
  if (!config) {
    throw new Error(`Unknown quick-create kind: ${kind}`);
  }
  return config;
};

/**
 * Build the `{ value, label }` option list for a reference select, always
 * appending the "+ Create …" action so the dropdown is never blank and creation
 * is always reachable — even when the collection is empty.
 */
export const buildReferenceSelectOptions = (options, kind) => {
  const config = quickCreateConfig(kind);
  const base = Array.isArray(options) ? options : [];
  return [...base, { value: QUICK_CREATE_OPTION_VALUE, label: config.createActionLabel }];
};

/**
 * Resolve the placeholder (empty-value option) text for a reference select.
 * Empty collections surface the actionable empty state; otherwise optional
 * selects offer a "No …" clear option and required selects prompt a choice.
 */
export const referencePlaceholder = (kind, { isEmpty = false } = {}) => {
  const config = quickCreateConfig(kind);
  if (isEmpty) {
    return config.emptyStateLabel;
  }
  return config.optional ? config.noneLabel : config.selectLabel;
};

/** True when the value emitted by a reference select is the create action. */
export const isQuickCreateSelection = (value) => value === QUICK_CREATE_OPTION_VALUE;

/**
 * Return item-form values with the newly created reference selected, preserving
 * every other field. For single-value references the id replaces the field; for
 * the multi-value compatible-device-model list the id is appended without
 * dropping any existing selection (and without duplicating).
 */
export const applyCreatedReferenceToForm = (values, kind, record) => {
  const config = quickCreateConfig(kind);
  const id = record?.id;
  if (id === null || id === undefined) {
    return values;
  }
  if (config.isMulti) {
    const existing = Array.isArray(values?.[config.formField]) ? values[config.formField] : [];
    if (existing.includes(id)) {
      return values;
    }
    return { ...values, [config.formField]: [...existing, id] };
  }
  return { ...values, [config.formField]: String(id) };
};

/**
 * Seed the empty text-field values for a kind's quick-create form (brand is
 * handled separately for device models).
 */
export const seedQuickCreateValues = (kind) => {
  const config = quickCreateConfig(kind);
  const seed = {};
  for (const field of config.textFields) {
    seed[field.name] = '';
  }
  return seed;
};

/**
 * Resolve the brand a device-model quick-create should preselect from the parent
 * item form. A valid positive brand id is preselected; anything else yields an
 * empty selection so the user must choose or create a brand.
 */
export const resolveDeviceModelInitialBrand = (itemFormBrandId) => {
  const parsed = parseNonNegativeInt(itemFormBrandId);
  return parsed && parsed > 0 ? String(parsed) : '';
};

/**
 * Merge quick-created reference records into an existing `{ value, label }`
 * option list so the new record is immediately selectable before a full reload
 * completes. De-duplicates by value.
 */
export const mergeReferenceOption = (options, record) => {
  const base = Array.isArray(options) ? options : [];
  if (!record || record.id === null || record.id === undefined) {
    return base;
  }
  const value = String(record.id);
  if (base.some((option) => String(option.value) === value)) {
    return base;
  }
  return [...base, { value, label: String(record.name ?? '') }];
};

/** Merge a quick-created device model into an existing device-model list. */
export const mergeDeviceModel = (models, record) => {
  const base = Array.isArray(models) ? models : [];
  if (!record || record.id === null || record.id === undefined) {
    return base;
  }
  if (base.some((model) => model.id === record.id)) {
    return base;
  }
  return [...base, record];
};

/**
 * Decide how a dialog should handle a key event. Escape closes only this dialog
 * (`stop` prevents the parent drawer's own Escape handler from firing) unless a
 * nested dialog is open, in which case the nested dialog handles it first.
 */
export const resolveDialogEscape = ({ key, hasNestedOpen = false } = {}) => {
  if (key !== 'Escape') {
    return { handled: false, close: false, stop: false };
  }
  if (hasNestedOpen) {
    return { handled: false, close: false, stop: false, delegateToNested: true };
  }
  return { handled: true, close: true, stop: true };
};

/**
 * Build a focus-restore callback that returns focus to the element that opened a
 * dialog (the originating "+ Create …" select/button). Safe when the element is
 * missing or not focusable.
 */
export const makeFocusRestorer = (element) => () => {
  if (element && typeof element.focus === 'function') {
    element.focus();
  }
};

/**
 * Orchestrate a quick-create submit: block duplicate submits and browser-preview
 * saves (never a false success), validate, then persist through the injected
 * client and return the confirmed record only after the backend resolves. On any
 * failure the caller keeps the dialog open with the entered values.
 */
export const submitQuickCreate = async ({ canPersist, saving, values, kind, client }) => {
  if (saving) {
    return { status: 'blocked', reason: 'saving' };
  }
  if (!canPersist) {
    return { status: 'blocked', reason: 'not_persistable' };
  }
  const config = quickCreateConfig(kind);
  const validation = config.validate(values);
  if (!validation.valid) {
    return { status: 'invalid', errors: validation.errors };
  }
  try {
    const record = await client[config.clientKey].create(validation.request);
    return { status: 'saved', record };
  } catch (error) {
    return { status: 'error', error };
  }
};
