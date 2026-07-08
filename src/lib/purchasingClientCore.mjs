import { majorToMinor } from './storeSettingsFormCore.mjs';
import { browserUnavailableError, parseNonNegativeInt } from './inventoryClientCore.mjs';

export const PURCHASING_COMMANDS = Object.freeze({
  listPurchases: 'list_purchases',
  getPurchase: 'get_purchase',
  createPurchase: 'create_purchase',
  updatePurchase: 'update_purchase',
  cancelPurchase: 'cancel_purchase',
  receivePurchase: 'receive_purchase',
});

export const PURCHASE_PAGE_SIZE_OPTIONS = Object.freeze([25, 50, 100]);

export const emptyPurchaseFilters = Object.freeze({
  search: '',
  supplierId: '',
  status: '',
});

export const createPurchasingClient = ({ invoke, runningInsideTauri, toClientError }) => {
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
  const C = PURCHASING_COMMANDS;
  return {
    list: (params) => call(C.listPurchases, { params }),
    get: (id) => call(C.getPurchase, { id }),
    create: (request) => call(C.createPurchase, { request }),
    update: (id, request) => call(C.updatePurchase, { id, request }),
    cancel: (id) => call(C.cancelPurchase, { id }),
    receive: (id) => call(C.receivePurchase, { id }),
  };
};

export const validatePurchaseDate = (value) => {
  const date = String(value ?? '').trim();
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(date);
  if (!match) {
    return null;
  }
  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  if (year <= 0 || month < 1 || month > 12) {
    return null;
  }
  const max = [31, isLeapYear(year) ? 29 : 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31][month - 1];
  return day >= 1 && day <= max ? date : null;
};

const isLeapYear = (year) => (year % 4 === 0 && year % 100 !== 0) || year % 400 === 0;

export const lineTotalMinor = (quantity, unitCostMinor) => {
  if (!Number.isSafeInteger(quantity) || !Number.isSafeInteger(unitCostMinor)) {
    return null;
  }
  if (quantity <= 0 || unitCostMinor < 0) {
    return null;
  }
  const total = quantity * unitCostMinor;
  return Number.isSafeInteger(total) ? total : null;
};

export const purchaseTotalMinor = (lines) => {
  let total = 0;
  for (const line of lines) {
    const lineTotal = lineTotalMinor(line.quantity, line.unitCostMinor);
    if (lineTotal == null || !Number.isSafeInteger(total + lineTotal)) {
      return null;
    }
    total += lineTotal;
  }
  return total;
};

export const validatePurchaseForm = (values) => {
  const errors = {};
  const supplierId = parseNonNegativeInt(values?.supplierId);
  if (!supplierId || supplierId <= 0) {
    errors.supplierId = 'Select a supplier.';
  }
  const purchaseDate = validatePurchaseDate(values?.purchaseDate);
  if (!purchaseDate) {
    errors.purchaseDate = 'Use YYYY-MM-DD.';
  }

  const seenItems = new Set();
  const requestLines = [];
  const lineErrors = [];
  const lines = Array.isArray(values?.lines) ? values.lines : [];
  if (lines.length === 0) {
    errors.lines = 'Add at least one item.';
  }

  for (const [index, line] of lines.entries()) {
    const itemId = parseNonNegativeInt(line?.itemId);
    const quantity = parseNonNegativeInt(line?.quantity);
    const cost = majorToMinor(line?.unitCostMajor ?? '');
    const rowErrors = {};
    if (!itemId || itemId <= 0) {
      rowErrors.itemId = 'Select an item.';
    } else if (seenItems.has(itemId)) {
      rowErrors.itemId = 'Item already exists on this purchase.';
    } else {
      seenItems.add(itemId);
    }
    if (!quantity || quantity <= 0) {
      rowErrors.quantity = 'Quantity must be positive.';
    }
    if (cost == null || cost < 0) {
      rowErrors.unitCostMajor = 'Enter a valid cost.';
    }
    const total = quantity && cost != null ? lineTotalMinor(quantity, cost) : null;
    if (total == null) {
      rowErrors.total = 'Line total is too large.';
    }
    if (Object.keys(rowErrors).length > 0) {
      lineErrors[index] = rowErrors;
      continue;
    }
    requestLines.push({
      itemId,
      quantity,
      unitCostMinor: cost,
      notes: trimOptional(line?.notes),
    });
  }
  if (lineErrors.length > 0) {
    errors.lineErrors = lineErrors;
  }
  if (purchaseTotalMinor(requestLines) == null) {
    errors.lines = 'Purchase total is too large.';
  }

  if (Object.keys(errors).length > 0) {
    return { valid: false, errors };
  }

  return {
    valid: true,
    errors: {},
    request: {
      supplierId,
      invoiceReference: trimOptional(values?.invoiceReference),
      purchaseDate,
      notes: trimOptional(values?.notes),
      lines: requestLines,
    },
  };
};

