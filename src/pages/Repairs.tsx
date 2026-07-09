import { useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowLeft,
  ClipboardList,
  FileText,
  Loader2,
  Plus,
  RefreshCw,
  Save,
  UserPlus,
  Wrench,
} from 'lucide-react';
import { Badge, Button, Dialog, EmptyState, ErrorState, Input, LoadingState, SearchInput, Select } from '../components/ui';
import { PaginationBar } from '../components/inventory/PaginationBar';
import { isRunningInsideTauri, type ClientError } from '../lib/tauriClient';
import {
  ACCESS_STATES,
  buildRepairListParams,
  canEditDiagnosis,
  canEditIntake,
  emptyRepairListParams,
  progressActionsForStatus,
  renderJobSheetFields,
  statusLabel,
  validateDiagnosisForm,
  validateRepairIntakeForm,
  accessStateLabel,
} from '../lib/repairsClientCore.mjs';
import {
  repairsClient,
  type CreateRepairRequest,
  type RepairAccessState,
  type RepairDetail,
  type RepairDocument,
  type RepairJob,
  type RepairStatus,
  type UpdateRepairIntakeRequest,
} from '../lib/repairsClient';
import { salesClient, type SaleCustomer } from '../lib/salesClient';

interface IntakeForm {
  customerId: string;
  deviceType: string;
  deviceBrand: string;
  deviceModel: string;
  deviceColor: string;
  imeiSerial: string;
  reportedFault: string;
  intakeCondition: string;
  accessoriesReceived: string;
  accessState: RepairAccessState | '';
  technicianLabel: string;
  cashierLabel: string;
  internalNotes: string;
  customerVisibleNotes: string;
  estimatedCompletionDate: string;
}

interface CustomerForm {
  name: string;
  phone: string;
  email: string;
  address: string;
  notes: string;
}

const PAGE_SIZE = 25;
const emptyCustomerForm: CustomerForm = { name: '', phone: '', email: '', address: '', notes: '' };
const emptyIntakeForm: IntakeForm = {
  customerId: '',
  deviceType: '',
  deviceBrand: '',
  deviceModel: '',
  deviceColor: '',
  imeiSerial: '',
  reportedFault: '',
  intakeCondition: '',
  accessoriesReceived: '',
  accessState: 'device_supplied_unlocked',
  technicianLabel: '',
  cashierLabel: 'Counter',
  internalNotes: '',
  customerVisibleNotes: '',
  estimatedCompletionDate: '',
};

const statusOptions = [
  { value: '', label: 'All statuses' },
  ...[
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
  ].map((status) => ({ value: status, label: statusLabel(status) })),
];

const accessOptions = ACCESS_STATES.map((option: { value: string; label: string }) => option);

const formatDate = (value: string | null | undefined) => {
  if (!value) return 'Not set';
  const date = new Date(value);
  return Number.isNaN(date.valueOf())
    ? value
    : new Intl.DateTimeFormat('en-PK', { dateStyle: 'medium' }).format(date);
};

const formatDateTime = (value: string | null | undefined) => {
  if (!value) return 'Not set';
  const date = new Date(value);
  return Number.isNaN(date.valueOf())
    ? value
    : new Intl.DateTimeFormat('en-PK', { dateStyle: 'medium', timeStyle: 'short' }).format(date);
};

const formatMoney = (amount: number | null | undefined, currency = 'PKR') =>
  typeof amount === 'number'
    ? new Intl.NumberFormat('en-PK', { style: 'currency', currency, maximumFractionDigits: 0 }).format(amount / 100)
    : 'Not set';

const estimateStatusLabel = (status: string | null | undefined) =>
  ({
    draft: 'Draft',
    quoted: 'Quoted',
    approved: 'Approved',
    superseded: 'Superseded',
    rejected: 'Rejected',
  })[status ?? ''] ?? 'Not set';

const clean = (value: string) => value.trim() || null;
const makeIdempotencyKey = () => crypto.randomUUID();

function TextArea({
  label,
  value,
  onChange,
  rows = 3,
  error,
}: {
  label: string;
  value: string;
  rows?: number;
  error?: string;
  onChange: (value: string) => void;
}) {
  return (
    <label className="flex w-full flex-col gap-2 text-sm font-medium text-pos-muted">
      <span>{label}</span>
      <textarea
        value={value}
        rows={rows}
        aria-invalid={Boolean(error)}
        onChange={(event) => onChange(event.target.value)}
        className="min-h-24 rounded-lg border border-pos-border bg-pos-ink px-3 py-2 text-sm text-pos-text placeholder:text-pos-muted/75 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-pos-focus focus-visible:ring-offset-2 focus-visible:ring-offset-pos-bg disabled:cursor-not-allowed disabled:opacity-55"
      />
      {error && <span className="text-xs text-pos-danger">{error}</span>}
    </label>
  );
}

function FieldError({ message }: { message?: string }) {
  return message ? <span className="mt-1 block text-xs text-pos-danger">{message}</span> : null;
}

function StatusBadge({ status }: { status: RepairStatus }) {
  const tone =
    status === 'ready'
      ? 'success'
      : ['cancelled', 'unrepairable', 'estimate_rejected'].includes(status)
        ? 'danger'
        : ['awaiting_approval', 'awaiting_part'].includes(status)
          ? 'warning'
          : status === 'approved' || status === 'in_progress'
            ? 'accent'
            : 'neutral';
  return <Badge tone={tone}>{statusLabel(status)}</Badge>;
}

function SummaryRow({ label, value }: { label: string; value: string | number | null | undefined }) {
  return (
    <div className="flex min-h-8 items-start justify-between gap-4 border-b border-pos-border/70 py-2 text-sm last:border-0">
      <span className="text-pos-muted">{label}</span>
      <span className="max-w-[65%] text-right font-medium text-pos-text">{value || 'Not set'}</span>
    </div>
  );
}

