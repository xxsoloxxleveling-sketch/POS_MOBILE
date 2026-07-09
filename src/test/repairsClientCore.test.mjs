import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';
import {
  ACCESS_STATES,
  ACTIVE_REPAIR_STATUSES,
  PIPELINE_COLUMNS,
  REPAIR_COMMANDS,
  TERMINAL_REPAIR_STATUSES,
  accessStateLabel,
  buildHistoryListParams,
  buildPipelineListParams,
  buildRepairListParams,
  canApproveEstimate,
  canConsumeRepairParts,
  canEditDiagnosis,
  canEditDraftEstimate,
  canEditIntake,
  canRejectEstimate,
  canRestoreRepairParts,
  conflictDraftMessage,
  containsAccessSecret,
  correctedOffsetForTotal,
  createRepairsClient,
  currentEstimateRevision,
  estimateIntentSignature,
  filterRepairsForList,
  formatPromisedDateLabel,
  groupRepairsByPipelineColumn,
  isReadOnlyRevision,
  isTerminalRepairStatus,
  mergeRepairDetailDrafts,
  nextIdempotencyKey,
  nextLaborLineNumber,
  parseMoneyToMinor,
  parseOptionalMoneyToMinor,
  partMovesInventory,
  pipelineColumnForStatus,
  progressActionsForStatus,
  quoteMatchesIntent,
  remainingConsumable,
  remainingRestorableEvent,
  repairDetailToDiagnosisDraft,
  repairDetailToIntakeDraft,
  renderJobSheetFields,
  statusLabel,
  validateConsumeQuantity,
  validateDiagnosisForm,
  validateLaborLineForm,
  validatePartLineForm,
  validateRepairIntakeForm,
  validateRestoreQuantity,
} from '../lib/repairsClientCore.mjs';

const repairsSource = await readFile(new URL('../pages/Repairs.tsx', import.meta.url), 'utf8');
const dialogSource = await readFile(new URL('../components/ui/Dialog.tsx', import.meta.url), 'utf8');

const makeHarness = ({ runningInsideTauri = true, reject = null, resolve = { ok: true } } = {}) => {
  const calls = [];
  const invoke = async (command, args) => {
    calls.push({ command, args });
    if (reject) throw reject;
    return resolve;
  };
  const toClientError = (error) =>
    error && typeof error === 'object' && 'code' in error
      ? { code: String(error.code), message: String(error.message ?? ''), recoverable: error.code !== 'validation_error' }
      : { code: 'tauri_invoke_failed', message: 'safe failure', recoverable: true };
  return { calls, client: createRepairsClient({ invoke, runningInsideTauri, toClientError }) };
};

const validIntake = {
  customerId: '7',
  deviceType: 'Phone',
  deviceBrand: 'Samsung',
  deviceModel: 'A10',
  deviceColor: 'Black',
  imeiSerial: '12345',
  reportedFault: 'No display',
  intakeCondition: 'Scratched back',
  accessoriesReceived: 'SIM tray',
  accessState: 'device_supplied_unlocked',
  technicianLabel: 'Bilal',
  cashierLabel: 'Counter',
  internalNotes: 'Check screen connector',
  customerVisibleNotes: 'Customer reports no display',
  estimatedCompletionDate: '2026-07-12',
};

const detail = {
  id: 4,
  customerId: 7,
  deviceType: 'Phone',
  deviceBrand: 'Samsung',
  deviceModel: 'A10',
  deviceColor: 'Black',
  imeiSerial: 'IMEI-1',
  reportedFault: 'No display',
  intakeCondition: 'Cracked',
  accessoriesReceived: 'SIM tray',
  accessState: 'customer_will_unlock',
  technicianLabelSnapshot: 'Tech',
  cashierLabelSnapshot: 'Counter',
  diagnosis: 'LCD failed',
  internalNotes: 'Backend note',
  customerVisibleNotes: 'Visible note',
  estimatedCompletionDate: '2026-07-13',
  status: 'diagnosing',
};

