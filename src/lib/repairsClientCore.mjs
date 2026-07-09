export const REPAIR_COMMANDS = Object.freeze({
  listRepairs: 'list_repairs',
  getRepair: 'get_repair',
  createRepair: 'create_repair',
  updateRepairIntake: 'update_repair_intake',
  updateRepairDiagnosis: 'update_repair_diagnosis',
  changeRepairProgressStatus: 'change_repair_progress_status',
  getRepairJobSheet: 'get_repair_job_sheet',
  quoteRepairEstimate: 'quote_repair_estimate',
  approveRepairEstimate: 'approve_repair_estimate',
  rejectRepairEstimate: 'reject_repair_estimate',
  upsertRepairLaborLine: 'upsert_repair_labor_line',
  removeRepairLaborLine: 'remove_repair_labor_line',
  upsertRepairPart: 'upsert_repair_part',
  removeUnconsumedRepairPart: 'remove_unconsumed_repair_part',
  consumeRepairPart: 'consume_repair_part',
  restoreRepairPart: 'restore_repair_part',
  getRepairEstimate: 'get_repair_estimate',
  recordRepairAdvancePayment: 'record_repair_advance_payment',
  refundRepairAdvance: 'refund_repair_advance',
  quoteRepairSettlement: 'quote_repair_settlement',
  cancelRepair: 'cancel_repair',
  markRepairUnrepairable: 'mark_repair_unrepairable',
  deliverRepair: 'deliver_repair',
  getRepairReceipt: 'get_repair_receipt',
});

export const REPAIR_STATUSES = Object.freeze([
  'received',
  'diagnosing',
  'awaiting_approval',
  'approved',
  'in_progress',
  'awaiting_part',
  'ready',
  'delivered',
  'unrepairable',
  'cancelled',
  'estimate_rejected',
]);

export const ACTIVE_REPAIR_STATUSES = Object.freeze([
  'received',
  'diagnosing',
  'awaiting_approval',
  'awaiting_part',
  'approved',
  'in_progress',
  'ready',
]);

export const TERMINAL_REPAIR_STATUSES = Object.freeze([
  'delivered',
  'cancelled',
  'unrepairable',
  'estimate_rejected',
]);

export const PIPELINE_COLUMNS = Object.freeze([
  {
    id: 'intake',
    title: 'Intake / Diagnosis',
    statuses: Object.freeze(['received', 'diagnosing', 'awaiting_approval']),
    accentClass: 'border-t-pos-focus',
  },
  {
    id: 'waiting_parts',
    title: 'Waiting for Parts',
    statuses: Object.freeze(['awaiting_part']),
    accentClass: 'border-t-pos-warning',
  },
  {
    id: 'in_progress',
    title: 'In Progress',
    statuses: Object.freeze(['approved', 'in_progress']),
    accentClass: 'border-t-pos-accent',
  },
  {
    id: 'ready',
    title: 'Ready for Pickup',
    statuses: Object.freeze(['ready']),
    accentClass: 'border-t-pos-success',
  },
]);

export const ACCESS_STATES = Object.freeze([
  { value: 'device_supplied_unlocked', label: 'Device supplied unlocked' },
  { value: 'customer_will_unlock', label: 'Customer will unlock' },
  { value: 'access_unavailable', label: 'Access unavailable' },
  { value: 'not_required', label: 'Not required' },
]);

export const statusLabel = (status) =>
  ({
    received: 'Received',
    diagnosing: 'Diagnosing',
    awaiting_approval: 'Awaiting approval',
    approved: 'Approved',
    in_progress: 'In progress',
    awaiting_part: 'Awaiting part',
    ready: 'Ready',
    delivered: 'Delivered',
    unrepairable: 'Unrepairable',
    cancelled: 'Cancelled',
    estimate_rejected: 'Estimate rejected',
  })[status] ?? 'Unknown';

export const accessStateLabel = (state) =>
  ACCESS_STATES.find((option) => option.value === state)?.label ?? 'Unknown';

export const emptyRepairListParams = Object.freeze({
  search: '',
  status: '',
  dateFrom: '',
  dateTo: '',
});

const emptyPage = (limit = 25, offset = 0) => ({
  items: [],
  total: 0,
  limit,
  offset,
  previewUnavailable: true,
});

const browserWriteError = () => ({
  code: 'browser_preview_disabled',
  message: 'Persistent repair actions require the desktop app.',
});

