import assert from 'node:assert/strict';
import test from 'node:test';
import {
  ACCESS_STATES,
  REPAIR_COMMANDS,
  accessStateLabel,
  buildRepairListParams,
  canEditDiagnosis,
  canEditIntake,
  containsAccessSecret,
  createRepairsClient,
  progressActionsForStatus,
  renderJobSheetFields,
  statusLabel,
  validateDiagnosisForm,
  validateRepairIntakeForm,
} from '../lib/repairsClientCore.mjs';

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

test('repair command names stay aligned with the backend', () => {
  assert.deepEqual(REPAIR_COMMANDS, {
    listRepairs: 'list_repairs',
    getRepair: 'get_repair',
    createRepair: 'create_repair',
    updateRepairIntake: 'update_repair_intake',
    updateRepairDiagnosis: 'update_repair_diagnosis',
    changeRepairProgressStatus: 'change_repair_progress_status',
    getRepairJobSheet: 'get_repair_job_sheet',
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