test('repair command names stay aligned with the backend', () => {
  assert.deepEqual(REPAIR_COMMANDS, {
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
});

test('desktop repair client sends exact command argument shapes', async () => {
  const { calls, client } = makeHarness({ resolve: { items: [], total: 0, limit: 25, offset: 0 } });
  const createRequest = { idempotencyKey: 'k1', customerId: 7 };
  const intakeRequest = { customerId: null, deviceType: 'Phone' };
  const diagnosisRequest = { diagnosis: 'LCD faulty', internalNotes: null, customerVisibleNotes: null };
  const progressRequest = { repairId: 9, status: 'diagnosing', actorLabel: 'Counter', note: null };

  await client.list({ search: 'REP', limit: 25, offset: 0 });
  await client.get(9);
  await client.create(createRequest);
  await client.updateIntake(9, intakeRequest);
  await client.updateDiagnosis(9, diagnosisRequest);
  await client.changeProgressStatus(progressRequest);
  await client.getJobSheet(9);

  assert.deepEqual(calls, [
    { command: REPAIR_COMMANDS.listRepairs, args: { params: { search: 'REP', limit: 25, offset: 0 } } },
    { command: REPAIR_COMMANDS.getRepair, args: { id: 9 } },
    { command: REPAIR_COMMANDS.createRepair, args: { request: createRequest } },
    { command: REPAIR_COMMANDS.updateRepairIntake, args: { id: 9, request: intakeRequest } },
    { command: REPAIR_COMMANDS.updateRepairDiagnosis, args: { id: 9, request: diagnosisRequest } },
    { command: REPAIR_COMMANDS.changeRepairProgressStatus, args: { request: progressRequest } },
    { command: REPAIR_COMMANDS.getRepairJobSheet, args: { id: 9 } },
  ]);
});

test('browser preview performs no repair write invoke and returns preview-unavailable reads', async () => {
  const { calls, client } = makeHarness({ runningInsideTauri: false });
  const page = await client.list({ limit: 10, offset: 20 });
  assert.equal(page.previewUnavailable, true);
  assert.deepEqual(page.items, []);
  assert.equal(await client.get(4), null);
  assert.equal(await client.getJobSheet(4), null);
  await assert.rejects(() => client.create({}), (error) => error.code === 'browser_preview_disabled');
  await assert.rejects(() => client.updateIntake(4, {}), (error) => error.code === 'browser_preview_disabled');
  await assert.rejects(() => client.updateDiagnosis(4, {}), (error) => error.code === 'browser_preview_disabled');
  await assert.rejects(() => client.changeProgressStatus({ repairId: 4 }), (error) => error.code === 'browser_preview_disabled');
  assert.deepEqual(calls, []);
});

test('backend repair errors are safely normalized', async () => {
  const { client } = makeHarness({ reject: new Error('SELECT * FROM repair_jobs C:/private') });
  await assert.rejects(() => client.list({}), (error) => {
    assert.equal(error.code, 'tauri_invoke_failed');
    assert.equal(error.message, 'safe failure');
    return true;
  });
});

test('repair list filters trim search and map backend pagination', () => {
  assert.deepEqual(
    buildRepairListParams(
      { search: ' REP-1 ', status: 'received', dateFrom: '2026-07-01', dateTo: '2026-07-09' },
      { limit: 50, offset: 100 },
    ),
    { search: 'REP-1', status: 'received', dateFrom: '2026-07-01', dateTo: '2026-07-09', limit: 50, offset: 100 },
  );
});

test('pipeline status groups map active repairs into four workflow columns', () => {
  assert.equal(pipelineColumnForStatus('received'), 'intake');
  assert.equal(pipelineColumnForStatus('diagnosing'), 'intake');
  assert.equal(pipelineColumnForStatus('awaiting_approval'), 'intake');
  assert.equal(pipelineColumnForStatus('awaiting_part'), 'waiting_parts');
  assert.equal(pipelineColumnForStatus('approved'), 'in_progress');
  assert.equal(pipelineColumnForStatus('in_progress'), 'in_progress');
  assert.equal(pipelineColumnForStatus('ready'), 'ready');
  for (const status of TERMINAL_REPAIR_STATUSES) {
    assert.equal(pipelineColumnForStatus(status), null);
    assert.equal(isTerminalRepairStatus(status), true);
  }
  assert.deepEqual(PIPELINE_COLUMNS.map((column) => column.title), [
    'Intake / Diagnosis',
    'Waiting for Parts',
    'In Progress',
    'Ready for Pickup',
  ]);
});

test('pipeline and history list params request the correct backend status envelopes', () => {
  assert.deepEqual(
    buildPipelineListParams({ search: ' 0300 ', status: 'delivered', dateFrom: '2026-07-01' }, { limit: 25, offset: 50 }),
    { search: '0300', statuses: [...ACTIVE_REPAIR_STATUSES], dateFrom: '2026-07-01', limit: 25, offset: 50 },
  );
  assert.deepEqual(
    buildHistoryListParams({ search: 'REP', status: '', dateTo: '2026-07-09' }, { limit: 10, offset: 0 }),
    { search: 'REP', statuses: [...TERMINAL_REPAIR_STATUSES], dateTo: '2026-07-09', limit: 10, offset: 0 },
  );
  assert.deepEqual(
    buildHistoryListParams({ status: 'cancelled' }, { limit: 10, offset: 0 }),
    { status: 'cancelled', limit: 10, offset: 0 },
  );
});

test('pipeline grouping excludes terminal repairs and counts displayed jobs', () => {
  const rows = [
    { id: 1, status: 'received' },
    { id: 2, status: 'diagnosing' },
    { id: 3, status: 'awaiting_part' },
    { id: 4, status: 'approved' },
    { id: 5, status: 'in_progress' },
    { id: 6, status: 'ready' },
    { id: 7, status: 'delivered' },
  ];
  const grouped = groupRepairsByPipelineColumn(rows);
  assert.equal(grouped.intake.length, 2);
  assert.equal(grouped.waiting_parts.length, 1);
  assert.equal(grouped.in_progress.length, 2);
  assert.equal(grouped.ready.length, 1);
  assert.equal(Object.values(grouped).flat().some((repair) => repair.status === 'delivered'), false);
});

test('promised date labels are friendly and avoid invented times for date-only values', () => {
  const now = new Date('2026-09-08T10:00:00+05:00');
  assert.deepEqual(formatPromisedDateLabel(null, { now }), { label: 'No promised date', overdue: false, dueToday: false });
  assert.equal(formatPromisedDateLabel('2026-09-08', { now }).label, 'Today');
  assert.equal(formatPromisedDateLabel('2026-09-09', { now }).label, 'Tomorrow');
  assert.equal(formatPromisedDateLabel('2026-09-07', { now }).label, 'Yesterday');
  assert.equal(formatPromisedDateLabel('2026-09-10', { now }).label, '10 Sep 2026');
  assert.equal(formatPromisedDateLabel('2026-09-08T17:00:00+05:00', { now }).label.startsWith('Today'), true);
  assert.equal(formatPromisedDateLabel('2026-09-07T17:00:00+05:00', { now }).overdue, true);
});

test('repair page source renders the pipeline board, history, filters, and load more without card actions', () => {
  assert.match(repairsSource, /Repair Pipeline/);
  assert.match(repairsSource, /function PipelineBoard/);
  assert.match(repairsSource, /function RepairPipelineCard/);
  assert.match(repairsSource, /function HistoryList/);
  assert.match(repairsSource, /function FiltersDialog/);
  assert.match(repairsSource, /Load more repairs/);
  assert.match(repairsSource, /New Job/);
  const cardSource = repairsSource.slice(repairsSource.indexOf('function RepairPipelineCard'), repairsSource.indexOf('function HistoryList'));
  for (const forbidden of ['payment', 'refund', 'delivery', 'cancel', 'stock']) {
    assert.doesNotMatch(cardSource.toLowerCase(), new RegExp(forbidden));
  }
});

test('conflict refresh can preserve intake draft while updating authoritative detail', () => {
  const draft = { ...validIntake, deviceModel: 'Typed unsaved model', reportedFault: 'Typed fault' };
  const diagnosisDraft = { diagnosis: 'Unsaved diagnosis', internalNotes: 'Unsaved internal', customerVisibleNotes: '' };
  const merged = mergeRepairDetailDrafts({
    currentIntake: draft,
    currentDiagnosis: diagnosisDraft,
    nextDetail: { ...detail, status: 'delivered', deviceModel: 'Backend model', diagnosis: 'Backend diagnosis' },
    hydrateIntake: false,
    hydrateDiagnosis: false,
    intakeDirty: true,
    diagnosisDirty: true,
  });
  assert.equal(merged.intake.deviceModel, 'Typed unsaved model');
  assert.equal(merged.diagnosis.diagnosis, 'Unsaved diagnosis');
  assert.equal(merged.intakeDirty, true);
  assert.equal(merged.diagnosisDirty, true);
  assert.match(conflictDraftMessage('intake', 'delivered'), /no longer allows resubmission/);
});

test('successful save hydrates confirmed editor data and clears dirty state', () => {
  const merged = mergeRepairDetailDrafts({
    currentIntake: { ...validIntake, deviceModel: 'Unsaved' },
    currentDiagnosis: { diagnosis: 'Unsaved', internalNotes: '', customerVisibleNotes: '' },
    nextDetail: detail,
    hydrateIntake: true,
    hydrateDiagnosis: true,
    intakeDirty: true,
    diagnosisDirty: true,
  });
  assert.deepEqual(merged.intake, repairDetailToIntakeDraft(detail));
  assert.deepEqual(merged.diagnosis, repairDetailToDiagnosisDraft(detail));
  assert.equal(merged.intakeDirty, false);
  assert.equal(merged.diagnosisDirty, false);
});

test('repair list filter semantics include phone, status, date, and combined totals', () => {
  const rows = [
    { repairNumber: 'REP-1', customerNameSnapshot: 'Ali', customerPhoneSnapshot: '0300-1111111', deviceBrand: 'Samsung', deviceModel: 'A10', imeiSerial: 'A-1', status: 'received', createdAt: '2026-07-01T08:00:00Z' },
    { repairNumber: 'REP-2', customerNameSnapshot: 'Sara', customerPhoneSnapshot: '0300-2222222', deviceBrand: 'Samsung', deviceModel: 'A20', imeiSerial: 'A-2', status: 'diagnosing', createdAt: '2026-07-02T08:00:00Z' },
    { repairNumber: 'REP-3', customerNameSnapshot: 'Nida', customerPhoneSnapshot: '0300-3333333', deviceBrand: 'Apple', deviceModel: 'iPhone 12', imeiSerial: 'IP-12', status: 'received', createdAt: '2026-07-03T08:00:00Z' },
  ];
  assert.equal(filterRepairsForList(rows, { search: '2222222' }).length, 1);
  assert.equal(filterRepairsForList(rows, { status: 'received' }).length, 2);
  assert.equal(filterRepairsForList(rows, { dateFrom: '2026-07-02', dateTo: '2026-07-03' }).length, 2);
  assert.equal(filterRepairsForList(rows, { search: 'iphone', status: 'received', dateFrom: '2026-07-03', dateTo: '2026-07-03' }).length, 1);
  assert.equal(filterRepairsForList(rows, {}).length, 3);
});

test('pagination offset correction reaches the final valid filtered page', () => {
  assert.equal(correctedOffsetForTotal(12, 5, 15), 10);
  assert.equal(correctedOffsetForTotal(12, 5, 10), 10);
  assert.equal(correctedOffsetForTotal(0, 25, 50), 0);
});

test('intake validation trims values, maps access state, and rejects missing fields', () => {
  const valid = validateRepairIntakeForm({ ...validIntake, deviceBrand: ' Samsung ' });
  assert.equal(valid.valid, true);
  assert.equal(valid.request.customerId, 7);
  assert.equal(valid.request.deviceBrand, 'Samsung');
  assert.equal(valid.request.accessState, 'device_supplied_unlocked');
  assert.equal(valid.request.deviceColor, 'Black');

  const missing = validateRepairIntakeForm({ ...validIntake, customerId: '', deviceType: '', accessState: 'bad' });
  assert.equal(missing.valid, false);
  assert.ok(missing.errors.customerId);
  assert.ok(missing.errors.deviceType);
  assert.ok(missing.errors.accessState);
});

test('secret credential wording is blocked in intake notes', () => {
  assert.equal(containsAccessSecret('Customer PIN is 1234'), true);
  const result = validateRepairIntakeForm({ ...validIntake, internalNotes: 'password 1234' });
  assert.equal(result.valid, false);
  assert.match(result.errors.accessState, /Do not record/);
});

test('diagnosis validation trims optional note fields', () => {
  assert.deepEqual(validateDiagnosisForm({ diagnosis: ' LCD ', internalNotes: '', customerVisibleNotes: ' Done ' }), {
    diagnosis: 'LCD',
    internalNotes: null,
    customerVisibleNotes: 'Done',
  });
});

test('readable labels avoid raw ids and raw enum strings', () => {
  assert.equal(statusLabel('awaiting_approval'), 'Awaiting approval');
  assert.equal(accessStateLabel('customer_will_unlock'), 'Customer will unlock');
  assert.deepEqual(ACCESS_STATES.map((option) => option.label), [
    'Device supplied unlocked',
    'Customer will unlock',
    'Access unavailable',
    'Not required',
  ]);
});

test('edit helper rules match the backend status envelope', () => {
  assert.equal(canEditIntake('received'), true);
  assert.equal(canEditIntake('approved'), false);
  assert.equal(canEditDiagnosis('ready'), true);
  assert.equal(canEditDiagnosis('delivered'), false);
});

test('progress actions expose only nonfinancial status transitions', () => {
  const exposed = [
    ...progressActionsForStatus('received'),
    ...progressActionsForStatus('approved'),
    ...progressActionsForStatus('in_progress'),
    ...progressActionsForStatus('ready'),
  ].map((action) => action.status);
  assert.ok(exposed.includes('diagnosing'));
  assert.ok(exposed.includes('in_progress'));
  assert.ok(exposed.includes('ready'));
  for (const forbidden of ['approved', 'delivered', 'cancelled', 'unrepairable', 'estimate_rejected']) {
    assert.equal(exposed.includes(forbidden), false);
  }
});

test('job sheet rendering returns readable fields instead of raw JSON', () => {
  const fields = renderJobSheetFields({
    snapshotJson: '{"documentType":"job_sheet","repairId":4,"repairNumber":"REP-00000004"}',
  });
  assert.deepEqual(fields, [
    { label: 'Document type', value: 'job_sheet' },
    { label: 'Repair number', value: 'REP-00000004' },
  ]);
});

test('repair intake uses the shared Dialog with accessible title and description', () => {
  assert.match(repairsSource, /function IntakeOverlay/);
  assert.match(repairsSource, /<Dialog\s+open=\{props\.open\}/);
  assert.match(repairsSource, /title="New repair intake"/);
  assert.match(repairsSource, /description="Capture customer, device, and fault details/);
  assert.match(repairsSource, /initialFocusSelector="\[data-repair-intake-focus\]"/);
  assert.match(dialogSource, /role="dialog"/);
  assert.match(dialogSource, /aria-describedby=\{description \? descriptionId : undefined\}/);
  assert.match(dialogSource, /dialogStack\.at\(-1\)/);
});

test('repair intake layout has no three-column mode and long fields stack full width', () => {
  const intakeSource = repairsSource.slice(repairsSource.indexOf('function IntakeOverlay'), repairsSource.indexOf('function CustomerDialog'));
  assert.doesNotMatch(intakeSource, /grid-cols-3/);
  assert.doesNotMatch(intakeSource, /lg:grid-cols-3/);
  assert.match(intakeSource, /grid gap-3 md:grid-cols-2/);
  assert.match(intakeSource, /<TextArea label="Reported fault"/);
  assert.match(intakeSource, /<TextArea label="Internal notes"/);
});

// ---- Phase 5A UI-2: estimate, quote, approval, and inventory -----------------

const estimateDetail = {
  id: 12,
  status: 'awaiting_approval',
  currentEstimateRevision: 2,
  approvedEstimateRevision: null,
  currencyCodeSnapshot: 'PKR',
  estimates: [
    { id: 1, revisionNumber: 1, status: 'rejected', repairDiscountMinor: 0, laborSubtotalMinor: 0, partsSubtotalMinor: 0, taxableAmountMinor: 0, taxTotalMinor: 0, grandTotalMinor: 0 },
    { id: 2, revisionNumber: 2, status: 'draft', repairDiscountMinor: 0, laborSubtotalMinor: 500, partsSubtotalMinor: 1500, taxableAmountMinor: 2000, taxTotalMinor: 0, grandTotalMinor: 2000 },
  ],
  labor: [{ id: 30, estimateRevision: 2, lineNumber: 1, lineTotalMinor: 500 }],
  parts: [
    { id: 40, estimateRevision: 2, lineNumber: 1, lineTotalMinor: 1500, requestedQuantity: 2, consumedQuantity: 0, restoredQuantity: 0, trackStockSnapshot: true, isServiceSnapshot: false },
  ],
  partEvents: [],
};

test('estimate command names and DTO wrappers match the backend contract', async () => {
  const { calls, client } = makeHarness({ resolve: { ok: true } });
  await client.getEstimate(12, 2);
  await client.quoteEstimate({ repairId: 12, repairDiscountMinor: 100 });
  await client.approveEstimate({ repairId: 12, idempotencyKey: 'a1', actorLabel: 'Counter', note: null });
  await client.rejectEstimate({ repairId: 12, idempotencyKey: 'r1', actorLabel: 'Counter', note: 'too costly' });
  await client.upsertLaborLine({ repairId: 12, lineId: null, lineNumber: 1, description: 'Fix', quantityUnits: 1, unitPriceMinor: 500, lineDiscountMinor: 0 });
  await client.removeLaborLine({ repairId: 12, lineId: 30 });
  await client.upsertPart({ repairId: 12, lineId: null, lineNumber: 1, itemId: 5, itemName: null, requestedQuantity: 2, unitSellingPriceMinor: 750, lineDiscountMinor: 0 });
  await client.removeUnconsumedPart({ repairId: 12, lineId: 40 });
  await client.consumePart({ repairId: 12, repairPartId: 40, quantity: 1, idempotencyKey: 'c1' });
  await client.restorePart({ repairId: 12, repairPartId: 40, originalConsumeEventId: 9, quantity: 1, idempotencyKey: 'x1' });

  assert.deepEqual(calls.map((call) => call.command), [
    'get_repair_estimate',
    'quote_repair_estimate',
    'approve_repair_estimate',
    'reject_repair_estimate',
    'upsert_repair_labor_line',
    'remove_repair_labor_line',
    'upsert_repair_part',
    'remove_unconsumed_repair_part',
    'consume_repair_part',
    'restore_repair_part',
  ]);
  assert.deepEqual(calls[0].args, { id: 12, revisionNumber: 2 });
  assert.deepEqual(calls[1].args, { request: { repairId: 12, repairDiscountMinor: 100 } });
  assert.deepEqual(calls[2].args, { request: { repairId: 12, idempotencyKey: 'a1', actorLabel: 'Counter', note: null } });
  assert.deepEqual(calls[8].args, { request: { repairId: 12, repairPartId: 40, quantity: 1, idempotencyKey: 'c1' } });
});

test('browser preview performs no quote, write, approval, or inventory invoke', async () => {
  const { calls, client } = makeHarness({ runningInsideTauri: false });
  assert.equal(await client.getEstimate(12, 2), null);
  for (const attempt of [
    () => client.quoteEstimate({ repairId: 12, repairDiscountMinor: 0 }),
    () => client.approveEstimate({ repairId: 12, idempotencyKey: 'a1', actorLabel: null, note: null }),
    () => client.rejectEstimate({ repairId: 12, idempotencyKey: 'r1', actorLabel: null, note: null }),
    () => client.upsertLaborLine({ repairId: 12 }),
    () => client.removeLaborLine({ repairId: 12, lineId: 1 }),
    () => client.upsertPart({ repairId: 12 }),
    () => client.removeUnconsumedPart({ repairId: 12, lineId: 1 }),
    () => client.consumePart({ repairId: 12, repairPartId: 1, quantity: 1, idempotencyKey: 'c1' }),
    () => client.restorePart({ repairId: 12, repairPartId: 1, originalConsumeEventId: 1, quantity: 1, idempotencyKey: 'x1' }),
  ]) {
    await assert.rejects(attempt, (error) => error.code === 'browser_preview_disabled');
  }
  assert.deepEqual(calls, []);
});

test('draft-only editing is gated by current revision status', () => {
  assert.equal(canEditDraftEstimate(estimateDetail), true);
  const approvedDetail = {
    ...estimateDetail,
    status: 'approved',
    approvedEstimateRevision: 2,
    estimates: estimateDetail.estimates.map((rev) => (rev.revisionNumber === 2 ? { ...rev, status: 'approved' } : rev)),
  };
  assert.equal(canEditDraftEstimate(approvedDetail), false);
  assert.equal(isReadOnlyRevision(currentEstimateRevision(approvedDetail)), true);
  assert.equal(isReadOnlyRevision({ status: 'superseded' }), true);
  assert.equal(isReadOnlyRevision({ status: 'draft' }), false);
  const terminal = { ...estimateDetail, status: 'estimate_rejected' };
  assert.equal(canEditDraftEstimate(terminal), false);
});

test('money and quantity parsing reject bad shapes and preserve minor units', () => {
  assert.deepEqual(parseMoneyToMinor('15.50'), { value: 1550 });
  assert.deepEqual(parseMoneyToMinor('7'), { value: 700 });
  assert.ok(parseMoneyToMinor('').error);
  assert.ok(parseMoneyToMinor('1.234').error);
  assert.ok(parseMoneyToMinor('-3').error);
  assert.deepEqual(parseOptionalMoneyToMinor(''), { value: 0 });
});

test('labor and part validation build backend-shaped requests and bound discounts', () => {
  const labor = validateLaborLineForm({ description: ' Screen swap ', quantity: '2', unitPrice: '10.00', lineDiscount: '1.00' });
  assert.equal(labor.valid, true);
  assert.deepEqual(labor.request, { description: 'Screen swap', quantityUnits: 2, unitPriceMinor: 1000, lineDiscountMinor: 100 });
  const tooMuchDiscount = validateLaborLineForm({ description: 'x', quantity: '1', unitPrice: '5.00', lineDiscount: '9.00' });
  assert.equal(tooMuchDiscount.valid, false);
  assert.ok(tooMuchDiscount.errors.lineDiscount);

  const part = validatePartLineForm({ itemId: 5, itemName: 'ignored', requestedQuantity: '2', sellingPrice: '7.50', lineDiscount: '0' });
  assert.deepEqual(part.request, { itemId: 5, itemName: null, requestedQuantity: 2, unitSellingPriceMinor: 750, lineDiscountMinor: 0 });
  const missingItem = validatePartLineForm({ itemId: '', itemName: '', requestedQuantity: '1', sellingPrice: '1.00', lineDiscount: '0' });
  assert.equal(missingItem.valid, false);
  assert.ok(missingItem.errors.item);
});

test('authoritative quote freshness requires an exact intent match', () => {
  const intent = { labor: estimateDetail.labor, parts: estimateDetail.parts, discountMinor: 0, revisionNumber: 2 };
  const goodQuote = { revisionNumber: 2, repairDiscountMinor: 0, laborSubtotalMinor: 500, partsSubtotalMinor: 1500, grandTotalMinor: 2000 };
  assert.equal(quoteMatchesIntent(goodQuote, intent), true);
  // A stale quote computed for a different discount must not enable approval.
  assert.equal(quoteMatchesIntent({ ...goodQuote, repairDiscountMinor: 100 }, intent), false);
  // A quote from a superseded revision is rejected.
  assert.equal(quoteMatchesIntent({ ...goodQuote, revisionNumber: 1 }, intent), false);
  assert.equal(quoteMatchesIntent(null, intent), false);
  // Signature changes whenever a line total or discount changes.
  const base = estimateIntentSignature(intent);
  assert.notEqual(base, estimateIntentSignature({ ...intent, discountMinor: 100 }));
  assert.notEqual(base, estimateIntentSignature({ ...intent, labor: [{ id: 30, lineTotalMinor: 600 }] }));
});

test('approval requires awaiting_approval with a draft revision', () => {
  assert.equal(canApproveEstimate(estimateDetail), true);
  assert.equal(canRejectEstimate(estimateDetail), true);
  assert.equal(canApproveEstimate({ ...estimateDetail, status: 'approved' }), false);
  const nonDraft = { ...estimateDetail, estimates: estimateDetail.estimates.map((rev) => (rev.revisionNumber === 2 ? { ...rev, status: 'approved' } : rev)) };
  assert.equal(canApproveEstimate(nonDraft), false);
});

test('idempotency keys reuse for exact retry and regenerate when intent changes', () => {
  let counter = 0;
  const generate = () => `uuid-${++counter}`;
  const scopeA = JSON.stringify({ op: 'approve', repairId: 12, note: null });
  const first = nextIdempotencyKey(null, scopeA, generate);
  assert.equal(first.key, 'uuid-1');
  const retry = nextIdempotencyKey(first.cache, scopeA, generate);
  assert.equal(retry.key, 'uuid-1'); // exact retry reuses key
  const scopeB = JSON.stringify({ op: 'approve', repairId: 12, note: 'changed' });
  const changed = nextIdempotencyKey(retry.cache, scopeB, generate);
  assert.equal(changed.key, 'uuid-2'); // intent change regenerates
});

test('proposed parts imply no stock deduction and inventory flags are explicit', () => {
  const proposed = estimateDetail.parts[0];
  assert.equal(proposed.consumedQuantity, 0);
  assert.equal(remainingConsumable(proposed), 2);
  assert.equal(partMovesInventory(proposed), true);
  assert.equal(partMovesInventory({ trackStockSnapshot: false, isServiceSnapshot: true }), false);
  const estimateTabSource = repairsSource.slice(repairsSource.indexOf('function EstimateTab'), repairsSource.indexOf('function QuoteTotals'));
  assert.match(estimateTabSource, /Proposed only/);
  assert.match(estimateTabSource, /stock is not consumed/i);
});

test('consume and restore quantities are bounded and no optimistic stock is applied', () => {
  const part = { requestedQuantity: 2, consumedQuantity: 1, restoredQuantity: 0 };
  assert.equal(validateConsumeQuantity(1, part).valid, true);
  assert.equal(validateConsumeQuantity(2, part).valid, false); // exceeds remaining requested
  assert.equal(validateConsumeQuantity(0, part).valid, false);

  const detail = { partEvents: [{ id: 9, eventType: 'consume', repairPartId: 40, quantity: 2 }, { id: 10, eventType: 'restore', originalConsumeEventId: 9, quantity: 1 }] };
  const consumeEvent = detail.partEvents[0];
  assert.equal(remainingRestorableEvent(detail, consumeEvent), 1);
  assert.equal(validateRestoreQuantity(1, detail, consumeEvent).valid, true);
  assert.equal(validateRestoreQuantity(2, detail, consumeEvent).valid, false); // exceeds unrestored
  assert.equal(canConsumeRepairParts({ status: 'approved' }), true);
  assert.equal(canConsumeRepairParts({ status: 'ready' }), false);
  assert.equal(canRestoreRepairParts({ status: 'in_progress' }), true);
  assert.equal(canRestoreRepairParts({ status: 'delivered' }), false);

  // No optimistic stock update: every consume/restore handler reloads detail.
  const detailViewSource = repairsSource.slice(repairsSource.indexOf('const submitPartAction'), repairsSource.indexOf('return (', repairsSource.indexOf('const submitPartAction')));
  assert.match(detailViewSource, /reloadAfter/);
  assert.doesNotMatch(detailViewSource, /setDetail\(/);
});

test('repair detail renders four tabs and hides estimate editing behind desktop', () => {
  assert.match(repairsSource, /role="tablist"/);
  for (const label of ['Overview', 'Estimate', 'Parts & Inventory', 'Timeline / Documents']) {
    assert.ok(repairsSource.includes(label), `missing tab ${label}`);
  }
  assert.match(repairsSource, /function EstimateTab/);
  assert.match(repairsSource, /function PartsTab/);
  assert.match(repairsSource, /function TimelineTab/);
  assert.match(repairsSource, /Repair Pipeline/); // pipeline remains the default page
});

test('approval uses shared Dialog with a fresh-quote guard', () => {
  const approveSection = repairsSource.slice(repairsSource.indexOf('title="Approve estimate"'), repairsSource.indexOf('title="Reject estimate"'));
  assert.match(approveSection, /fresh authoritative quote/i);
  assert.match(approveSection, /disabled=\{!approveReady\(\)\}/);
});

test('nextLaborLineNumber advances beyond existing lines', () => {
  assert.equal(nextLaborLineNumber([{ lineNumber: 1 }, { lineNumber: 3 }]), 4);
  assert.equal(nextLaborLineNumber([]), 1);
});