const invokeOrPreview = async ({ invoke, runningInsideTauri, toClientError }, command, args, fallback, write = false) => {
  if (!runningInsideTauri) {
    if (write) {
      throw toClientError(browserWriteError());
    }
    return fallback;
  }
  try {
    return await invoke(command, args);
  } catch (error) {
    throw toClientError(error);
  }
};

export const createRepairsClient = (deps) => ({
  list: (params = {}) =>
    invokeOrPreview(
      deps,
      REPAIR_COMMANDS.listRepairs,
      { params },
      emptyPage(params.limit, params.offset),
    ),
  get: (id) => invokeOrPreview(deps, REPAIR_COMMANDS.getRepair, { id }, null),
  create: (request) =>
    invokeOrPreview(deps, REPAIR_COMMANDS.createRepair, { request }, null, true),
  updateIntake: (id, request) =>
    invokeOrPreview(deps, REPAIR_COMMANDS.updateRepairIntake, { id, request }, null, true),
  updateDiagnosis: (id, request) =>
    invokeOrPreview(deps, REPAIR_COMMANDS.updateRepairDiagnosis, { id, request }, null, true),
  changeProgressStatus: (request) =>
    invokeOrPreview(deps, REPAIR_COMMANDS.changeRepairProgressStatus, { request }, null, true),
  getJobSheet: (id) => invokeOrPreview(deps, REPAIR_COMMANDS.getRepairJobSheet, { id }, null),
  getEstimate: (id, revisionNumber = null) =>
    invokeOrPreview(deps, REPAIR_COMMANDS.getRepairEstimate, { id, revisionNumber }, null),
  quoteEstimate: (request) =>
    invokeOrPreview(deps, REPAIR_COMMANDS.quoteRepairEstimate, { request }, null, true),
  approveEstimate: (request) =>
    invokeOrPreview(deps, REPAIR_COMMANDS.approveRepairEstimate, { request }, null, true),
  rejectEstimate: (request) =>
    invokeOrPreview(deps, REPAIR_COMMANDS.rejectRepairEstimate, { request }, null, true),
  upsertLaborLine: (request) =>
    invokeOrPreview(deps, REPAIR_COMMANDS.upsertRepairLaborLine, { request }, null, true),
  removeLaborLine: (request) =>
    invokeOrPreview(deps, REPAIR_COMMANDS.removeRepairLaborLine, { request }, null, true),
  upsertPart: (request) =>
    invokeOrPreview(deps, REPAIR_COMMANDS.upsertRepairPart, { request }, null, true),
  removeUnconsumedPart: (request) =>
    invokeOrPreview(deps, REPAIR_COMMANDS.removeUnconsumedRepairPart, { request }, null, true),
  consumePart: (request) =>
    invokeOrPreview(deps, REPAIR_COMMANDS.consumeRepairPart, { request }, null, true),
  restorePart: (request) =>
    invokeOrPreview(deps, REPAIR_COMMANDS.restoreRepairPart, { request }, null, true),
  recordAdvance: (request) =>
    invokeOrPreview(deps, REPAIR_COMMANDS.recordRepairAdvancePayment, { request }, null, true),
  refundAdvance: (request) =>
    invokeOrPreview(deps, REPAIR_COMMANDS.refundRepairAdvance, { request }, null, true),
  quoteRepairSettlement: (request) =>
    invokeOrPreview(deps, REPAIR_COMMANDS.quoteRepairSettlement, { request }, null, false),
  cancelRepair: (request) =>
    invokeOrPreview(deps, REPAIR_COMMANDS.cancelRepair, { request }, null, true),
  markUnrepairable: (request) =>
    invokeOrPreview(deps, REPAIR_COMMANDS.markRepairUnrepairable, { request }, null, true),
  deliverRepair: (request) =>
    invokeOrPreview(deps, REPAIR_COMMANDS.deliverRepair, { request }, null, true),
  getReceipt: (id) =>
    invokeOrPreview(deps, REPAIR_COMMANDS.getRepairReceipt, { id }, null),
});

export const buildRepairListParams = (filters = {}, page = {}) => {
  const params = {
    limit: page.limit ?? 25,
    offset: page.offset ?? 0,
  };
  const search = filters.search?.trim();
  if (search) params.search = search;
  if (filters.status) params.status = filters.status;
  if (filters.statuses?.length) params.statuses = [...filters.statuses];
  if (filters.dateFrom) params.dateFrom = filters.dateFrom;
  if (filters.dateTo) params.dateTo = filters.dateTo;
  return params;
};