export const buildPurchaseListParams = (filters, page = {}) => {
  const params = {};
  const search = String(filters?.search ?? '').trim();
  if (search) {
    params.search = search;
  }
  const supplierId = parseNonNegativeInt(filters?.supplierId);
  if (supplierId) {
    params.supplierId = supplierId;
  }
  if (['draft', 'received', 'cancelled'].includes(filters?.status)) {
    params.status = filters.status;
  }
  if (Number.isInteger(page.limit)) {
    params.limit = page.limit;
  }
  if (Number.isInteger(page.offset)) {
    params.offset = Math.max(0, page.offset);
  }
  return params;
};

export const purchaseEditorState = (status) => {
  const isDraft = status === 'draft';
  const isReceived = status === 'received';
  const isCancelled = status === 'cancelled';
  return {
    readOnly: isReceived || isCancelled,
    canEdit: isDraft,
    canSave: isDraft,
    canReceive: isDraft,
    canCancel: isDraft,
    statusLabel: isReceived ? 'Received' : isCancelled ? 'Cancelled' : 'Draft',
  };
};

export const purchaseDetailActionVisibility = (status) => {
  const isDraft = status === 'draft';
  return {
    showEdit: isDraft,
    showCancel: isDraft,
    showReceive: isDraft,
  };
};

export const shouldAutoSelectPurchaseRow = ({ editorMode = 'view', selectedId = null, firstRowId = null } = {}) =>
  editorMode === 'view' && selectedId == null && firstRowId != null;

export const beginCreatePurchaseEditorState = () => ({
  editorMode: 'create',
  selectedId: null,
  detail: null,
  editingId: null,
});

/**
 * @param {{ editorMode?: 'view' | 'create' | 'edit', persistedId?: number | null, persistedStatus?: string | null }} params
 */
export const buildPurchaseSaveIntent = ({ editorMode, persistedId = null, persistedStatus = null } = {}) => {
  if (editorMode === 'create') {
    return persistedId == null
      ? { ok: true, mode: 'create', id: null }
      : { ok: false, reason: 'stale_persisted_id' };
  }
  if (editorMode === 'edit') {
    return persistedId != null && persistedStatus === 'draft'
      ? { ok: true, mode: 'edit', id: persistedId }
      : { ok: false, reason: 'not_draft' };
  }
  return { ok: false, reason: 'not_editing' };
};

/**
 * @param {{ action?: 'receive' | 'cancel', persistedId?: number | null, persistedStatus?: string | null }} params
 */
export const buildPurchaseActionIntent = ({ action, persistedId = null, persistedStatus = null } = {}) => {
  if (!['receive', 'cancel'].includes(action)) {
    return { ok: false, reason: 'unknown_action' };
  }
  return persistedId != null && persistedStatus === 'draft'
    ? { ok: true, action, id: persistedId }
    : { ok: false, reason: 'not_draft' };
};

/**
 * @param {{ code?: string, message?: string } | null | undefined} error
 * @returns {{ tone: 'danger', title: string, refreshSelectedPurchase: boolean }}
 */
export const purchaseToastForClientError = (error) => {
  const code = String(error?.code ?? '');
  if (code === 'invalid_state') {
    return {
      tone: 'danger',
      title: 'This purchase is no longer a draft. Refresh it before continuing.',
      refreshSelectedPurchase: true,
    };
  }
  if (code === 'conflict' || code === 'validation_error') {
    return {
      tone: 'danger',
      title: String(error?.message || 'The purchase could not be saved.'),
      refreshSelectedPurchase: false,
    };
  }
  return {
    tone: 'danger',
    title: String(error?.message || 'The purchase action could not be completed.'),
    refreshSelectedPurchase: false,
  };
};

export const submitPurchase = async ({ canPersist, saving, values, mode, id, status, client }) => {
  if (!canPersist || saving) {
    return { status: 'blocked' };
  }
  const intent = buildPurchaseSaveIntent({ editorMode: mode === 'edit' ? 'edit' : 'create', persistedId: id ?? null, persistedStatus: status ?? null });
  if (!intent.ok) {
    return { status: 'blocked', reason: intent.reason };
  }
  const validation = validatePurchaseForm(values);
  if (!validation.valid) {
    return { status: 'invalid', errors: validation.errors };
  }
  try {
    const record =
      intent.mode === 'edit' ? await client.update(intent.id, validation.request) : await client.create(validation.request);
    return { status: 'saved', record };
  } catch (error) {
    return { status: 'error', error };
  }
};

const trimOptional = (value) => {
  const trimmed = String(value ?? '').trim();
  return trimmed ? trimmed : null;
};