export function Repairs() {
  const desktopEnabled = isRunningInsideTauri();
  const [filters, setFilters] = useState({ ...emptyRepairListParams });
  const [limit, setLimit] = useState(PAGE_SIZE);
  const [offset, setOffset] = useState(0);
  const [page, setPage] = useState<{ items: RepairJob[]; total: number; limit: number; offset: number; previewUnavailable?: boolean } | null>(null);
  const [listLoading, setListLoading] = useState(true);
  const [listError, setListError] = useState<string | null>(null);
  const [refreshKey, setRefreshKey] = useState(0);

  const [customers, setCustomers] = useState<SaleCustomer[]>([]);
  const [customerSearch, setCustomerSearch] = useState('');
  const [customersLoading, setCustomersLoading] = useState(false);

  const [intakeOpen, setIntakeOpen] = useState(false);
  const [intakeForm, setIntakeForm] = useState<IntakeForm>(emptyIntakeForm);
  const [intakeErrors, setIntakeErrors] = useState<Record<string, string | undefined>>({});
  const [intakeError, setIntakeError] = useState<string | null>(null);
  const [intakeSaving, setIntakeSaving] = useState(false);

  const [customerDialogOpen, setCustomerDialogOpen] = useState(false);
  const [customerForm, setCustomerForm] = useState<CustomerForm>(emptyCustomerForm);
  const [customerSaving, setCustomerSaving] = useState(false);
  const [customerError, setCustomerError] = useState<string | null>(null);

  const [selectedId, setSelectedId] = useState<number | null>(null);
  const [detail, setDetail] = useState<RepairDetail | null>(null);
  const [detailLoading, setDetailLoading] = useState(false);
  const [detailError, setDetailError] = useState<string | null>(null);
  const [detailSuccess, setDetailSuccess] = useState<string | null>(null);
  const [jobSheet, setJobSheet] = useState<RepairDocument | null>(null);
  const [jobSheetError, setJobSheetError] = useState<string | null>(null);
  const [intakeEdit, setIntakeEdit] = useState<IntakeForm>(emptyIntakeForm);
  const [diagnosisEdit, setDiagnosisEdit] = useState({ diagnosis: '', internalNotes: '', customerVisibleNotes: '' });
  const [saveBusy, setSaveBusy] = useState<string | null>(null);
  const [statusNote, setStatusNote] = useState('');
  const [statusActor, setStatusActor] = useState('Counter');
  const listHeadingRef = useRef<HTMLHeadingElement>(null);

  const customerOptions = useMemo(
    () =>
      customers.map((customer) => ({
        value: String(customer.id),
        label: `${customer.name}${customer.phone ? ` - ${customer.phone}` : ''}`,
      })),
    [customers],
  );
  const selectedCustomer = customers.find((customer) => String(customer.id) === intakeForm.customerId);
  const hasFilters = Boolean(filters.search || filters.status || filters.dateFrom || filters.dateTo);

  const refreshList = () => setRefreshKey((key) => key + 1);

  useEffect(() => {
    let cancelled = false;
    setListLoading(true);
    setListError(null);
    repairsClient
      .list(buildRepairListParams(filters, { limit, offset }))
      .then((nextPage) => {
        if (!cancelled) setPage(nextPage);
      })
      .catch((err: ClientError) => {
        if (!cancelled) setListError(err.message);
      })
      .finally(() => {
        if (!cancelled) setListLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [filters, limit, offset, refreshKey]);

  useEffect(() => {
    let cancelled = false;
    setCustomersLoading(true);
    salesClient
      .searchCustomers({ search: customerSearch, limit: 30, offset: 0 })
      .then((customerPage) => {
        if (!cancelled) setCustomers(customerPage.items);
      })
      .catch(() => undefined)
      .finally(() => {
        if (!cancelled) setCustomersLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [customerSearch, refreshKey]);

  const loadDetail = async (id: number, options: { preserveSuccess?: boolean } = {}) => {
    setDetailLoading(true);
    setDetailError(null);
    setJobSheetError(null);
    if (!options.preserveSuccess) setDetailSuccess(null);
    try {
      const next = await repairsClient.get(id);
      setDetail(next);
      if (next) {
        setIntakeEdit(detailToIntakeForm(next));
        setDiagnosisEdit({
          diagnosis: next.diagnosis ?? '',
          internalNotes: next.internalNotes ?? '',
          customerVisibleNotes: next.customerVisibleNotes ?? '',
        });
      }
      const sheet = await repairsClient.getJobSheet(id);
      setJobSheet(sheet);
    } catch (err) {
      setDetailError((err as ClientError).message);
    } finally {
      setDetailLoading(false);
    }
  };

  useEffect(() => {
    if (selectedId === null) {
      return;
    }
    void loadDetail(selectedId);
  }, [selectedId]);

  const setFilter = (field: keyof typeof filters, value: string) => {
    setFilters((current) => ({ ...current, [field]: value }));
    setOffset(0);
  };

  const openIntake = () => {
    setIntakeForm(emptyIntakeForm);
    setIntakeErrors({});
    setIntakeError(null);
    setIntakeOpen(true);
  };

  const submitIntake = async () => {
    setIntakeError(null);
    const result = validateRepairIntakeForm(intakeForm);
    if (!result.valid) {
      setIntakeErrors(result.errors as unknown as Record<string, string | undefined>);
      return;
    }
    if (!desktopEnabled || intakeSaving) {
      setIntakeError('Persistent repair actions require the desktop app.');
      return;
    }
    setIntakeSaving(true);
    try {
      const request = result.request as Omit<CreateRepairRequest, 'idempotencyKey'>;
      const created = await repairsClient.create({
        ...request,
        idempotencyKey: makeIdempotencyKey(),
      });
      setIntakeOpen(false);
      setIntakeForm(emptyIntakeForm);
      setDetailSuccess(`Created ${created.repairNumber}.`);
      refreshList();
      setSelectedId(created.id);
    } catch (err) {
      setIntakeError((err as ClientError).message);
    } finally {
      setIntakeSaving(false);
    }
  };

  const submitCustomer = async () => {
    setCustomerError(null);
    if (!desktopEnabled) {
      setCustomerError('Customer persistence requires the desktop app.');
      return;
    }
    if (!customerForm.name.trim()) {
      setCustomerError('Customer name is required.');
      return;
    }
    setCustomerSaving(true);
    try {
      const created = await salesClient.createCustomer({
        name: customerForm.name.trim(),
        phone: clean(customerForm.phone),
        email: clean(customerForm.email),
        address: clean(customerForm.address),
        notes: clean(customerForm.notes),
      });
      const customerPage = await salesClient.searchCustomers({ search: created.name, limit: 30, offset: 0 });
      setCustomers(customerPage.items.some((customer) => customer.id === created.id) ? customerPage.items : [created, ...customerPage.items]);
      setIntakeForm((current) => ({ ...current, customerId: String(created.id) }));
      setCustomerForm(emptyCustomerForm);
      setCustomerDialogOpen(false);
    } catch (err) {
      setCustomerError((err as ClientError).message);
    } finally {
      setCustomerSaving(false);
    }
  };

  const saveIntakeEdit = async () => {
    if (!detail || saveBusy) return;
    const result = validateRepairIntakeForm(intakeEdit, { requireCustomer: false });
    if (!result.valid) {
      setDetailError(Object.values(result.errors)[0] ?? 'Please correct the intake fields.');
      return;
    }
    setSaveBusy('intake');
    setDetailError(null);
    setDetailSuccess(null);
    try {
      await repairsClient.updateIntake(detail.id, result.request as UpdateRepairIntakeRequest);
      await loadDetail(detail.id, { preserveSuccess: true });
      setDetailSuccess('Intake saved.');
      refreshList();
    } catch (err) {
      if ((err as ClientError).code === 'invalid_state' || (err as ClientError).code === 'conflict') {
        setDetailError('This repair changed status before save. The latest repair has been loaded; your typed values remain in the edit fields.');
        await loadDetail(detail.id);
      } else {
        setDetailError((err as ClientError).message);
      }
    } finally {
      setSaveBusy(null);
    }
  };

  const saveDiagnosis = async () => {
    if (!detail || saveBusy) return;
    setSaveBusy('diagnosis');
    setDetailError(null);
    setDetailSuccess(null);
    try {
      await repairsClient.updateDiagnosis(detail.id, validateDiagnosisForm(diagnosisEdit));
      await loadDetail(detail.id, { preserveSuccess: true });
      setDetailSuccess('Diagnosis saved.');
      refreshList();
    } catch (err) {
      if ((err as ClientError).code === 'invalid_state' || (err as ClientError).code === 'conflict') {
        setDetailError('This repair changed status before save. The latest repair has been loaded; your typed values remain in the edit fields.');
        await loadDetail(detail.id);
      } else {
        setDetailError((err as ClientError).message);
      }
    } finally {
      setSaveBusy(null);
    }
  };

  const changeStatus = async (status: RepairStatus, confirm: boolean) => {
    if (!detail || saveBusy) return;
    const label = statusLabel(status);
    if (confirm && !window.confirm(`Change status to ${label}?`)) {
      return;
    }
    setSaveBusy(status);
    setDetailError(null);
    setDetailSuccess(null);
    try {
      await repairsClient.changeProgressStatus({
        repairId: detail.id,
        status,
        actorLabel: clean(statusActor),
        note: clean(statusNote),
      });
      setStatusNote('');
      await loadDetail(detail.id, { preserveSuccess: true });
      setDetailSuccess(`Status changed to ${label}.`);
      refreshList();
    } catch (err) {
      if ((err as ClientError).code === 'invalid_state' || (err as ClientError).code === 'conflict') {
        setDetailError('Status changed elsewhere or this transition is no longer allowed. The repair has been refreshed.');
        await loadDetail(detail.id);
      } else {
        setDetailError((err as ClientError).message);
      }
    } finally {
      setSaveBusy(null);
    }
  };

  if (selectedId !== null) {
    return (
      <RepairDetailView
        desktopEnabled={desktopEnabled}
        detail={detail}
        jobSheet={jobSheet}
        loading={detailLoading}
        error={detailError}
        success={detailSuccess}
        intakeEdit={intakeEdit}
        diagnosisEdit={diagnosisEdit}
        saveBusy={saveBusy}
        statusActor={statusActor}
        statusNote={statusNote}
        jobSheetError={jobSheetError}
        onBack={() => {
          setSelectedId(null);
          setDetail(null);
          setTimeout(() => listHeadingRef.current?.focus(), 0);
        }}
        onRefresh={() => selectedId !== null && void loadDetail(selectedId)}
        onIntakeChange={(patch) => setIntakeEdit((current) => ({ ...current, ...patch }))}
        onDiagnosisChange={(patch) => setDiagnosisEdit((current) => ({ ...current, ...patch }))}
        onSaveIntake={saveIntakeEdit}
        onSaveDiagnosis={saveDiagnosis}
        onStatusActor={setStatusActor}
        onStatusNote={setStatusNote}
        onChangeStatus={changeStatus}
      />
    );
  }

  return (
    <div className="mx-auto flex h-full w-full max-w-[1600px] flex-col gap-5 overflow-x-hidden">
      <div className="flex flex-col justify-between gap-3 lg:flex-row lg:items-start">
        <div>
          <Badge tone={desktopEnabled ? 'success' : 'warning'}>
            {desktopEnabled ? 'Repair backend ready' : 'Browser preview'}
          </Badge>
          <h2 ref={listHeadingRef} tabIndex={-1} className="mt-2 text-2xl font-semibold text-pos-text focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-pos-focus">
            Repairs
          </h2>
          <p className="mt-1 max-w-3xl text-sm text-pos-muted">
            Track repair intake, diagnosis, job sheets, and safe progress states without touching payment, delivery, or stock workflows.
          </p>
          {!desktopEnabled && (
            <p className="mt-2 rounded-lg border border-pos-warning/35 bg-pos-warning/10 px-3 py-2 text-sm text-pos-warning">
              Browser Preview shows no persisted repair data. Create, save, customer creation, and status changes require the desktop app.
            </p>
          )}
        </div>
        <div className="flex flex-wrap gap-2">
          <Button icon={<RefreshCw size={16} />} onClick={refreshList} disabled={listLoading}>
            Refresh
          </Button>
          <Button variant="primary" icon={<Plus size={16} />} onClick={openIntake} disabled={!desktopEnabled}>
            New repair
          </Button>
        </div>
      </div>

      <section className="rounded-lg border border-pos-border bg-pos-surface">
        <div className="grid gap-3 border-b border-pos-border p-4 lg:grid-cols-[minmax(240px,1fr)_180px_150px_150px_auto]">
          <SearchInput
            label="Search repairs"
            placeholder="Repair number, customer, phone, device, IMEI/serial"
            value={filters.search}
            onChange={(event) => setFilter('search', event.target.value)}
          />
          <Select
            aria-label="Status filter"
            value={filters.status}
            options={statusOptions}
            onChange={(event) => setFilter('status', event.target.value)}
          />
          <Input label="Created from" type="date" value={filters.dateFrom} onChange={(event) => setFilter('dateFrom', event.target.value)} />
          <Input label="Created to" type="date" value={filters.dateTo} onChange={(event) => setFilter('dateTo', event.target.value)} />
          <Button
            variant="ghost"
            onClick={() => {
              setFilters({ ...emptyRepairListParams });
              setOffset(0);
            }}
            disabled={!hasFilters}
          >
            Clear
          </Button>
        </div>

        {listLoading ? (
          <LoadingState label="Loading repairs" className="m-4" />
        ) : listError ? (
          <ErrorState className="m-4" title="Repairs could not load" message={listError} onRetry={refreshList} />
        ) : page?.items.length === 0 ? (
          <EmptyState
            className="m-4"
            icon={<ClipboardList size={22} />}
            title={page.previewUnavailable ? 'Repair data unavailable in Browser Preview' : hasFilters ? 'No matching repairs' : 'No repairs yet'}
            description={
              page.previewUnavailable
                ? 'Open the desktop app to read and create persistent repair jobs. No fake repair records are shown here.'
                : hasFilters
                  ? 'Clear filters or search for another repair number, customer, device, or IMEI/serial.'
                  : 'Create the first repair intake from the desktop app.'
            }
          />
        ) : (
          <>
            <div className="hidden overflow-x-auto lg:block">
              <table className="w-full min-w-[980px] text-left text-sm">
                <thead className="border-b border-pos-border bg-pos-ink text-xs uppercase tracking-wide text-pos-muted">
                  <tr>
                    <th className="px-4 py-3">Repair</th>
                    <th className="px-4 py-3">Customer</th>
                    <th className="px-4 py-3">Device</th>
                    <th className="px-4 py-3">Status</th>
                    <th className="px-4 py-3">Created</th>
                    <th className="px-4 py-3">Promised</th>
                    <th className="px-4 py-3 text-right">Total</th>
                    <th className="px-4 py-3 text-right">Balance</th>
                    <th className="px-4 py-3 text-right">Action</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-pos-border">
                  {page?.items.map((repair) => (
                    <tr key={repair.id} className="hover:bg-pos-panel/70">
                      <td className="px-4 py-3 font-semibold text-pos-text">{repair.repairNumber}</td>
                      <td className="px-4 py-3 text-pos-text">
                        {repair.customerNameSnapshot}
                        <span className="block text-xs text-pos-muted">{repair.customerPhoneSnapshot ?? 'No phone'}</span>
                      </td>
                      <td className="px-4 py-3 text-pos-text">
                        {repair.deviceBrand} {repair.deviceModel}
                        <span className="block text-xs text-pos-muted">{repair.deviceType}</span>
                      </td>
                      <td className="px-4 py-3"><StatusBadge status={repair.status} /></td>
                      <td className="px-4 py-3 text-pos-muted">{formatDate(repair.createdAt)}</td>
                      <td className="px-4 py-3 text-pos-muted">{formatDate(repair.estimatedCompletionDate)}</td>
                      <td className="px-4 py-3 text-right text-pos-text">{formatMoney(repair.finalGrandTotalMinor, repair.currencyCodeSnapshot ?? 'PKR')}</td>
                      <td className="px-4 py-3 text-right text-pos-text">{formatMoney(repair.finalCreditDueMinor, repair.currencyCodeSnapshot ?? 'PKR')}</td>
                      <td className="px-4 py-3 text-right">
                        <Button onClick={() => setSelectedId(repair.id)}>Open</Button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>

            <div className="grid gap-3 p-3 lg:hidden">
              {page?.items.map((repair) => (
                <button
                  key={repair.id}
                  type="button"
                  onClick={() => setSelectedId(repair.id)}
                  className="rounded-lg border border-pos-border bg-pos-ink p-4 text-left focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-pos-focus"
                >
                  <div className="flex items-start justify-between gap-3">
                    <div>
                      <p className="font-semibold text-pos-text">{repair.repairNumber}</p>
                      <p className="text-sm text-pos-muted">{repair.customerNameSnapshot}</p>
                    </div>
                    <StatusBadge status={repair.status} />
                  </div>
                  <p className="mt-3 text-sm text-pos-text">{repair.deviceBrand} {repair.deviceModel}</p>
                  <p className="text-xs text-pos-muted">Created {formatDate(repair.createdAt)} - Promised {formatDate(repair.estimatedCompletionDate)}</p>
                </button>
              ))}
            </div>

            {page && (
              <PaginationBar
                total={page.total}
                limit={limit}
                offset={offset}
                disabled={listLoading}
                onPrev={() => setOffset((current) => Math.max(0, current - limit))}
                onNext={() => setOffset((current) => current + limit)}
                onPageSize={(size) => {
                  setLimit(size);
                  setOffset(0);
                }}
              />
            )}
          </>
        )}
      </section>

      <IntakeOverlay
        open={intakeOpen}
        desktopEnabled={desktopEnabled}
        form={intakeForm}
        errors={intakeErrors}
        error={intakeError}
        saving={intakeSaving}
        customers={customerOptions}
        selectedCustomer={selectedCustomer}
        customerSearch={customerSearch}
        customersLoading={customersLoading}
        onCustomerSearch={setCustomerSearch}
        onChange={(patch) => {
          setIntakeForm((current) => ({ ...current, ...patch }));
          setIntakeErrors((current) => ({ ...current, ...Object.fromEntries(Object.keys(patch).map((key) => [key, undefined])) }));
        }}
        onClose={() => setIntakeOpen(false)}
        onSubmit={submitIntake}
        onAddCustomer={() => {
          setCustomerError(desktopEnabled ? null : 'Customer persistence requires the desktop app.');
          setCustomerDialogOpen(true);
        }}
      />

      <CustomerDialog
        open={customerDialogOpen}
        desktopEnabled={desktopEnabled}
        form={customerForm}
        error={customerError}
        saving={customerSaving}
        onChange={(patch) => setCustomerForm((current) => ({ ...current, ...patch }))}
        onClose={() => setCustomerDialogOpen(false)}
        onSubmit={submitCustomer}
      />
    </div>
  );
}

function detailToIntakeForm(detail: RepairDetail): IntakeForm {
  return {
    customerId: String(detail.customerId),
    deviceType: detail.deviceType ?? '',
    deviceBrand: detail.deviceBrand ?? '',
    deviceModel: detail.deviceModel ?? '',
    deviceColor: detail.deviceColor ?? '',
    imeiSerial: detail.imeiSerial ?? '',
    reportedFault: detail.reportedFault ?? '',
    intakeCondition: detail.intakeCondition ?? '',
    accessoriesReceived: detail.accessoriesReceived ?? '',
    accessState: detail.accessState,
    technicianLabel: detail.technicianLabelSnapshot ?? '',
    cashierLabel: detail.cashierLabelSnapshot ?? '',
    internalNotes: detail.internalNotes ?? '',
    customerVisibleNotes: detail.customerVisibleNotes ?? '',
    estimatedCompletionDate: detail.estimatedCompletionDate ?? '',
  };
}

function IntakeOverlay(props: {
  open: boolean;
  desktopEnabled: boolean;
  form: IntakeForm;
  errors: Record<string, string | undefined>;
  error: string | null;
  saving: boolean;
  customers: { value: string; label: string }[];
  selectedCustomer?: SaleCustomer;
  customerSearch: string;
  customersLoading: boolean;
  onCustomerSearch: (value: string) => void;
  onChange: (patch: Partial<IntakeForm>) => void;
  onClose: () => void;
  onSubmit: () => void;
  onAddCustomer: () => void;
}) {
  if (!props.open) return null;
  const submitDisabled = props.saving || !props.desktopEnabled;
  return (
    <div className="fixed inset-0 z-50 flex justify-end bg-black/75" role="presentation" onMouseDown={props.onClose}>
      <section
        role="dialog"
        aria-modal="true"
        aria-labelledby="repair-intake-title"
        aria-describedby="repair-intake-description"
        onMouseDown={(event) => event.stopPropagation()}
        className="flex h-full w-full max-w-5xl flex-col border-l border-pos-border bg-pos-surface shadow-xl"
      >
        <div className="border-b border-pos-border px-5 py-4">
          <div className="flex flex-wrap items-start justify-between gap-3">
            <div>
              <h2 id="repair-intake-title" className="text-xl font-semibold text-pos-text">New repair intake</h2>
              <p id="repair-intake-description" className="mt-1 text-sm text-pos-muted">
                Capture customer, device, and fault details. Estimate, payment, delivery, and stock actions come later.
              </p>
            </div>
            <Button variant="ghost" onClick={props.onClose} disabled={props.saving}>Close</Button>
          </div>
        </div>
        <div className="custom-scrollbar flex-1 overflow-y-auto p-5">
          {!props.desktopEnabled && (
            <p className="mb-4 rounded-lg border border-pos-warning/40 bg-pos-warning/10 p-3 text-sm text-pos-warning">
              Persistent repair actions require the desktop app. Create and customer quick-create are disabled in Browser Preview.
            </p>
          )}
          {props.error && (
            <p role="alert" aria-live="assertive" className="mb-4 rounded-lg border border-pos-danger/40 bg-pos-danger/10 p-3 text-sm text-pos-danger">
              {props.error}
            </p>
          )}
          <div className="grid gap-5 xl:grid-cols-[360px_minmax(0,1fr)]">
            <section className="rounded-lg border border-pos-border bg-pos-ink p-4">
              <div className="mb-3 flex items-center justify-between gap-3">
                <h3 className="font-semibold text-pos-text">Customer</h3>
                <Button icon={<UserPlus size={16} />} onClick={props.onAddCustomer} disabled={!props.desktopEnabled || props.saving}>
                  Add customer
                </Button>
              </div>
              <SearchInput
                label="Search customers"
                placeholder="Search saved customers"
                value={props.customerSearch}
                onChange={(event) => props.onCustomerSearch(event.target.value)}
              />
              <div className="mt-3">
                <Select
                  label="Saved customer"
                  value={props.form.customerId}
                  placeholder={props.customersLoading ? 'Loading customers...' : 'Select customer'}
                  options={props.customers}
                  aria-invalid={Boolean(props.errors.customerId)}
                  onChange={(event) => props.onChange({ customerId: event.target.value })}
                />
                <FieldError message={props.errors.customerId} />
              </div>
              <div className="mt-4 rounded-lg border border-pos-border bg-pos-surface p-3 text-sm">
                <p className="font-semibold text-pos-text">Selected customer</p>
                {props.selectedCustomer ? (
                  <p className="mt-1 text-pos-muted">{props.selectedCustomer.name}{props.selectedCustomer.phone ? ` - ${props.selectedCustomer.phone}` : ''}</p>
                ) : (
                  <p className="mt-1 text-pos-muted">No customer selected.</p>
                )}
              </div>
            </section>
            <section className="space-y-5">
              <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
                <div><Input label="Device type" value={props.form.deviceType} onChange={(event) => props.onChange({ deviceType: event.target.value })} /><FieldError message={props.errors.deviceType} /></div>
                <div><Input label="Brand" value={props.form.deviceBrand} onChange={(event) => props.onChange({ deviceBrand: event.target.value })} /><FieldError message={props.errors.deviceBrand} /></div>
                <div><Input label="Model" value={props.form.deviceModel} onChange={(event) => props.onChange({ deviceModel: event.target.value })} /><FieldError message={props.errors.deviceModel} /></div>
                <Input label="Color" value={props.form.deviceColor} onChange={(event) => props.onChange({ deviceColor: event.target.value })} />
                <Input label="IMEI or serial" value={props.form.imeiSerial} onChange={(event) => props.onChange({ imeiSerial: event.target.value })} />
                <Input label="Estimated completion" type="date" value={props.form.estimatedCompletionDate} onChange={(event) => props.onChange({ estimatedCompletionDate: event.target.value })} />
              </div>
              <div className="rounded-lg border border-pos-warning/35 bg-pos-warning/10 p-3 text-sm text-pos-warning">
                Do not record device PINs, passwords, unlock patterns, or account credentials.
              </div>
              <div className="grid gap-3 lg:grid-cols-2">
                <div>
                  <Select
                    label="Access state"
                    value={props.form.accessState}
                    options={accessOptions}
                    aria-invalid={Boolean(props.errors.accessState)}
                    onChange={(event) => props.onChange({ accessState: event.target.value as RepairAccessState })}
                  />
                  <FieldError message={props.errors.accessState} />
                </div>
                <Input label="Technician label" value={props.form.technicianLabel} onChange={(event) => props.onChange({ technicianLabel: event.target.value })} />
              </div>
              <div className="grid gap-3 lg:grid-cols-2">
                <TextArea label="Reported fault" value={props.form.reportedFault} error={props.errors.reportedFault} onChange={(value) => props.onChange({ reportedFault: value })} />
                <TextArea label="Intake physical condition" value={props.form.intakeCondition} onChange={(value) => props.onChange({ intakeCondition: value })} />
                <TextArea label="Accessories received" value={props.form.accessoriesReceived} onChange={(value) => props.onChange({ accessoriesReceived: value })} />
                <TextArea label="Customer-visible notes" value={props.form.customerVisibleNotes} onChange={(value) => props.onChange({ customerVisibleNotes: value })} />
                <div className="lg:col-span-2">
                  <TextArea label="Internal notes" value={props.form.internalNotes} onChange={(value) => props.onChange({ internalNotes: value })} />
                </div>
              </div>
            </section>
          </div>
        </div>
        <div className="flex flex-wrap justify-end gap-2 border-t border-pos-border bg-pos-ink px-5 py-4">
          <Button variant="ghost" onClick={props.onClose} disabled={props.saving}>Cancel</Button>
          <Button variant="primary" icon={props.saving ? <Loader2 size={16} className="motion-safe:animate-spin" /> : <Plus size={16} />} onClick={props.onSubmit} disabled={submitDisabled}>
            {props.saving ? 'Creating...' : 'Create repair'}
          </Button>
        </div>
      </section>
    </div>
  );
}

function CustomerDialog(props: {
  open: boolean;
  desktopEnabled: boolean;
  form: CustomerForm;
  error: string | null;
  saving: boolean;
  onChange: (patch: Partial<CustomerForm>) => void;
  onClose: () => void;
  onSubmit: () => void;
}) {
  return (
    <Dialog
      open={props.open}
      title="Add customer"
      onClose={props.onClose}
      footer={
        <div className="flex flex-wrap justify-end gap-2">
          <Button variant="ghost" onClick={props.onClose} disabled={props.saving}>Cancel</Button>
          <Button variant="primary" icon={<UserPlus size={16} />} onClick={props.onSubmit} disabled={props.saving || !props.desktopEnabled}>
            {props.saving ? 'Saving...' : 'Create customer'}
          </Button>
        </div>
      }
    >
      {!props.desktopEnabled && <p className="mb-4 rounded-lg border border-pos-warning/40 bg-pos-warning/10 p-3 text-sm text-pos-warning">Customer persistence requires the desktop app.</p>}
      {props.error && <p role="alert" className="mb-4 rounded-lg border border-pos-danger/40 bg-pos-danger/10 p-3 text-sm text-pos-danger">{props.error}</p>}
      <div className="space-y-3" aria-busy={props.saving}>
        <Input label="Name" value={props.form.name} onChange={(event) => props.onChange({ name: event.target.value })} required />
        <Input label="Phone" value={props.form.phone} onChange={(event) => props.onChange({ phone: event.target.value })} />
        <Input label="Email" type="email" value={props.form.email} onChange={(event) => props.onChange({ email: event.target.value })} />
        <Input label="Address" value={props.form.address} onChange={(event) => props.onChange({ address: event.target.value })} />
        <TextArea label="Notes" value={props.form.notes} onChange={(value) => props.onChange({ notes: value })} />
      </div>
    </Dialog>
  );
}

function RepairDetailView(props: {
  desktopEnabled: boolean;
  detail: RepairDetail | null;
  jobSheet: RepairDocument | null;
  loading: boolean;
  error: string | null;
  success: string | null;
  intakeEdit: IntakeForm;
  diagnosisEdit: { diagnosis: string; internalNotes: string; customerVisibleNotes: string };
  saveBusy: string | null;
  statusActor: string;
  statusNote: string;
  jobSheetError: string | null;
  onBack: () => void;
  onRefresh: () => void;
  onIntakeChange: (patch: Partial<IntakeForm>) => void;
  onDiagnosisChange: (patch: Partial<{ diagnosis: string; internalNotes: string; customerVisibleNotes: string }>) => void;
  onSaveIntake: () => void;
  onSaveDiagnosis: () => void;
  onStatusActor: (value: string) => void;
  onStatusNote: (value: string) => void;
  onChangeStatus: (status: RepairStatus, confirm: boolean) => void;
}) {
  const detail = props.detail;
  if (props.loading && !detail) return <LoadingState label="Loading repair detail" />;
  if (props.error && !detail) return <ErrorState title="Repair could not load" message={props.error} onRetry={props.onRefresh} />;
  if (!detail) return <EmptyState title="Repair not found" description="The selected repair could not be loaded." />;
  const currency = detail.currencyCodeSnapshot ?? 'PKR';
  const actions = progressActionsForStatus(detail.status) as { status: RepairStatus; label: string; confirm: boolean }[];
  const latestEstimate = detail.estimates?.[0];
  const jobFields = renderJobSheetFields(props.jobSheet);

  return (
    <div className="mx-auto flex w-full max-w-[1600px] flex-col gap-5 overflow-x-hidden">
      <div className="flex flex-col justify-between gap-3 lg:flex-row lg:items-start">
        <div>
          <Button variant="ghost" icon={<ArrowLeft size={16} />} onClick={props.onBack}>Back to list</Button>
          <div className="mt-3 flex flex-wrap items-center gap-3">
            <h2 className="text-2xl font-semibold text-pos-text">{detail.repairNumber}</h2>
            <StatusBadge status={detail.status} />
          </div>
          <p className="mt-1 text-sm text-pos-muted">
            {detail.customerNameSnapshot} - {detail.deviceBrand} {detail.deviceModel} - Created {formatDate(detail.createdAt)} - Promised {formatDate(detail.estimatedCompletionDate)}
          </p>
        </div>
        <Button icon={<RefreshCw size={16} />} onClick={props.onRefresh} disabled={props.loading}>Refresh</Button>
      </div>
      {!props.desktopEnabled && <p className="rounded-lg border border-pos-warning/35 bg-pos-warning/10 p-3 text-sm text-pos-warning">Persistent repair actions require the desktop app. Save and status actions are disabled in Browser Preview.</p>}
      {props.success && <p role="status" className="rounded-lg border border-pos-success/35 bg-pos-success/10 p-3 text-sm text-pos-success">{props.success}</p>}
      {props.error && <p role="alert" className="rounded-lg border border-pos-danger/35 bg-pos-danger/10 p-3 text-sm text-pos-danger">{props.error}</p>}

      <div className="grid gap-5 xl:grid-cols-[minmax(0,65%)_minmax(340px,35%)]">
        <main className="space-y-5">
          <section className="rounded-lg border border-pos-border bg-pos-surface p-4">
            <h3 className="mb-3 text-lg font-semibold text-pos-text">Customer</h3>
            <SummaryRow label="Name snapshot" value={detail.customerNameSnapshot} />
            <SummaryRow label="Phone snapshot" value={detail.customerPhoneSnapshot} />
          </section>

          <section className="rounded-lg border border-pos-border bg-pos-surface p-4">
            <h3 className="mb-3 text-lg font-semibold text-pos-text">Device and intake</h3>
            <div className="grid gap-3 md:grid-cols-2">
              <Input label="Device type" value={props.intakeEdit.deviceType} onChange={(event) => props.onIntakeChange({ deviceType: event.target.value })} disabled={!canEditIntake(detail.status)} />
              <Input label="Brand" value={props.intakeEdit.deviceBrand} onChange={(event) => props.onIntakeChange({ deviceBrand: event.target.value })} disabled={!canEditIntake(detail.status)} />
              <Input label="Model" value={props.intakeEdit.deviceModel} onChange={(event) => props.onIntakeChange({ deviceModel: event.target.value })} disabled={!canEditIntake(detail.status)} />
              <Input label="Color" value={props.intakeEdit.deviceColor} onChange={(event) => props.onIntakeChange({ deviceColor: event.target.value })} disabled={!canEditIntake(detail.status)} />
              <Input label="IMEI or serial" value={props.intakeEdit.imeiSerial} onChange={(event) => props.onIntakeChange({ imeiSerial: event.target.value })} disabled={!canEditIntake(detail.status)} />
              <Input label="Estimated completion" type="date" value={props.intakeEdit.estimatedCompletionDate} onChange={(event) => props.onIntakeChange({ estimatedCompletionDate: event.target.value })} disabled={!canEditIntake(detail.status)} />
              <Select label="Access state" value={props.intakeEdit.accessState} options={accessOptions} onChange={(event) => props.onIntakeChange({ accessState: event.target.value as RepairAccessState })} disabled={!canEditIntake(detail.status)} />
              <Input label="Technician label" value={props.intakeEdit.technicianLabel} onChange={(event) => props.onIntakeChange({ technicianLabel: event.target.value })} disabled={!canEditIntake(detail.status)} />
            </div>
            <p className="mt-3 rounded-lg border border-pos-warning/35 bg-pos-warning/10 p-3 text-sm text-pos-warning">
              Do not record device PINs, passwords, unlock patterns, or account credentials.
            </p>
            <div className="mt-3 grid gap-3 lg:grid-cols-2">
              <TextArea label="Reported fault" value={props.intakeEdit.reportedFault} onChange={(value) => props.onIntakeChange({ reportedFault: value })} />
              <TextArea label="Physical condition" value={props.intakeEdit.intakeCondition} onChange={(value) => props.onIntakeChange({ intakeCondition: value })} />
              <TextArea label="Accessories" value={props.intakeEdit.accessoriesReceived} onChange={(value) => props.onIntakeChange({ accessoriesReceived: value })} />
              <div className="rounded-lg border border-pos-border bg-pos-ink p-3 text-sm">
                <SummaryRow label="Current access state" value={accessStateLabel(detail.accessState)} />
                <SummaryRow label="Updated at" value={formatDateTime(detail.updatedAt)} />
              </div>
            </div>
            <div className="mt-4 flex justify-end">
              <Button icon={<Save size={16} />} onClick={props.onSaveIntake} disabled={!props.desktopEnabled || !canEditIntake(detail.status) || Boolean(props.saveBusy)}>
                {props.saveBusy === 'intake' ? 'Saving...' : canEditIntake(detail.status) ? 'Save intake' : 'Intake locked'}
              </Button>
            </div>
          </section>

          <section className="rounded-lg border border-pos-border bg-pos-surface p-4">
            <h3 className="mb-3 text-lg font-semibold text-pos-text">Diagnosis and notes</h3>
            <div className="grid gap-3 lg:grid-cols-2">
              <TextArea label="Diagnosis" value={props.diagnosisEdit.diagnosis} onChange={(value) => props.onDiagnosisChange({ diagnosis: value })} />
              <TextArea label="Customer-visible notes" value={props.diagnosisEdit.customerVisibleNotes} onChange={(value) => props.onDiagnosisChange({ customerVisibleNotes: value })} />
              <div className="lg:col-span-2">
                <TextArea label="Internal notes" value={props.diagnosisEdit.internalNotes} onChange={(value) => props.onDiagnosisChange({ internalNotes: value })} />
              </div>
            </div>
            <div className="mt-4 flex justify-end">
              <Button icon={<Save size={16} />} onClick={props.onSaveDiagnosis} disabled={!props.desktopEnabled || !canEditDiagnosis(detail.status) || Boolean(props.saveBusy)}>
                {props.saveBusy === 'diagnosis' ? 'Saving...' : canEditDiagnosis(detail.status) ? 'Save diagnosis' : 'Diagnosis locked'}
              </Button>
            </div>
          </section>

          <section className="rounded-lg border border-pos-border bg-pos-surface p-4">
            <h3 className="mb-3 text-lg font-semibold text-pos-text">Job sheet</h3>
            {props.jobSheetError ? (
              <p role="alert" className="text-sm text-pos-danger">{props.jobSheetError}</p>
            ) : jobFields.length === 0 ? (
              <p className="text-sm text-pos-muted">No immutable job-sheet snapshot was returned.</p>
            ) : (
              <div className="grid gap-2 md:grid-cols-2">
                {jobFields.map((field) => (
                  <div key={field.label} className="rounded-lg border border-pos-border bg-pos-ink p-3 text-sm">
                    <p className="text-pos-muted">{field.label}</p>
                    <p className="mt-1 font-semibold text-pos-text">{field.value}</p>
                  </div>
                ))}
              </div>
            )}
          </section>
        </main>

        <aside className="space-y-5">
          <section className="rounded-lg border border-pos-border bg-pos-surface p-4">
            <h3 className="mb-3 text-lg font-semibold text-pos-text">Progress actions</h3>
            {actions.length === 0 ? (
              <p className="text-sm text-pos-muted">No safe progress actions are available for this status.</p>
            ) : (
              <div className="space-y-3">
                <Input label="Actor label" value={props.statusActor} onChange={(event) => props.onStatusActor(event.target.value)} />
                <TextArea label="Reason or note" value={props.statusNote} rows={2} onChange={props.onStatusNote} />
                <div className="grid gap-2">
                  {actions.map((action) => (
                    <Button key={action.status} icon={<Wrench size={16} />} onClick={() => props.onChangeStatus(action.status, action.confirm)} disabled={!props.desktopEnabled || Boolean(props.saveBusy)}>
                      {props.saveBusy === action.status ? 'Updating...' : action.label}
                    </Button>
                  ))}
                </div>
              </div>
            )}
          </section>

          <section className="rounded-lg border border-pos-border bg-pos-surface p-4">
            <h3 className="mb-3 text-lg font-semibold text-pos-text">Estimate summary</h3>
            <SummaryRow label="Current revision" value={detail.currentEstimateRevision ? `Revision ${detail.currentEstimateRevision}` : 'Draft not available'} />
            <SummaryRow label="Approved revision" value={detail.approvedEstimateRevision ? `Revision ${detail.approvedEstimateRevision}` : 'Not approved'} />
            <SummaryRow label="Revision status" value={estimateStatusLabel(latestEstimate?.status)} />
            <SummaryRow label="Labor subtotal" value={latestEstimate ? formatMoney(latestEstimate.laborSubtotalMinor, currency) : null} />
            <SummaryRow label="Parts subtotal" value={latestEstimate ? formatMoney(latestEstimate.partsSubtotalMinor, currency) : null} />
            <SummaryRow label="Grand total" value={detail.finalGrandTotalMinor !== null ? formatMoney(detail.finalGrandTotalMinor, currency) : latestEstimate ? formatMoney(latestEstimate.grandTotalMinor, currency) : null} />
            <p className="mt-3 rounded-lg border border-pos-border bg-pos-ink p-3 text-sm text-pos-muted">
              Detailed estimate editing, approval, payment, delivery, and stock consumption are intentionally reserved for the next UI slice.
            </p>
          </section>

          <section className="rounded-lg border border-pos-border bg-pos-surface p-4">
            <h3 className="mb-3 text-lg font-semibold text-pos-text">Status timeline</h3>
            {detail.statusHistory.length === 0 ? (
              <p className="text-sm text-pos-muted">No status history returned.</p>
            ) : (
              <div className="space-y-3">
                {detail.statusHistory.map((entry) => (
                  <div key={entry.id} className="rounded-lg border border-pos-border bg-pos-ink p-3 text-sm">
                    <p className="font-semibold text-pos-text">
                      {entry.previousStatus ? statusLabel(entry.previousStatus) : 'New repair'} to {statusLabel(entry.newStatus)}
                    </p>
                    <p className="mt-1 text-pos-muted">{formatDateTime(entry.changedAt)}</p>
                    <p className="mt-1 text-pos-muted">{entry.actorLabel ?? 'No actor'}{entry.reasonNote ? ` - ${entry.reasonNote}` : ''}</p>
                  </div>
                ))}
              </div>
            )}
          </section>

          <section className="rounded-lg border border-pos-border bg-pos-surface p-4">
            <h3 className="mb-3 flex items-center gap-2 text-lg font-semibold text-pos-text"><FileText size={18} /> Financial and stock actions</h3>
            <p className="text-sm text-pos-muted">No approval, delivery, cancellation, payment, refund, or stock consumption controls are exposed in this slice.</p>
            <div className="mt-3 grid grid-cols-2 gap-2 text-xs text-pos-muted">
              <span className="rounded border border-pos-border p-2">No payments</span>
              <span className="rounded border border-pos-border p-2">No delivery</span>
              <span className="rounded border border-pos-border p-2">No stock use</span>
              <span className="rounded border border-pos-border p-2">No cancellation</span>
            </div>
          </section>
        </aside>
      </div>
    </div>
  );
}