export const buildPipelineListParams = (filters = {}, page = {}) =>
  buildRepairListParams({ ...filters, status: '', statuses: ACTIVE_REPAIR_STATUSES }, page);

export const buildHistoryListParams = (filters = {}, page = {}) => {
  const status = TERMINAL_REPAIR_STATUSES.includes(filters.status) ? filters.status : '';
  return buildRepairListParams(
    {
      ...filters,
      status,
      statuses: status ? [] : TERMINAL_REPAIR_STATUSES,
    },
    page,
  );
};

export const pipelineColumnForStatus = (status) =>
  PIPELINE_COLUMNS.find((column) => column.statuses.includes(status))?.id ?? null;

export const isTerminalRepairStatus = (status) => TERMINAL_REPAIR_STATUSES.includes(status);

export const groupRepairsByPipelineColumn = (repairs = []) => {
  const groups = Object.fromEntries(PIPELINE_COLUMNS.map((column) => [column.id, []]));
  for (const repair of repairs) {
    const columnId = pipelineColumnForStatus(repair.status);
    if (columnId) groups[columnId].push(repair);
  }
  return groups;
};

export const formatPromisedDateLabel = (value, { now = new Date() } = {}) => {
  if (!value) return { label: 'No promised date', overdue: false, dueToday: false };
  const hasTime = /T\d{2}:\d{2}/.test(String(value));
  const date = new Date(value);
  if (Number.isNaN(date.valueOf())) return { label: String(value), overdue: false, dueToday: false };
  const startOfToday = new Date(now.getFullYear(), now.getMonth(), now.getDate());
  const startOfDate = new Date(date.getFullYear(), date.getMonth(), date.getDate());
  const dayDelta = Math.round((startOfDate.getTime() - startOfToday.getTime()) / 86_400_000);
  const time = hasTime ? new Intl.DateTimeFormat('en-PK', { hour: 'numeric', minute: '2-digit' }).format(date) : '';
  const parts = new Intl.DateTimeFormat('en-GB', { day: '2-digit', month: 'short', year: 'numeric' }).formatToParts(date);
  const month = (parts.find((part) => part.type === 'month')?.value ?? '').replace('Sept', 'Sep');
  const absolute = `${parts.find((part) => part.type === 'day')?.value ?? ''} ${month} ${parts.find((part) => part.type === 'year')?.value ?? ''}`.trim();
  const label =
    dayDelta === 0
      ? `Today${time ? ` ${time}` : ''}`
      : dayDelta === 1
        ? `Tomorrow${time ? ` ${time}` : ''}`
        : dayDelta === -1
          ? `Yesterday${time ? ` ${time}` : ''}`
          : absolute;
  return {
    label,
    overdue: date.getTime() < now.getTime(),
    dueToday: dayDelta === 0,
  };
};

export const repairDetailToIntakeDraft = (detail = {}) => ({
  customerId: detail.customerId == null ? '' : String(detail.customerId),
  deviceType: detail.deviceType ?? '',
  deviceBrand: detail.deviceBrand ?? '',
  deviceModel: detail.deviceModel ?? '',
  deviceColor: detail.deviceColor ?? '',
  imeiSerial: detail.imeiSerial ?? '',
  reportedFault: detail.reportedFault ?? '',
  intakeCondition: detail.intakeCondition ?? '',
  accessoriesReceived: detail.accessoriesReceived ?? '',
  accessState: detail.accessState ?? 'device_supplied_unlocked',
  technicianLabel: detail.technicianLabelSnapshot ?? '',
  cashierLabel: detail.cashierLabelSnapshot ?? '',
  internalNotes: detail.internalNotes ?? '',
  customerVisibleNotes: detail.customerVisibleNotes ?? '',
  estimatedCompletionDate: detail.estimatedCompletionDate ?? '',
});

export const repairDetailToDiagnosisDraft = (detail = {}) => ({
  diagnosis: detail.diagnosis ?? '',
  internalNotes: detail.internalNotes ?? '',
  customerVisibleNotes: detail.customerVisibleNotes ?? '',
});

