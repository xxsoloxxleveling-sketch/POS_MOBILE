export const REPAIR_COMMANDS = Object.freeze({
  listRepairs: 'list_repairs',
  getRepair: 'get_repair',
  createRepair: 'create_repair',
  updateRepairIntake: 'update_repair_intake',
  updateRepairDiagnosis: 'update_repair_diagnosis',
  changeRepairProgressStatus: 'change_repair_progress_status',
  getRepairJobSheet: 'get_repair_job_sheet',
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
});

export const buildRepairListParams = (filters = {}, page = {}) => {
  const params = {
    limit: page.limit ?? 25,
    offset: page.offset ?? 0,
  };
  const search = filters.search?.trim();
  if (search) params.search = search;
  if (filters.status) params.status = filters.status;
  if (filters.dateFrom) params.dateFrom = filters.dateFrom;
  if (filters.dateTo) params.dateTo = filters.dateTo;
  return params;
};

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