export const mergeRepairDetailDrafts = ({
  currentIntake,
  currentDiagnosis,
  nextDetail,
  hydrateIntake = true,
  hydrateDiagnosis = true,
  intakeDirty = false,
  diagnosisDirty = false,
}) => ({
  intake: hydrateIntake ? repairDetailToIntakeDraft(nextDetail) : currentIntake,
  diagnosis: hydrateDiagnosis ? repairDetailToDiagnosisDraft(nextDetail) : currentDiagnosis,
  intakeDirty: hydrateIntake ? false : Boolean(intakeDirty),
  diagnosisDirty: hydrateDiagnosis ? false : Boolean(diagnosisDirty),
});

export const conflictDraftMessage = (section, status) => {
  const retryAllowed = section === 'intake' ? canEditIntake(status) : canEditDiagnosis(status);
  const label = section === 'intake' ? 'intake' : 'diagnosis';
  return retryAllowed
    ? `This repair changed before save. The latest status and timeline have been loaded, and your unsaved ${label} values remain below.`
    : `This repair changed to ${statusLabel(status)} before save. Your unsaved ${label} values remain below for copying, but this status no longer allows resubmission.`;
};

export const correctedOffsetForTotal = (total = 0, limit = 25, offset = 0) => {
  const safeLimit = Number.isFinite(limit) && limit > 0 ? Math.trunc(limit) : 25;
  const safeTotal = Number.isFinite(total) && total > 0 ? Math.trunc(total) : 0;
  const safeOffset = Number.isFinite(offset) && offset > 0 ? Math.trunc(offset) : 0;
  if (safeTotal === 0) return 0;
  if (safeOffset < safeTotal) return safeOffset;
  return Math.floor((safeTotal - 1) / safeLimit) * safeLimit;
};

export const repairMatchesListFilters = (repair = {}, filters = {}) => {
  const search = String(filters.search ?? '').trim().toLowerCase();
  if (filters.status && repair.status !== filters.status) return false;
  const createdDate = String(repair.createdAt ?? '').slice(0, 10);
  if (filters.dateFrom && createdDate < filters.dateFrom) return false;
  if (filters.dateTo && createdDate > filters.dateTo) return false;
  if (!search) return true;
  return [
    repair.repairNumber,
    repair.customerNameSnapshot,
    repair.customerPhoneSnapshot,
    repair.deviceBrand,
    repair.deviceModel,
    repair.imeiSerial,
  ].some((value) => String(value ?? '').toLowerCase().includes(search));
};

export const filterRepairsForList = (repairs = [], filters = {}) =>
  repairs.filter((repair) => repairMatchesListFilters(repair, filters));

const optionalText = (value) => {
  const trimmed = String(value ?? '').trim();
  return trimmed ? trimmed : null;
};

const requiredText = (value, message) => {
  const trimmed = String(value ?? '').trim();
  return trimmed ? { value: trimmed } : { error: message };
};

export const containsAccessSecret = (value) =>
  /\b(pin|password|passcode|unlock pattern|pattern|account password|recovery code)\b/i.test(String(value ?? ''));

export const validateRepairIntakeForm = (values = {}, { requireCustomer = true } = {}) => {
  const errors = {};
  const request = {};
  if (requireCustomer && !values.customerId) {
    errors.customerId = 'Select a saved customer.';
  }

  const fields = [
    ['deviceType', 'Device type is required.'],
    ['deviceBrand', 'Brand is required.'],
    ['deviceModel', 'Model is required.'],
    ['reportedFault', 'Reported fault is required.'],
  ];
  for (const [field, message] of fields) {
    const result = requiredText(values[field], message);
    if (result.error) errors[field] = result.error;
    else request[field] = result.value;
  }

  const accessState = String(values.accessState ?? '');
  if (!ACCESS_STATES.some((option) => option.value === accessState)) {
    errors.accessState = 'Select a valid access state.';
  } else {
    request.accessState = accessState;
  }

  if (values.estimatedCompletionDate && !/^\d{4}-\d{2}-\d{2}$/.test(values.estimatedCompletionDate)) {
    errors.estimatedCompletionDate = 'Use YYYY-MM-DD.';
  }

  const noteFields = ['reportedFault', 'intakeCondition', 'accessoriesReceived', 'internalNotes', 'customerVisibleNotes'];
  if (noteFields.some((field) => containsAccessSecret(values[field]))) {
    errors.accessState = 'Do not record device PINs, passwords, unlock patterns, or account credentials.';
  }

  request.customerId = values.customerId ? Number(values.customerId) : null;
  request.deviceColor = optionalText(values.deviceColor);
  request.imeiSerial = optionalText(values.imeiSerial);
  request.intakeCondition = optionalText(values.intakeCondition);
  request.accessoriesReceived = optionalText(values.accessoriesReceived);
  request.technicianLabel = optionalText(values.technicianLabel);
  request.cashierLabel = optionalText(values.cashierLabel);
  request.internalNotes = optionalText(values.internalNotes);
  request.customerVisibleNotes = optionalText(values.customerVisibleNotes);
  request.estimatedCompletionDate = optionalText(values.estimatedCompletionDate);

  return Object.keys(errors).length === 0 ? { valid: true, errors, request } : { valid: false, errors };
};

export const validateDiagnosisForm = (values = {}) => ({
  diagnosis: optionalText(values.diagnosis),
  internalNotes: optionalText(values.internalNotes),
  customerVisibleNotes: optionalText(values.customerVisibleNotes),
});

export const canEditIntake = (status) =>
  ['received', 'diagnosing', 'awaiting_approval'].includes(status);

export const canEditDiagnosis = (status) =>
  !['delivered', 'unrepairable', 'cancelled', 'estimate_rejected'].includes(status);

export const progressActionsForStatus = (status) =>
  ({
    received: [{ status: 'diagnosing', label: 'Start diagnosis', confirm: false }],
    diagnosing: [{ status: 'awaiting_approval', label: 'Send for approval', confirm: true }],
    awaiting_approval: [{ status: 'diagnosing', label: 'Return to diagnosis', confirm: true }],
    approved: [
      { status: 'in_progress', label: 'Start repair', confirm: false },
      { status: 'awaiting_part', label: 'Awaiting part', confirm: false },
      { status: 'awaiting_approval', label: 'Send back for approval', confirm: true },
    ],
    in_progress: [
      { status: 'awaiting_part', label: 'Awaiting part', confirm: false },
      { status: 'ready', label: 'Mark ready', confirm: true },
      { status: 'awaiting_approval', label: 'Send for approval', confirm: true },
    ],
    awaiting_part: [
      { status: 'in_progress', label: 'Resume repair', confirm: false },
      { status: 'awaiting_approval', label: 'Send for approval', confirm: true },
    ],
    ready: [{ status: 'in_progress', label: 'Return to in progress', confirm: true }],
  })[status] ?? [];

export const renderJobSheetFields = (document) => {
  if (!document?.snapshotJson) return [];
  try {
    const snapshot = JSON.parse(document.snapshotJson);
    const labels = {
      documentType: 'Document type',
      repairId: 'Repair reference',
      repairNumber: 'Repair number',
      revision: 'Revision',
    };
    return Object.entries(snapshot)
      .filter(([key, value]) => key !== 'repairId' && value !== null && typeof value !== 'object')
      .map(([key, value]) => ({ label: labels[key] ?? key, value: String(value) }));
  } catch {
    return [{ label: 'Snapshot', value: 'Job sheet snapshot could not be parsed safely.' }];
  }
};

// ---- Estimate editing, quote, approval, and inventory helpers ----------------
// These pure helpers keep the authoritative Rust backend the only calculator of
// persisted totals. The frontend uses them only to validate input, detect stale
// quotes, and bound consume/restore quantities before invoking the backend.

const REVISION_STATUS_LABELS = Object.freeze({
  draft: 'Draft',
  quoted: 'Quoted',
  approved: 'Approved',
  superseded: 'Superseded',
  rejected: 'Rejected',
});

export const revisionStatusLabel = (status) => REVISION_STATUS_LABELS[status ?? ''] ?? 'Not set';

/** Parse a required major-unit money string into integer minor units. */
export const parseMoneyToMinor = (value) => {
  const raw = String(value ?? '').trim();
  if (raw === '') return { error: 'Enter an amount.' };
  if (!/^\d+(\.\d{1,2})?$/.test(raw)) return { error: 'Enter a valid amount with up to two decimals.' };
  const [whole, frac = ''] = raw.split('.');
  const minor = Number(whole) * 100 + Number(`${frac}00`.slice(0, 2));
  if (!Number.isSafeInteger(minor)) return { error: 'Amount is too large.' };
  return { value: minor };
};

/** Parse an optional major-unit money string; an empty string means zero. */
export const parseOptionalMoneyToMinor = (value) => {
  const raw = String(value ?? '').trim();
  if (raw === '') return { value: 0 };
  return parseMoneyToMinor(raw);
};

/** Parse a positive integer quantity. */
export const parseIntegerQuantity = (value) => {
  const raw = String(value ?? '').trim();
  if (!/^\d+$/.test(raw)) return { error: 'Enter a whole number.' };
  const qty = Number(raw);
  if (qty <= 0) return { error: 'Quantity must be at least 1.' };
  if (!Number.isSafeInteger(qty)) return { error: 'Quantity is too large.' };
  return { value: qty };
};

/** Format integer minor units into a plain editable major-unit string. */
export const formatMinorToInput = (minor) =>
  typeof minor === 'number' && Number.isFinite(minor) ? (minor / 100).toFixed(2) : '';

export const validateLaborLineForm = (values = {}) => {
  const errors = {};
  const description = String(values.description ?? '').trim();
  if (!description) errors.description = 'Description is required.';
  const qty = parseIntegerQuantity(values.quantity);
  if (qty.error) errors.quantity = qty.error;
  const price = parseMoneyToMinor(values.unitPrice);
  if (price.error) errors.unitPrice = price.error;
  const discount = parseOptionalMoneyToMinor(values.lineDiscount);
  if (discount.error) errors.lineDiscount = discount.error;
  if (!qty.error && !price.error && !discount.error && discount.value > qty.value * price.value) {
    errors.lineDiscount = 'Discount cannot exceed the line subtotal.';
  }
  if (Object.keys(errors).length > 0) return { valid: false, errors };
  return {
    valid: true,
    errors,
    request: {
      description,
      quantityUnits: qty.value,
      unitPriceMinor: price.value,
      lineDiscountMinor: discount.value,
    },
  };
};

export const validatePartLineForm = (values = {}) => {
  const errors = {};
  const itemId =
    values.itemId !== null && values.itemId !== undefined && values.itemId !== ''
      ? Number(values.itemId)
      : null;
  const itemName = String(values.itemName ?? '').trim();
  if (itemId === null && !itemName) errors.item = 'Select an inventory item.';
  const qty = parseIntegerQuantity(values.requestedQuantity);
  if (qty.error) errors.requestedQuantity = qty.error;
  const price = parseMoneyToMinor(values.sellingPrice);
  if (price.error) errors.sellingPrice = price.error;
  const discount = parseOptionalMoneyToMinor(values.lineDiscount);
  if (discount.error) errors.lineDiscount = discount.error;
  if (!qty.error && !price.error && !discount.error && discount.value > qty.value * price.value) {
    errors.lineDiscount = 'Discount cannot exceed the line subtotal.';
  }
  if (Object.keys(errors).length > 0) return { valid: false, errors };
  return {
    valid: true,
    errors,
    request: {
      itemId,
      itemName: itemId === null ? itemName : null,
      requestedQuantity: qty.value,
      unitSellingPriceMinor: price.value,
      lineDiscountMinor: discount.value,
    },
  };
};

export const findEstimateRevision = (detail, revisionNumber) =>
  (detail?.estimates ?? []).find((revision) => revision.revisionNumber === revisionNumber) ?? null;

export const currentEstimateRevision = (detail) =>
  detail?.currentEstimateRevision != null
    ? findEstimateRevision(detail, detail.currentEstimateRevision)
    : null;

export const approvedEstimateRevision = (detail) =>
  detail?.approvedEstimateRevision != null
    ? findEstimateRevision(detail, detail.approvedEstimateRevision)
    : null;

export const isDraftRevision = (revision) => revision?.status === 'draft';

export const isReadOnlyRevision = (revision) =>
  Boolean(revision) && ['approved', 'superseded', 'rejected'].includes(revision.status);

export const canEditDraftEstimate = (detail) => {
  if (!detail || isTerminalRepairStatus(detail.status)) return false;
  return isDraftRevision(currentEstimateRevision(detail));
};

export const canApproveEstimate = (detail) =>
  detail?.status === 'awaiting_approval' && isDraftRevision(currentEstimateRevision(detail));

export const canRejectEstimate = (detail) => canApproveEstimate(detail);

export const canConsumeRepairParts = (detail) =>
  ['approved', 'in_progress', 'awaiting_part'].includes(detail?.status ?? '');

export const canRestoreRepairParts = (detail) =>
  Boolean(detail) && !isTerminalRepairStatus(detail.status);

export const laborLinesForRevision = (detail, revisionNumber) =>
  (detail?.labor ?? []).filter((line) => line.estimateRevision === revisionNumber);

export const partLinesForRevision = (detail, revisionNumber) =>
  (detail?.parts ?? []).filter((line) => line.estimateRevision === revisionNumber);

export const nextLaborLineNumber = (lines = []) =>
  lines.reduce((max, line) => Math.max(max, line.lineNumber ?? 0), 0) + 1;

export const nextPartLineNumber = (lines = []) =>
  lines.reduce((max, line) => Math.max(max, line.lineNumber ?? 0), 0) + 1;

export const sumLineTotals = (lines = []) =>
  lines.reduce((sum, line) => sum + (line.lineTotalMinor ?? 0), 0);

/**
 * A stable signature of the current draft estimate intent (revision, discount,
 * and each line total). When this string changes the previous authoritative
 * quote must be discarded.
 */
export const estimateIntentSignature = ({ labor = [], parts = [], discountMinor = 0, revisionNumber = null } = {}) => {
  const laborSig = labor.map((line) => `${line.id}:${line.lineTotalMinor}`).join(',');
  const partsSig = parts.map((line) => `${line.id}:${line.lineTotalMinor}`).join(',');
  return `r${revisionNumber ?? ''}|d${discountMinor}|L${laborSig}|P${partsSig}`;
};

/**
 * True only when the authoritative quote was computed for the exact current
 * intent. There is deliberately no frontend-calculated fallback.
 */
export const quoteMatchesIntent = (quote, { labor = [], parts = [], discountMinor = 0, revisionNumber = null } = {}) => {
  if (!quote) return false;
  if (revisionNumber != null && quote.revisionNumber !== revisionNumber) return false;
  return (
    quote.repairDiscountMinor === discountMinor &&
    quote.laborSubtotalMinor === sumLineTotals(labor) &&
    quote.partsSubtotalMinor === sumLineTotals(parts)
  );
};

/**
 * Return a UUID idempotency key that is reused for an exact retry (same scope)
 * and regenerated whenever the operation intent (scope) changes.
 */
export const nextIdempotencyKey = (cache, scope, generate) => {
  if (cache && cache.scope === scope) return { key: cache.key, cache };
  const key = generate();
  return { key, cache: { scope, key } };
};

export const remainingConsumable = (part) =>
  Math.max(0, (part?.requestedQuantity ?? 0) - (part?.consumedQuantity ?? 0));

export const netInstalledQuantity = (part) =>
  Math.max(0, (part?.consumedQuantity ?? 0) - (part?.restoredQuantity ?? 0));

export const remainingRestorablePart = (part) =>
  Math.max(0, (part?.consumedQuantity ?? 0) - (part?.restoredQuantity ?? 0));

export const consumeEventsForPart = (detail, partId) =>
  (detail?.partEvents ?? []).filter((event) => event.repairPartId === partId && event.eventType === 'consume');

export const partEventsForPart = (detail, partId) =>
  (detail?.partEvents ?? []).filter((event) => event.repairPartId === partId);

export const restoredAgainstEvent = (detail, consumeEventId) =>
  (detail?.partEvents ?? [])
    .filter((event) => event.eventType === 'restore' && event.originalConsumeEventId === consumeEventId)
    .reduce((sum, event) => sum + (event.quantity ?? 0), 0);

export const remainingRestorableEvent = (detail, consumeEvent) =>
  Math.max(0, (consumeEvent?.quantity ?? 0) - restoredAgainstEvent(detail, consumeEvent?.id));

export const validateConsumeQuantity = (quantity, part) => {
  if (!Number.isInteger(quantity) || quantity <= 0) {
    return { valid: false, error: 'Enter a whole quantity of at least 1.' };
  }
  if (quantity > remainingConsumable(part)) {
    return { valid: false, error: 'Quantity exceeds the remaining requested amount.' };
  }
  return { valid: true };
};

export const validateRestoreQuantity = (quantity, detail, consumeEvent) => {
  if (!Number.isInteger(quantity) || quantity <= 0) {
    return { valid: false, error: 'Enter a whole quantity of at least 1.' };
  }
  if (quantity > remainingRestorableEvent(detail, consumeEvent)) {
    return { valid: false, error: 'Quantity exceeds the remaining unrestored amount.' };
  }
  return { valid: true };
};

/** True when a part line moves auditable inventory (tracked, non-service). */
export const partMovesInventory = (part) =>
  Boolean(part?.trackStockSnapshot) && !part?.isServiceSnapshot;

// ---- Payment and Settlement helpers ------------------------------------------

export const validateAdvancePaymentForm = (values = {}) => {
  const errors = {};
  const cash = parseOptionalMoneyToMinor(values.cashAmount);
  const card = parseOptionalMoneyToMinor(values.cardAmount);

  if (cash.error) errors.cashAmount = cash.error;
  if (card.error) errors.cardAmount = card.error;

  if (!cash.error && !card.error && cash.value === 0 && card.value === 0) {
    errors.amount = 'Enter a cash or card payment amount.';
  }

  const reference = String(values.cardReference ?? '').trim();
  if (!card.error && card.value > 0 && !reference) {
    errors.cardReference = 'Card reference is required.';
  }

  if (Object.keys(errors).length > 0) return { valid: false, errors };

  return {
    valid: true,
    errors,
    request: {
      cashAmountMinor: cash.value > 0 ? cash.value : null,
      cardAmountMinor: card.value > 0 ? card.value : null,
      cardReference: reference || null,
      reason: String(values.reason ?? '').trim() || null,
    },
  };
};

export const validateRefundAdvanceForm = (values = {}, detail = {}) => {
  const errors = {};
  const cash = parseOptionalMoneyToMinor(values.cashAmount);
  const card = parseOptionalMoneyToMinor(values.cardAmount);

  if (cash.error) errors.cashAmount = cash.error;
  if (card.error) errors.cardAmount = card.error;

  const netCash = detail?.netCashAdvanceMinor ?? 0;
  const netCard = detail?.netCardAdvanceMinor ?? 0;

  if (!cash.error && cash.value > netCash) {
    errors.cashAmount = 'Cannot exceed total cash advance.';
  }
  if (!card.error && card.value > netCard) {
    errors.cardAmount = 'Cannot exceed total card advance.';
  }

  if (!cash.error && !card.error && cash.value === 0 && card.value === 0) {
    errors.amount = 'Enter a cash or card refund amount.';
  }

  const reference = String(values.cardReference ?? '').trim();
  if (!card.error && card.value > 0 && !reference) {
    errors.cardReference = 'Card reference is required.';
  }

  if (Object.keys(errors).length > 0) return { valid: false, errors };

  return {
    valid: true,
    errors,
    request: {
      cashAmountMinor: cash.value > 0 ? cash.value : null,
      cardAmountMinor: card.value > 0 ? card.value : null,
      cardReference: reference || null,
      reason: String(values.reason ?? '').trim() || null,
    },
  };
};

export const validateDeliverRepairForm = (values = {}) => {
  const errors = {};
  const cash = parseOptionalMoneyToMinor(values.finalCashAmount);
  const card = parseOptionalMoneyToMinor(values.finalCardAmount);
  const credit = parseOptionalMoneyToMinor(values.creditDue);

  if (cash.error) errors.finalCashAmount = cash.error;
  if (card.error) errors.finalCardAmount = card.error;
  if (credit.error) errors.creditDue = credit.error;

  const reference = String(values.finalCardReference ?? '').trim();
  if (!card.error && card.value > 0 && !reference) {
    errors.finalCardReference = 'Card reference is required.';
  }

  if (!credit.error && credit.value > 0 && (!cash.error && !card.error) && (cash.value > 0 || card.value > 0)) {
    // We allow splitting cash/card and credit.
    // Validation is mostly advisory; backend validates exactly.
  }

  if (Object.keys(errors).length > 0) return { valid: false, errors };

  return {
    valid: true,
    errors,
    request: {
      finalCashAmountMinor: cash.value > 0 ? cash.value : null,
      finalCardAmountMinor: card.value > 0 ? card.value : null,
      finalCardReference: reference || null,
      creditDueMinor: credit.value > 0 ? credit.value : null,
      note: String(values.note ?? '').trim() || null,
    },
  };
};

export const validateCancelRepairForm = (values = {}) => {
  return {
    valid: true,
    errors: {},
    request: {
      note: String(values.note ?? '').trim() || null,
    },
  };
};

export const hasUnresolvedAdvances = (detail) =>
  (detail?.netCashAdvanceMinor ?? 0) > 0 || (detail?.netCardAdvanceMinor ?? 0) > 0;

export const hasUnrestoredParts = (detail) =>
  (detail?.parts ?? []).some(part => remainingRestorablePart(part) > 0);

export const authoritativeTotalMinor = (detail) => {
  if (!detail) return null;
  if (detail.finalGrandTotalMinor != null) return detail.finalGrandTotalMinor;
  const approved = approvedEstimateRevision(detail);
  if (approved) return approved.grandTotalMinor;
  return null;
};
