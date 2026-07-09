import { useEffect, useMemo, useRef, useState, type RefObject } from 'react';
import {
  AlertTriangle,
  ArrowLeft,
  Ban,
  Check,
  ClipboardCheck,
  ClipboardList,
  Clock,
  Filter,
  FileText,
  History,
  Loader2,
  Package,
  Pencil,
  Plus,
  RefreshCw,
  RotateCcw,
  Save,
  Trash2,
  UserPlus,
  Wrench,
  X,
} from 'lucide-react';
import { Badge, Button, Dialog, EmptyState, ErrorState, IconButton, Input, LoadingState, SearchInput, Select } from '../components/ui';
import { isRunningInsideTauri, type ClientError } from '../lib/tauriClient';
import {
  ACCESS_STATES,
  PIPELINE_COLUMNS,
  TERMINAL_REPAIR_STATUSES,
  approvedEstimateRevision,
  buildHistoryListParams,
  buildPipelineListParams,
  canApproveEstimate,
  canConsumeRepairParts,
  canEditDiagnosis,
  canEditDraftEstimate,
  canEditIntake,
  canRejectEstimate,
  canRestoreRepairParts,
  conflictDraftMessage,
  consumeEventsForPart,
  correctedOffsetForTotal,
  currentEstimateRevision,
  emptyRepairListParams,
  estimateIntentSignature,
  formatMinorToInput,
  formatPromisedDateLabel,
  groupRepairsByPipelineColumn,
  isDraftRevision,
  isReadOnlyRevision,
  isTerminalRepairStatus,
  laborLinesForRevision,
  mergeRepairDetailDrafts,
  netInstalledQuantity,
  nextIdempotencyKey,
  nextLaborLineNumber,
  nextPartLineNumber,
  parseOptionalMoneyToMinor,
  partLinesForRevision,
  partMovesInventory,
  progressActionsForStatus,
  quoteMatchesIntent,
  remainingConsumable,
  remainingRestorableEvent,
  renderJobSheetFields,
  repairDetailToDiagnosisDraft,
  repairDetailToIntakeDraft,
  revisionStatusLabel,
  statusLabel,
  validateConsumeQuantity,
  validateDiagnosisForm,
  validateLaborLineForm,
  validatePartLineForm,
  validateRepairIntakeForm,
  validateRestoreQuantity,
  accessStateLabel,
} from '../lib/repairsClientCore.mjs';
import {
  repairsClient,
  type CreateRepairRequest,
  type RepairAccessState,
  type RepairDetail,
  type RepairDocument,
  type RepairJob,
  type RepairLaborLine,
  type RepairPartEvent,
  type RepairPartLine,
  type RepairQuote,
  type RepairStatus,
  type UpdateRepairIntakeRequest,
} from '../lib/repairsClient';
import { salesClient, type PosItem, type SaleCustomer } from '../lib/salesClient';
import { RepairPaymentsSettlementView } from '../components/RepairPaymentsSettlement';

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

interface RepairListFilters {
  search: string;
  status: string;
  dateFrom: string;
  dateTo: string;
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
  { value: '', label: 'All terminal statuses' },
  ...TERMINAL_REPAIR_STATUSES.map((status: RepairStatus) => ({ value: status, label: statusLabel(status) })),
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
  const [filters, setFilters] = useState<RepairListFilters>({ ...emptyRepairListParams });
  const [offset, setOffset] = useState(0);
  const [page, setPage] = useState<{ items: RepairJob[]; total: number; limit: number; offset: number; previewUnavailable?: boolean } | null>(null);
  const [listLoading, setListLoading] = useState(true);
  const [listError, setListError] = useState<string | null>(null);
  const [refreshKey, setRefreshKey] = useState(0);
  const [viewMode, setViewMode] = useState<'pipeline' | 'history'>('pipeline');
  const [filtersOpen, setFiltersOpen] = useState(false);
  const boardScrollRef = useRef<HTMLDivElement>(null);
  const boardScrollTopRef = useRef(0);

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
  const [intakeDirty, setIntakeDirty] = useState(false);
  const [diagnosisDirty, setDiagnosisDirty] = useState(false);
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
  const visibleItems = page?.items ?? [];
  const pipelineGroups = useMemo(() => groupRepairsByPipelineColumn(visibleItems), [visibleItems]);
  const hasMore = Boolean(page && page.items.length < page.total);
  const filteredEmpty = Boolean(hasFilters && page?.items.length === 0);

  const refreshList = () => setRefreshKey((key) => key + 1);

  useEffect(() => {
    let cancelled = false;
    setListLoading(true);
    setListError(null);
    const params =
      viewMode === 'history'
        ? buildHistoryListParams(filters, { limit: PAGE_SIZE, offset })
        : buildPipelineListParams(filters, { limit: PAGE_SIZE, offset });
    repairsClient
      .list(params)
      .then((nextPage) => {
        if (!cancelled) {
          setPage((current) => {
            if (offset === 0 || !current) return nextPage;
            const seen = new Set(current.items.map((repair) => repair.id));
            return {
              ...nextPage,
              items: [...current.items, ...nextPage.items.filter((repair) => !seen.has(repair.id))],
              offset: 0,
            };
          });
          const correctedOffset = correctedOffsetForTotal(nextPage.total, PAGE_SIZE, offset);
          if (nextPage.items.length === 0 && correctedOffset !== offset) {
            setOffset(correctedOffset);
          }
        }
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
  }, [filters, offset, refreshKey, viewMode]);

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

  const loadDetail = async (
    id: number,
    options: {
      hydrateIntake?: boolean;
      hydrateDiagnosis?: boolean;
      preserveSuccess?: boolean;
      preserveError?: boolean;
      intakeDirty?: boolean;
      diagnosisDirty?: boolean;
    } = {},
  ) => {
    setDetailLoading(true);
    if (!options.preserveError) setDetailError(null);
    setJobSheetError(null);
    if (!options.preserveSuccess) setDetailSuccess(null);
    try {
      const next = await repairsClient.get(id);
      setDetail(next);
      if (next) {
        const hydrated = mergeRepairDetailDrafts({
          currentIntake: intakeEdit,
          currentDiagnosis: diagnosisEdit,
          nextDetail: next,
          hydrateIntake: options.hydrateIntake ?? true,
          hydrateDiagnosis: options.hydrateDiagnosis ?? true,
          intakeDirty: options.intakeDirty ?? intakeDirty,
          diagnosisDirty: options.diagnosisDirty ?? diagnosisDirty,
        });
        setIntakeEdit(hydrated.intake as IntakeForm);
        setDiagnosisEdit(hydrated.diagnosis);
        setIntakeDirty(hydrated.intakeDirty);
        setDiagnosisDirty(hydrated.diagnosisDirty);
      }
      const sheet = await repairsClient.getJobSheet(id);
      setJobSheet(sheet);
      return next;
    } catch (err) {
      setDetailError((err as ClientError).message);
      return null;
    } finally {
      setDetailLoading(false);
    }
  };

  useEffect(() => {
    if (selectedId === null) {
      return;
    }
    void loadDetail(selectedId, { hydrateIntake: true, hydrateDiagnosis: true, intakeDirty: false, diagnosisDirty: false });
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
      await loadDetail(detail.id, { hydrateIntake: true, hydrateDiagnosis: !diagnosisDirty, preserveSuccess: true });
      setDetailSuccess('Intake saved.');
      refreshList();
    } catch (err) {
      if ((err as ClientError).code === 'invalid_state' || (err as ClientError).code === 'conflict') {
        const refreshed = await loadDetail(detail.id, {
          hydrateIntake: false,
          hydrateDiagnosis: false,
          preserveError: true,
          intakeDirty: true,
        });
        setDetailError(conflictDraftMessage('intake', refreshed?.status ?? detail.status));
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
      await loadDetail(detail.id, { hydrateIntake: !intakeDirty, hydrateDiagnosis: true, preserveSuccess: true });
      setDetailSuccess('Diagnosis saved.');
      refreshList();
    } catch (err) {
      if ((err as ClientError).code === 'invalid_state' || (err as ClientError).code === 'conflict') {
        const refreshed = await loadDetail(detail.id, {
          hydrateIntake: false,
          hydrateDiagnosis: false,
          preserveError: true,
          diagnosisDirty: true,
        });
        setDetailError(conflictDraftMessage('diagnosis', refreshed?.status ?? detail.status));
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
          setTimeout(() => {
            listHeadingRef.current?.focus();
            if (boardScrollRef.current) {
              boardScrollRef.current.scrollTop = boardScrollTopRef.current;
            }
          }, 0);
        }}
        onRefresh={() => selectedId !== null && void loadDetail(selectedId, { hydrateIntake: !intakeDirty, hydrateDiagnosis: !diagnosisDirty })}
        onIntakeChange={(patch) => {
          setIntakeDirty(true);
          setIntakeEdit((current) => ({ ...current, ...patch }));
        }}
        onDiagnosisChange={(patch) => {
          setDiagnosisDirty(true);
          setDiagnosisEdit((current) => ({ ...current, ...patch }));
        }}
        onReloadIntake={() => {
          if (!detail) return;
          setIntakeEdit(repairDetailToIntakeDraft(detail) as IntakeForm);
          setIntakeDirty(false);
        }}
        onReloadDiagnosis={() => {
          if (!detail) return;
          setDiagnosisEdit(repairDetailToDiagnosisDraft(detail));
          setDiagnosisDirty(false);
        }}
        intakeDirty={intakeDirty}
        diagnosisDirty={diagnosisDirty}
        onSaveIntake={saveIntakeEdit}
        onSaveDiagnosis={saveDiagnosis}
        onStatusActor={setStatusActor}
        onStatusNote={setStatusNote}
        onChangeStatus={changeStatus}
        onReloadDetail={() =>
          selectedId !== null
            ? loadDetail(selectedId, {
                hydrateIntake: !intakeDirty,
                hydrateDiagnosis: !diagnosisDirty,
                preserveSuccess: true,
              })
            : Promise.resolve(null)
        }
        onSuccess={(message: string) => {
          setDetailSuccess(message);
          setDetailError(null);
          refreshList();
        }}
        onErrorMessage={(message: string) => {
          setDetailError(message);
          setDetailSuccess(null);
        }}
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
            {viewMode === 'history' ? 'Repair History' : 'Repair Pipeline'}
          </h2>
          <p className="mt-1 max-w-3xl text-sm text-pos-muted">
            {viewMode === 'history'
              ? 'Search completed and closed repair jobs separately from the active workflow.'
              : 'Track active repairs from intake through pickup without exposing payment, delivery, cancellation, or stock actions.'}
          </p>
          {!desktopEnabled && (
            <p className="mt-2 rounded-lg border border-pos-warning/35 bg-pos-warning/10 px-3 py-2 text-sm text-pos-warning">
              Browser Preview shows no persisted repair data. New Job, save, customer creation, and status changes require the desktop app.
            </p>
          )}
        </div>
        <div className="flex flex-wrap justify-end gap-2">
          <IconButton label="Refresh repairs" onClick={refreshList} disabled={listLoading}>
            <RefreshCw size={16} className={listLoading ? 'motion-safe:animate-spin' : undefined} />
          </IconButton>
          {viewMode === 'history' ? (
            <Button icon={<ArrowLeft size={16} />} onClick={() => {
              setViewMode('pipeline');
              setFilters((current) => ({ ...current, status: '' }));
              setOffset(0);
            }}>
              Back to Pipeline
            </Button>
          ) : (
            <Button icon={<History size={16} />} onClick={() => {
              setViewMode('history');
              setOffset(0);
            }}>
              History
            </Button>
          )}
          <Button variant="primary" icon={<Plus size={16} />} onClick={openIntake} disabled={!desktopEnabled}>
            New Job
          </Button>
        </div>
      </div>

      <section className="flex min-h-0 flex-1 flex-col gap-4" aria-busy={listLoading}>
        <div className="grid gap-3 rounded-lg border border-pos-border bg-pos-surface p-3 lg:grid-cols-[minmax(280px,1fr)_auto_auto]">
          <SearchInput
            label="Search repairs"
            placeholder="Search job number, customer, phone, device, or IMEI"
            value={filters.search}
            onChange={(event) => setFilter('search', event.target.value)}
          />
          <Button icon={<Filter size={16} />} onClick={() => setFiltersOpen(true)}>
            Filters
          </Button>
          <Button icon={<RefreshCw size={16} />} onClick={refreshList} disabled={listLoading}>
            Refresh
          </Button>
        </div>
        {hasFilters && (
          <div className="flex flex-wrap items-center gap-2 text-sm text-pos-muted">
            <span className="rounded-full border border-pos-border bg-pos-panel px-3 py-1">
              {viewMode === 'history' && filters.status ? statusLabel(filters.status as RepairStatus) : viewMode === 'history' ? 'Terminal repairs' : 'Active repairs'}
            </span>
            {filters.search && <span className="rounded-full border border-pos-border bg-pos-panel px-3 py-1">Search: {filters.search}</span>}
            {filters.dateFrom && <span className="rounded-full border border-pos-border bg-pos-panel px-3 py-1">From: {filters.dateFrom}</span>}
            {filters.dateTo && <span className="rounded-full border border-pos-border bg-pos-panel px-3 py-1">To: {filters.dateTo}</span>}
            <Button
              variant="ghost"
              icon={<X size={16} />}
              onClick={() => {
                setFilters({ ...emptyRepairListParams });
                setOffset(0);
              }}
            >
              Clear filters
            </Button>
          </div>
        )}

        {listLoading && !page ? (
          <LoadingState label={viewMode === 'history' ? 'Loading repair history' : 'Loading repair pipeline'} className="m-4" />
        ) : listError ? (
          <ErrorState className="m-4" title="Repairs could not load" message={listError} onRetry={refreshList} />
        ) : page?.items.length === 0 && (viewMode === 'history' || filteredEmpty) ? (
          <EmptyState
            className="m-4"
            icon={<ClipboardList size={22} />}
            title={
              page.previewUnavailable
                ? 'Repair data unavailable in Browser Preview'
                : viewMode === 'history'
                  ? hasFilters
                    ? 'No history matches your search'
                    : 'No completed or closed repairs yet'
                  : filteredEmpty
                    ? 'No repairs match your search'
                    : 'No active repair jobs'
            }
            description={
              page.previewUnavailable
                ? 'Open the desktop app to read and create persistent repair jobs. No fake repair records are shown here.'
                : viewMode === 'history'
                  ? 'Delivered, cancelled, unrepairable, and estimate-rejected jobs appear here after they exist.'
                  : 'Clear filters or search for another job number, customer, phone, device, or IMEI.'
            }
          />
        ) : viewMode === 'history' ? (
          <HistoryList repairs={visibleItems} onOpen={setSelectedId} />
        ) : (
          <>
            {page?.items.length === 0 && (
              <EmptyState
                className="m-4"
                icon={<ClipboardList size={22} />}
                title={page.previewUnavailable ? 'Repair data unavailable in Browser Preview' : 'No active repair jobs'}
                description={
                  page.previewUnavailable
                    ? 'Open the desktop app to read and create persistent repair jobs. No fake repair records are shown here.'
                    : 'Create a new repair job to begin.'
                }
              />
            )}
            <PipelineBoard
              groups={pipelineGroups as Record<string, RepairJob[]>}
              boardRef={boardScrollRef}
              onBoardScroll={(top) => {
                boardScrollTopRef.current = top;
              }}
              onOpen={setSelectedId}
            />
          </>
        )}

        {hasMore && !page?.previewUnavailable && (
          <Button
            className="self-center"
            icon={listLoading ? <Loader2 size={16} className="motion-safe:animate-spin" /> : <Plus size={16} />}
            onClick={() => setOffset(page?.items.length ?? 0)}
            disabled={listLoading}
          >
            {listLoading ? 'Loading...' : viewMode === 'history' ? 'Load more history' : 'Load more repairs'}
          </Button>
        )}
      </section>

      <FiltersDialog
        open={filtersOpen}
        mode={viewMode}
        filters={filters}
        onClose={() => setFiltersOpen(false)}
        onChange={(patch) => {
          setFilters((current) => ({ ...current, ...patch }));
          setOffset(0);
        }}
        onClear={() => {
          setFilters({ ...emptyRepairListParams });
          setOffset(0);
        }}
      />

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

function PipelineBoard(props: {
  groups: Record<string, RepairJob[]>;
  boardRef: RefObject<HTMLDivElement>;
  onBoardScroll: (top: number) => void;
  onOpen: (id: number) => void;
}) {
  return (
    <div
      ref={props.boardRef}
      className="custom-scrollbar min-h-0 overflow-x-auto overflow-y-auto pb-2"
      onScroll={(event) => props.onBoardScroll(event.currentTarget.scrollTop)}
    >
      <div className="grid gap-4 grid-cols-1 md:grid-cols-2 lg:grid-cols-4 lg:min-w-[1080px] xl:min-w-0">
        {PIPELINE_COLUMNS.map((column) => {
          const repairs = props.groups[column.id] ?? [];
          return (
            <section
              key={column.id}
              aria-labelledby={`repair-column-${column.id}`}
              className={`min-h-72 rounded-lg border border-pos-border border-t-4 ${column.accentClass} bg-pos-surface`}
            >
              <div className="flex items-center justify-between gap-3 border-b border-pos-border px-4 py-4">
                <h3 id={`repair-column-${column.id}`} className="text-base font-semibold text-pos-text">
                  {column.title}
                </h3>
                <span className="min-w-8 rounded-full bg-pos-panel px-2 py-1 text-center text-sm font-semibold text-pos-muted" aria-label={`${repairs.length} jobs`}>
                  {repairs.length}
                </span>
              </div>
              <div className="grid gap-3 p-3">
                {repairs.length === 0 ? (
                  <p className="rounded-lg border border-dashed border-pos-border bg-pos-ink/70 p-4 text-sm text-pos-muted">
                    No jobs in this stage
                  </p>
                ) : (
                  repairs.map((repair) => (
                    <RepairPipelineCard key={repair.id} repair={repair} showStatus={column.statuses.length > 1} onOpen={props.onOpen} />
                  ))
                )}
              </div>
            </section>
          );
        })}
      </div>
    </div>
  );
}

function RepairPipelineCard({ repair, showStatus, onOpen }: { repair: RepairJob; showStatus: boolean; onOpen: (id: number) => void }) {
  const promised = formatPromisedDateLabel(repair.estimatedCompletionDate);
  const overdue = promised.overdue && repair.status !== 'ready' && !isTerminalRepairStatus(repair.status);
  const device = `${repair.deviceBrand} ${repair.deviceModel}`;
  return (
    <button
      type="button"
      onClick={() => onOpen(repair.id)}
      aria-label={`${repair.repairNumber}, ${device}, ${repair.customerNameSnapshot}, ${statusLabel(repair.status)}`}
      className="group rounded-lg border border-pos-border bg-pos-ink p-4 text-left shadow-sm transition-colors hover:border-pos-border-strong hover:bg-pos-panel focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-pos-focus focus-visible:ring-offset-2 focus-visible:ring-offset-pos-bg"
    >
      <div className="flex items-start justify-between gap-3">
        <span className="rounded bg-pos-warning/10 px-2 py-1 text-xs font-semibold text-pos-warning">{repair.repairNumber}</span>
        {overdue && <AlertTriangle size={16} className="shrink-0 text-pos-danger" aria-label="Overdue" />}
      </div>
      <div className="mt-4">
        <p className="text-base font-semibold text-pos-text">{device}</p>
        <p className="mt-1 line-clamp-2 text-sm text-pos-muted">{repair.reportedFault}</p>
      </div>
      <div className="mt-4 border-t border-pos-border pt-3">
        <div className="flex items-center justify-between gap-3 text-sm">
          <span className="min-w-0 truncate font-medium text-pos-text">{repair.customerNameSnapshot}</span>
          <span className={`flex shrink-0 items-center gap-1 ${overdue ? 'text-pos-danger' : promised.dueToday ? 'text-pos-warning' : 'text-pos-muted'}`}>
            <Clock size={14} />
            {promised.label}
          </span>
        </div>
        {showStatus && (
          <div className="mt-3">
            <StatusBadge status={repair.status} />
          </div>
        )}
      </div>
    </button>
  );
}

function HistoryList({ repairs, onOpen }: { repairs: RepairJob[]; onOpen: (id: number) => void }) {
  return (
    <div className="overflow-hidden rounded-lg border border-pos-border bg-pos-surface">
      <div className="hidden lg:block">
        <table className="w-full min-w-[860px] text-left text-sm">
          <thead className="border-b border-pos-border bg-pos-ink text-xs uppercase text-pos-muted">
            <tr>
              <th className="px-4 py-3">Job</th>
              <th className="px-4 py-3">Customer</th>
              <th className="px-4 py-3">Device</th>
              <th className="px-4 py-3">Status</th>
              <th className="px-4 py-3">Created</th>
              <th className="px-4 py-3 text-right">Action</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-pos-border">
            {repairs.map((repair) => (
              <tr key={repair.id} className="hover:bg-pos-panel/70">
                <td className="px-4 py-3 font-semibold text-pos-text">{repair.repairNumber}</td>
                <td className="px-4 py-3 text-pos-text">
                  {repair.customerNameSnapshot}
                  <span className="block text-xs text-pos-muted">{repair.customerPhoneSnapshot ?? 'No phone'}</span>
                </td>
                <td className="px-4 py-3 text-pos-text">
                  {repair.deviceBrand} {repair.deviceModel}
                  <span className="block text-xs text-pos-muted">{repair.reportedFault}</span>
                </td>
                <td className="px-4 py-3"><StatusBadge status={repair.status} /></td>
                <td className="px-4 py-3 text-pos-muted">{formatDate(repair.createdAt)}</td>
                <td className="px-4 py-3 text-right">
                  <Button onClick={() => onOpen(repair.id)}>Open</Button>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <div className="grid gap-3 p-3 lg:hidden">
        {repairs.map((repair) => (
          <RepairPipelineCard key={repair.id} repair={repair} showStatus onOpen={onOpen} />
        ))}
      </div>
    </div>
  );
}

function FiltersDialog(props: {
  open: boolean;
  mode: 'pipeline' | 'history';
  filters: RepairListFilters;
  onClose: () => void;
  onChange: (patch: Partial<RepairListFilters>) => void;
  onClear: () => void;
}) {
  return (
    <Dialog
      open={props.open}
      title="Repair filters"
      description="Limit repairs by creation date and search text."
      onClose={props.onClose}
      panelClassName="max-w-xl"
      footer={
        <div className="flex flex-wrap justify-between gap-2">
          <Button variant="ghost" onClick={props.onClear}>
            Clear filters
          </Button>
          <Button variant="primary" onClick={props.onClose}>
            Apply
          </Button>
        </div>
      }
    >
      <div className="grid gap-4">
        <SearchInput
          label="Search repairs"
          placeholder="Search job number, customer, phone, device, or IMEI"
          value={props.filters.search}
          onChange={(event) => props.onChange({ search: event.target.value })}
        />
        {props.mode === 'history' && (
          <Select
            label="Terminal status"
            value={props.filters.status}
            options={statusOptions}
            onChange={(event) => props.onChange({ status: event.target.value })}
          />
        )}
        <div className="grid gap-3 md:grid-cols-2">
          <Input label="Created from" type="date" value={props.filters.dateFrom} onChange={(event) => props.onChange({ dateFrom: event.target.value })} />
          <Input label="Created to" type="date" value={props.filters.dateTo} onChange={(event) => props.onChange({ dateTo: event.target.value })} />
        </div>
      </div>
    </Dialog>
  );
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
    <Dialog
      open={props.open}
      title="New repair intake"
      description="Capture customer, device, and fault details. Estimate, payment, delivery, and stock actions come later."
      onClose={props.onClose}
      panelClassName="max-w-6xl"
      bodyClassName="custom-scrollbar max-h-[calc(100vh-11rem)]"
      initialFocusSelector="[data-repair-intake-focus]"
      footer={
        <div className="flex flex-wrap justify-end gap-2">
          <Button variant="ghost" onClick={props.onClose} disabled={props.saving}>Cancel</Button>
          <Button variant="primary" icon={props.saving ? <Loader2 size={16} className="motion-safe:animate-spin" /> : <Plus size={16} />} onClick={props.onSubmit} disabled={submitDisabled}>
            {props.saving ? 'Creating...' : 'Create repair'}
          </Button>
        </div>
      }
    >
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
          <div className="space-y-5">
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
                data-repair-intake-focus
              />
              <div className="mt-3 grid gap-3 md:grid-cols-2">
                <div>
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
                <div className="rounded-lg border border-pos-border bg-pos-surface p-3 text-sm">
                  <p className="font-semibold text-pos-text">Selected customer</p>
                  {props.selectedCustomer ? (
                    <p className="mt-1 text-pos-muted">{props.selectedCustomer.name}{props.selectedCustomer.phone ? ` - ${props.selectedCustomer.phone}` : ''}</p>
                  ) : (
                    <p className="mt-1 text-pos-muted">No customer selected.</p>
                  )}
                </div>
              </div>
            </section>
            <section className="space-y-5">
              <div className="grid gap-3 md:grid-cols-2">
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
              <div className="grid gap-3 md:grid-cols-2">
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
              <div className="grid gap-3">
                <TextArea label="Reported fault" value={props.form.reportedFault} error={props.errors.reportedFault} onChange={(value) => props.onChange({ reportedFault: value })} />
                <TextArea label="Intake physical condition" value={props.form.intakeCondition} onChange={(value) => props.onChange({ intakeCondition: value })} />
                <TextArea label="Accessories received" value={props.form.accessoriesReceived} onChange={(value) => props.onChange({ accessoriesReceived: value })} />
                <TextArea label="Customer-visible notes" value={props.form.customerVisibleNotes} onChange={(value) => props.onChange({ customerVisibleNotes: value })} />
                <TextArea label="Internal notes" value={props.form.internalNotes} onChange={(value) => props.onChange({ internalNotes: value })} />
              </div>
            </section>
          </div>
    </Dialog>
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

type RepairTab = 'overview' | 'estimate' | 'parts' | 'timeline' | 'payments';

interface LaborForm {
  description: string;
  quantity: string;
  unitPrice: string;
  lineDiscount: string;
}

interface PartForm {
  itemId: string;
  itemName: string;
  requestedQuantity: string;
  sellingPrice: string;
  lineDiscount: string;
}

const emptyLaborForm: LaborForm = { description: '', quantity: '1', unitPrice: '0.00', lineDiscount: '0.00' };
const emptyPartForm: PartForm = {
  itemId: '',
  itemName: '',
  requestedQuantity: '1',
  sellingPrice: '0.00',
  lineDiscount: '0.00',
};

const REPAIR_TABS: { id: RepairTab; label: string }[] = [
  { id: 'overview', label: 'Overview' },
  { id: 'estimate', label: 'Estimate' },
  { id: 'parts', label: 'Parts & Inventory' },
  { id: 'payments', label: 'Payments & Settlement' },
  { id: 'timeline', label: 'Timeline / Documents' },
];

function TabButton({ id, active, label, count, onClick, onKeyDown, tabIndex, ariaControls, buttonRef }: { id: string; active: boolean; label: string; count?: number; onClick: () => void; onKeyDown?: (e: React.KeyboardEvent<HTMLButtonElement>) => void; tabIndex: number; ariaControls: string; buttonRef?: (el: HTMLButtonElement | null) => void }) {
  return (
    <button
      ref={buttonRef}
      id={id}
      type="button"
      role="tab"
      aria-selected={active}
      aria-controls={ariaControls}
      tabIndex={tabIndex}
      onClick={onClick}
      onKeyDown={onKeyDown}
      className={`flex items-center gap-2 rounded-lg border px-4 py-2 text-sm font-medium transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-pos-focus focus-visible:ring-offset-2 focus-visible:ring-offset-pos-bg ${
        active
          ? 'border-pos-accent bg-pos-accent/10 text-pos-text'
          : 'border-pos-border bg-pos-surface text-pos-muted hover:border-pos-border-strong hover:text-pos-text'
      }`}
    >
      {label}
      {typeof count === 'number' && count > 0 && (
        <span className="min-w-6 rounded-full bg-pos-panel px-2 py-0.5 text-center text-xs font-semibold text-pos-muted">{count}</span>
      )}
    </button>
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
  intakeDirty: boolean;
  diagnosisDirty: boolean;
  onBack: () => void;
  onRefresh: () => void;
  onIntakeChange: (patch: Partial<IntakeForm>) => void;
  onDiagnosisChange: (patch: Partial<{ diagnosis: string; internalNotes: string; customerVisibleNotes: string }>) => void;
  onReloadIntake: () => void;
  onReloadDiagnosis: () => void;
  onSaveIntake: () => void;
  onSaveDiagnosis: () => void;
  onStatusActor: (value: string) => void;
  onStatusNote: (value: string) => void;
  onChangeStatus: (status: RepairStatus, confirm: boolean) => void;
  onReloadDetail: () => Promise<RepairDetail | null>;
  onSuccess: (message: string) => void;
  onErrorMessage: (message: string) => void;
}) {
  const { detail, desktopEnabled } = props;
  const [tab, setTab] = useState<RepairTab>('overview');

  // Editable repair discount (major units) for the draft estimate.
  const [discountInput, setDiscountInput] = useState('0.00');
  const discountRevisionRef = useRef<string | null>(null);

  // Authoritative quote lifecycle. Totals only ever come from Rust.
  const [quoteState, setQuoteState] = useState<{ loading: boolean; error: string | null; quote: RepairQuote | null; signature: string }>({
    loading: false,
    error: null,
    quote: null,
    signature: '',
  });
  const quoteReqRef = useRef(0);

  const [estimateBusy, setEstimateBusy] = useState<string | null>(null);

  const tabRefs = useRef<(HTMLButtonElement | null)[]>([]);

  const handleTabKeyDown = (e: React.KeyboardEvent, index: number) => {
    let nextIndex = index;
    if (e.key === 'ArrowRight') {
      nextIndex = (index + 1) % REPAIR_TABS.length;
    } else if (e.key === 'ArrowLeft') {
      nextIndex = (index - 1 + REPAIR_TABS.length) % REPAIR_TABS.length;
    } else if (e.key === 'Home') {
      nextIndex = 0;
    } else if (e.key === 'End') {
      nextIndex = REPAIR_TABS.length - 1;
    } else {
      return;
    }
    e.preventDefault();
    setTab(REPAIR_TABS[nextIndex].id);
    tabRefs.current[nextIndex]?.focus();
  };

  // Line dialogs.
  const [laborDialog, setLaborDialog] = useState<{ open: boolean; line: RepairLaborLine | null }>({ open: false, line: null });
  const [partDialog, setPartDialog] = useState<{ open: boolean; line: RepairPartLine | null }>({ open: false, line: null });

  // Approve / reject shared dialogs.
  const [approveOpen, setApproveOpen] = useState(false);
  const [rejectOpen, setRejectOpen] = useState(false);
  const [estimateActor, setEstimateActor] = useState('Counter');
  const [estimateNote, setEstimateNote] = useState('');
  const approveKeyRef = useRef<{ scope: string; key: string } | null>(null);
  const rejectKeyRef = useRef<{ scope: string; key: string } | null>(null);

  // Consume / restore.
  const [partAction, setPartAction] = useState<{ mode: 'consume' | 'restore'; part: RepairPartLine; consumeEvent: RepairPartEvent | null } | null>(null);
  const partKeyRef = useRef<{ scope: string; key: string } | null>(null);

  const revNo = detail?.currentEstimateRevision ?? null;
  const currentRev = currentEstimateRevision(detail);
  const draftLabor = laborLinesForRevision(detail, revNo);
  const draftParts = partLinesForRevision(detail, revNo);
  const discountParsed = parseOptionalMoneyToMinor(discountInput);
  const discountValid = !discountParsed.error;
  const discountMinor = discountParsed.value ?? 0;
  const intent = { labor: draftLabor, parts: draftParts, discountMinor, revisionNumber: revNo };
  const intentSig = estimateIntentSignature(intent);
  const hasDraft = isDraftRevision(currentRev);
  const revKey = detail ? `${detail.id}:${revNo}` : null;

  // Initialize the discount from the persisted revision, but only when the
  // revision itself changes so line edits (which reload detail) never clobber
  // the operator's typed discount.
  useEffect(() => {
    if (!detail || revNo == null || revKey === null) return;
    if (discountRevisionRef.current === revKey) return;
    discountRevisionRef.current = revKey;
    setDiscountInput(formatMinorToInput(currentRev?.repairDiscountMinor ?? 0));
  }, [detail, revNo, revKey, currentRev?.repairDiscountMinor]);

  // Debounced authoritative quote. Every input change invalidates the previous
  // quote immediately and rejects any stale in-flight response.
  useEffect(() => {
    if (!detail || !desktopEnabled || !hasDraft || !discountValid) {
      quoteReqRef.current += 1;
      setQuoteState({ loading: false, error: null, quote: null, signature: intentSig });
      return;
    }
    const reqId = ++quoteReqRef.current;
    setQuoteState({ loading: true, error: null, quote: null, signature: intentSig });
    const timer = setTimeout(() => {
      repairsClient
        .quoteEstimate({ repairId: detail.id, repairDiscountMinor: discountMinor })
        .then((quote) => {
          if (reqId === quoteReqRef.current) setQuoteState({ loading: false, error: null, quote, signature: intentSig });
        })
        .catch((err: ClientError) => {
          if (reqId === quoteReqRef.current) setQuoteState({ loading: false, error: err.message, quote: null, signature: intentSig });
        });
    }, 350);
    return () => clearTimeout(timer);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [detail?.id, desktopEnabled, hasDraft, discountValid, discountMinor, intentSig]);

  if (props.loading && !detail) return <LoadingState label="Loading repair detail" />;
  if (props.error && !detail) return <ErrorState title="Repair could not load" message={props.error} onRetry={props.onRefresh} />;
  if (!detail) return <EmptyState title="Repair not found" description="The selected repair could not be loaded." />;

  const currency = detail.currencyCodeSnapshot ?? 'PKR';
  const quoteReady = Boolean(quoteState.quote) && quoteMatchesIntent(quoteState.quote, intent);
  const approvedParts = partLinesForRevision(detail, detail.approvedEstimateRevision ?? -1);

  const reloadAfter = async (message: string) => {
    await props.onReloadDetail();
    props.onSuccess(message);
  };

  const submitLabor = async (values: LaborForm): Promise<string | null> => {
    const result = validateLaborLineForm(values);
    if (!result.valid) return Object.values(result.errors)[0] ?? 'Please correct the labor fields.';
    try {
      await repairsClient.upsertLaborLine({
        repairId: detail.id,
        lineId: laborDialog.line?.id ?? null,
        lineNumber: laborDialog.line?.lineNumber ?? nextLaborLineNumber(draftLabor),
        description: result.request.description,
        quantityUnits: result.request.quantityUnits,
        unitPriceMinor: result.request.unitPriceMinor,
        lineDiscountMinor: result.request.lineDiscountMinor,
      });
      setLaborDialog({ open: false, line: null });
      await reloadAfter(laborDialog.line ? 'Labor line updated.' : 'Labor line added.');
      return null;
    } catch (err) {
      return (err as ClientError).message;
    }
  };

  const removeLabor = async (line: RepairLaborLine) => {
    if (estimateBusy) return;
    setEstimateBusy(`labor-${line.id}`);
    try {
      await repairsClient.removeLaborLine({ repairId: detail.id, lineId: line.id });
      await reloadAfter('Labor line removed.');
    } catch (err) {
      props.onErrorMessage((err as ClientError).message);
    } finally {
      setEstimateBusy(null);
    }
  };

  const submitPart = async (values: PartForm): Promise<string | null> => {
    const result = validatePartLineForm(values);
    if (!result.valid) return Object.values(result.errors)[0] ?? 'Please correct the part fields.';
    try {
      await repairsClient.upsertPart({
        repairId: detail.id,
        lineId: partDialog.line?.id ?? null,
        lineNumber: partDialog.line?.lineNumber ?? nextPartLineNumber(draftParts),
        itemId: result.request.itemId,
        itemName: result.request.itemName,
        requestedQuantity: result.request.requestedQuantity,
        unitSellingPriceMinor: result.request.unitSellingPriceMinor,
        lineDiscountMinor: result.request.lineDiscountMinor,
      });
      setPartDialog({ open: false, line: null });
      await reloadAfter(partDialog.line ? 'Part line updated.' : 'Part line added.');
      return null;
    } catch (err) {
      return (err as ClientError).message;
    }
  };

  const removePart = async (line: RepairPartLine) => {
    if (estimateBusy) return;
    setEstimateBusy(`part-${line.id}`);
    try {
      await repairsClient.removeUnconsumedPart({ repairId: detail.id, lineId: line.id });
      await reloadAfter('Part line removed.');
    } catch (err) {
      props.onErrorMessage((err as ClientError).message);
    } finally {
      setEstimateBusy(null);
    }
  };

  const doApprove = async () => {
    if (estimateBusy || !approveReady()) return;
    const actorLabel = clean(estimateActor);
    const note = clean(estimateNote);
    const scope = JSON.stringify({ op: 'approve', repairId: detail.id, actorLabel, note, intent: intentSig });
    const { key, cache } = nextIdempotencyKey(approveKeyRef.current, scope, makeIdempotencyKey);
    approveKeyRef.current = cache;
    setEstimateBusy('approve');
    try {
      await repairsClient.approveEstimate({ repairId: detail.id, idempotencyKey: key, actorLabel, note });
      approveKeyRef.current = null;
      setApproveOpen(false);
      await reloadAfter('Estimate approved.');
    } catch (err) {
      // Keep the cached key so an exact retry replays the same idempotency key.
      props.onErrorMessage((err as ClientError).message);
    } finally {
      setEstimateBusy(null);
    }
  };

  const doReject = async () => {
    if (estimateBusy || !canRejectEstimate(detail)) return;
    const actorLabel = clean(estimateActor);
    const note = clean(estimateNote);
    const scope = JSON.stringify({ op: 'reject', repairId: detail.id, actorLabel, note });
    const { key, cache } = nextIdempotencyKey(rejectKeyRef.current, scope, makeIdempotencyKey);
    rejectKeyRef.current = cache;
    setEstimateBusy('reject');
    try {
      await repairsClient.rejectEstimate({ repairId: detail.id, idempotencyKey: key, actorLabel, note });
      rejectKeyRef.current = null;
      setRejectOpen(false);
      await reloadAfter('Estimate rejected.');
    } catch (err) {
      props.onErrorMessage((err as ClientError).message);
    } finally {
      setEstimateBusy(null);
    }
  };

  const approveReady = () => desktopEnabled && canApproveEstimate(detail) && quoteReady && !estimateBusy;

  const submitPartAction = async (quantity: number): Promise<string | null> => {
    if (!partAction) return 'No part action is active.';
    const { mode, part, consumeEvent } = partAction;
    const check =
      mode === 'consume'
        ? validateConsumeQuantity(quantity, part)
        : validateRestoreQuantity(quantity, detail, consumeEvent);
    if (!check.valid) return check.error ?? 'Invalid quantity.';
    try {
      if (mode === 'consume') {
        const scope = JSON.stringify({ op: 'consume', repairId: detail.id, repairPartId: part.id, quantity });
        const { key, cache } = nextIdempotencyKey(partKeyRef.current, scope, makeIdempotencyKey);
        partKeyRef.current = cache;
        await repairsClient.consumePart({ repairId: detail.id, repairPartId: part.id, quantity, idempotencyKey: key });
      } else {
        if (!consumeEvent) return 'Select a consumption event to restore against.';
        const scope = JSON.stringify({ op: 'restore', repairId: detail.id, repairPartId: part.id, eventId: consumeEvent.id, quantity });
        const { key, cache } = nextIdempotencyKey(partKeyRef.current, scope, makeIdempotencyKey);
        partKeyRef.current = cache;
        await repairsClient.restorePart({
          repairId: detail.id,
          repairPartId: part.id,
          originalConsumeEventId: consumeEvent.id,
          quantity,
          idempotencyKey: key,
        });
      }
      partKeyRef.current = null;
      setPartAction(null);
      await reloadAfter(mode === 'consume' ? 'Part consumed and stock updated.' : 'Consumption restored to stock.');
      return null;
    } catch (err) {
      return (err as ClientError).message;
    }
  };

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
      {!desktopEnabled && <p className="rounded-lg border border-pos-warning/35 bg-pos-warning/10 p-3 text-sm text-pos-warning">Browser Preview is read-only. Quote, estimate editing, approval, rejection, consume, and restore actions are disabled and perform no backend calls.</p>}
      {props.success && <p role="status" className="rounded-lg border border-pos-success/35 bg-pos-success/10 p-3 text-sm text-pos-success">{props.success}</p>}
      {props.error && <p role="alert" className="rounded-lg border border-pos-danger/35 bg-pos-danger/10 p-3 text-sm text-pos-danger">{props.error}</p>}

      <div role="tablist" aria-label="Repair sections" className="flex flex-wrap gap-2">
        {REPAIR_TABS.map((entry, index) => (
          <TabButton
            key={entry.id}
            id={`tab-${entry.id}`}
            active={tab === entry.id}
            label={entry.label}
            count={entry.id === 'parts' ? approvedParts.length : undefined}
            onClick={() => setTab(entry.id)}
            onKeyDown={(e) => handleTabKeyDown(e, index)}
            tabIndex={tab === entry.id ? 0 : -1}
            ariaControls={`tabpanel-${entry.id}`}
            buttonRef={(el) => { tabRefs.current[index] = el; }}
          />
        ))}
      </div>

      <div id={`tabpanel-${tab}`} role="tabpanel" aria-labelledby={`tab-${tab}`}>
        {tab === 'overview' && (
          <OverviewTab
            detail={detail}
            desktopEnabled={desktopEnabled}
            currency={currency}
            intakeEdit={props.intakeEdit}
            diagnosisEdit={props.diagnosisEdit}
            saveBusy={props.saveBusy}
            statusActor={props.statusActor}
            statusNote={props.statusNote}
            intakeDirty={props.intakeDirty}
            diagnosisDirty={props.diagnosisDirty}
            onIntakeChange={props.onIntakeChange}
            onDiagnosisChange={props.onDiagnosisChange}
            onReloadIntake={props.onReloadIntake}
            onReloadDiagnosis={props.onReloadDiagnosis}
            onSaveIntake={props.onSaveIntake}
            onSaveDiagnosis={props.onSaveDiagnosis}
            onStatusActor={props.onStatusActor}
            onStatusNote={props.onStatusNote}
            onChangeStatus={props.onChangeStatus}
          />
        )}

        {tab === 'estimate' && (
          <EstimateTab
            detail={detail}
            desktopEnabled={desktopEnabled}
            currency={currency}
            discountInput={discountInput}
            discountValid={discountValid}
            onDiscountChange={setDiscountInput}
            quoteState={quoteState}
            quoteReady={quoteReady}
            estimateBusy={estimateBusy}
            onAddLabor={() => setLaborDialog({ open: true, line: null })}
            onEditLabor={(line) => setLaborDialog({ open: true, line })}
            onRemoveLabor={removeLabor}
            onAddPart={() => setPartDialog({ open: true, line: null })}
            onEditPart={(line) => setPartDialog({ open: true, line })}
            onRemovePart={removePart}
            onApprove={() => {
              setEstimateNote('');
              setApproveOpen(true);
            }}
            onReject={() => {
              setEstimateNote('');
              setRejectOpen(true);
            }}
          />
        )}

        {tab === 'parts' && (
          <PartsTab
            detail={detail}
            desktopEnabled={desktopEnabled}
            currency={currency}
            onConsume={(part) => setPartAction({ mode: 'consume', part, consumeEvent: null })}
            onRestore={(part, consumeEvent) => setPartAction({ mode: 'restore', part, consumeEvent })}
          />
        )}

        {tab === 'timeline' && <TimelineTab detail={detail} jobSheet={props.jobSheet} jobSheetError={props.jobSheetError} currency={currency} />}
        {tab === 'payments' && (
          <RepairPaymentsSettlementView
            detail={detail}
            desktopEnabled={props.desktopEnabled}
            onReloadDetail={props.onReloadDetail}
            onSuccess={props.onSuccess}
            onErrorMessage={props.onErrorMessage}
          />
        )}
      </div>

      <LaborLineDialog
        open={laborDialog.open}
        desktopEnabled={desktopEnabled}
        line={laborDialog.line}
        onClose={() => setLaborDialog({ open: false, line: null })}
        onSubmit={submitLabor}
      />
      <PartLineDialog
        open={partDialog.open}
        desktopEnabled={desktopEnabled}
        line={partDialog.line}
        currency={currency}
        onClose={() => setPartDialog({ open: false, line: null })}
        onSubmit={submitPart}
      />
      <PartActionDialog
        action={partAction}
        detail={detail}
        desktopEnabled={desktopEnabled}
        onClose={() => setPartAction(null)}
        onSubmit={submitPartAction}
      />

      <Dialog
        open={approveOpen}
        title="Approve estimate"
        description="Approve the authoritative quote. This locks the revision and moves the repair into the In Progress workflow."
        onClose={() => setApproveOpen(false)}
        footer={
          <div className="flex flex-wrap justify-end gap-2">
            <Button variant="ghost" onClick={() => setApproveOpen(false)} disabled={estimateBusy === 'approve'}>Cancel</Button>
            <Button variant="primary" icon={estimateBusy === 'approve' ? <Loader2 size={16} className="motion-safe:animate-spin" /> : <Check size={16} />} onClick={doApprove} disabled={!approveReady()}>
              {estimateBusy === 'approve' ? 'Approving...' : 'Approve estimate'}
            </Button>
          </div>
        }
      >
        {!quoteReady && <p className="mb-3 rounded-lg border border-pos-warning/35 bg-pos-warning/10 p-3 text-sm text-pos-warning">A fresh authoritative quote for the current estimate is required before approval.</p>}
        <div className="space-y-3">
          <Input label="Actor label" value={estimateActor} onChange={(event) => setEstimateActor(event.target.value)} />
          <TextArea label="Approval note (optional)" value={estimateNote} rows={2} onChange={setEstimateNote} />
        </div>
      </Dialog>

      <Dialog
        open={rejectOpen}
        title="Reject estimate"
        description="Reject the draft estimate. The repair leaves the active pipeline and moves to history."
        onClose={() => setRejectOpen(false)}
        footer={
          <div className="flex flex-wrap justify-end gap-2">
            <Button variant="ghost" onClick={() => setRejectOpen(false)} disabled={estimateBusy === 'reject'}>Cancel</Button>
            <Button variant="danger" icon={estimateBusy === 'reject' ? <Loader2 size={16} className="motion-safe:animate-spin" /> : <Ban size={16} />} onClick={doReject} disabled={!desktopEnabled || !canRejectEstimate(detail) || Boolean(estimateBusy)}>
              {estimateBusy === 'reject' ? 'Rejecting...' : 'Reject estimate'}
            </Button>
          </div>
        }
      >
        <div className="space-y-3">
          <Input label="Actor label" value={estimateActor} onChange={(event) => setEstimateActor(event.target.value)} />
          <TextArea label="Rejection reason (optional)" value={estimateNote} rows={2} onChange={setEstimateNote} />
        </div>
      </Dialog>
    </div>
  );
}

function OverviewTab(props: {
  detail: RepairDetail;
  desktopEnabled: boolean;
  currency: string;
  intakeEdit: IntakeForm;
  diagnosisEdit: { diagnosis: string; internalNotes: string; customerVisibleNotes: string };
  saveBusy: string | null;
  statusActor: string;
  statusNote: string;
  intakeDirty: boolean;
  diagnosisDirty: boolean;
  onIntakeChange: (patch: Partial<IntakeForm>) => void;
  onDiagnosisChange: (patch: Partial<{ diagnosis: string; internalNotes: string; customerVisibleNotes: string }>) => void;
  onReloadIntake: () => void;
  onReloadDiagnosis: () => void;
  onSaveIntake: () => void;
  onSaveDiagnosis: () => void;
  onStatusActor: (value: string) => void;
  onStatusNote: (value: string) => void;
  onChangeStatus: (status: RepairStatus, confirm: boolean) => void;
}) {
  const { detail } = props;
  const actions = progressActionsForStatus(detail.status) as { status: RepairStatus; label: string; confirm: boolean }[];
  const current = currentEstimateRevision(detail);
  const approved = approvedEstimateRevision(detail);

  return (
    <div className="grid gap-5 xl:grid-cols-[minmax(0,64%)_minmax(320px,36%)]">
      <main className="space-y-5">
        <section className="rounded-lg border border-pos-border bg-pos-surface p-4">
          <h3 className="mb-3 text-lg font-semibold text-pos-text">Customer</h3>
          <SummaryRow label="Name snapshot" value={detail.customerNameSnapshot} />
          <SummaryRow label="Phone snapshot" value={detail.customerPhoneSnapshot} />
        </section>

        <section className="rounded-lg border border-pos-border bg-pos-surface p-4">
          <h3 className="mb-3 text-lg font-semibold text-pos-text">Device and intake</h3>
          {props.intakeDirty && (
            <div className="mb-3 flex flex-wrap items-center justify-between gap-3 rounded-lg border border-pos-warning/35 bg-pos-warning/10 p-3 text-sm text-pos-warning">
              <span>
                {canEditIntake(detail.status)
                  ? 'Unsaved intake values are shown. Reload only when you want to replace them with the latest saved values.'
                  : `This repair is ${statusLabel(detail.status)}. The draft is kept for copying, but intake resubmission is locked.`}
              </span>
              <Button variant="ghost" onClick={props.onReloadIntake} disabled={Boolean(props.saveBusy)}>
                Discard my changes
              </Button>
            </div>
          )}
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
          {props.diagnosisDirty && (
            <div className="mb-3 flex flex-wrap items-center justify-between gap-3 rounded-lg border border-pos-warning/35 bg-pos-warning/10 p-3 text-sm text-pos-warning">
              <span>
                {canEditDiagnosis(detail.status)
                  ? 'Unsaved diagnosis values are shown. Reload only when you want to replace them with the latest saved values.'
                  : `This repair is ${statusLabel(detail.status)}. The draft is kept for copying, but diagnosis resubmission is locked.`}
              </span>
              <Button variant="ghost" onClick={props.onReloadDiagnosis} disabled={Boolean(props.saveBusy)}>
                Discard my changes
              </Button>
            </div>
          )}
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
          <SummaryRow label="Revision status" value={revisionStatusLabel(current?.status)} />
          <SummaryRow label="Approved revision" value={detail.approvedEstimateRevision ? `Revision ${detail.approvedEstimateRevision}` : 'Not approved'} />
          <SummaryRow label="Grand total" value={approved ? formatMoney(approved.grandTotalMinor, props.currency) : current ? formatMoney(current.grandTotalMinor, props.currency) : null} />
          <p className="mt-3 rounded-lg border border-pos-border bg-pos-ink p-3 text-sm text-pos-muted">
            Open the Estimate tab to edit draft lines, refresh the authoritative quote, and approve or reject. Payment, delivery, cancellation, and final receipt remain out of this slice.
          </p>
        </section>
      </aside>
    </div>
  );
}

function MoneyRow({ label, value, strong }: { label: string; value: string; strong?: boolean }) {
  return (
    <div className="flex items-center justify-between gap-4 border-b border-pos-border/70 py-2 text-sm last:border-0">
      <span className="text-pos-muted">{label}</span>
      <span className={strong ? 'font-semibold text-pos-text' : 'text-pos-text'}>{value}</span>
    </div>
  );
}

function EstimateTab(props: {
  detail: RepairDetail;
  desktopEnabled: boolean;
  currency: string;
  discountInput: string;
  discountValid: boolean;
  onDiscountChange: (value: string) => void;
  quoteState: { loading: boolean; error: string | null; quote: RepairQuote | null; signature: string };
  quoteReady: boolean;
  estimateBusy: string | null;
  onAddLabor: () => void;
  onEditLabor: (line: RepairLaborLine) => void;
  onRemoveLabor: (line: RepairLaborLine) => void;
  onAddPart: () => void;
  onEditPart: (line: RepairPartLine) => void;
  onRemovePart: (line: RepairPartLine) => void;
  onApprove: () => void;
  onReject: () => void;
}) {
  const { detail, currency, quoteState } = props;
  const revNo = detail.currentEstimateRevision ?? null;
  const currentRev = currentEstimateRevision(detail);
  const editable = props.desktopEnabled && canEditDraftEstimate(detail);
  const readOnly = isReadOnlyRevision(currentRev);
  const labor = laborLinesForRevision(detail, revNo);
  const parts = partLinesForRevision(detail, revNo);
  const otherRevisions = (detail.estimates ?? []).filter((rev) => rev.revisionNumber !== revNo);

  // Draft totals come from the live authoritative quote; read-only revisions use
  // their persisted, Rust-computed snapshot. There is no frontend calculator.
  const draftQuote = quoteState.quote;
  const totals = isDraftRevision(currentRev)
    ? draftQuote
    : currentRev
      ? {
          repairDiscountMinor: currentRev.repairDiscountMinor,
          laborSubtotalMinor: currentRev.laborSubtotalMinor,
          partsSubtotalMinor: currentRev.partsSubtotalMinor,
          taxableAmountMinor: currentRev.taxableAmountMinor,
          taxTotalMinor: currentRev.taxTotalMinor,
          grandTotalMinor: currentRev.grandTotalMinor,
        }
      : null;

  return (
    <div className="grid gap-5 xl:grid-cols-[minmax(0,64%)_minmax(320px,36%)]">
      <main className="space-y-5">
        <section className="rounded-lg border border-pos-border bg-pos-surface p-4">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="flex items-center gap-3">
              <h3 className="text-lg font-semibold text-pos-text">
                {revNo ? `Revision ${revNo}` : 'No revision'}
              </h3>
              <Badge tone={currentRev?.status === 'approved' ? 'accent' : currentRev?.status === 'rejected' ? 'danger' : currentRev?.status === 'draft' ? 'neutral' : 'warning'}>
                {revisionStatusLabel(currentRev?.status)}
              </Badge>
              {readOnly && <span className="rounded-full border border-pos-border bg-pos-panel px-3 py-1 text-xs text-pos-muted">Read-only</span>}
            </div>
            {detail.approvedEstimateRevision && (
              <span className="text-sm text-pos-muted">Approved revision {detail.approvedEstimateRevision}</span>
            )}
          </div>
          {readOnly && (
            <p className="mt-3 rounded-lg border border-pos-border bg-pos-ink p-3 text-sm text-pos-muted">
              This revision is {revisionStatusLabel(currentRev?.status).toLowerCase()} and cannot be edited. Create revision is unavailable: the backend has no dedicated revision command, so no bypass is offered here.
            </p>
          )}
        </section>

        <section className="rounded-lg border border-pos-border bg-pos-surface p-4">
          <div className="mb-3 flex items-center justify-between gap-3">
            <h3 className="text-lg font-semibold text-pos-text">Labor lines</h3>
            {editable && <Button icon={<Plus size={16} />} onClick={props.onAddLabor}>Add labor</Button>}
          </div>
          {labor.length === 0 ? (
            <p className="text-sm text-pos-muted">No labor lines on this revision.</p>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full min-w-[520px] text-left text-sm">
                <thead className="border-b border-pos-border text-xs uppercase text-pos-muted">
                  <tr>
                    <th className="py-2 pr-3">Description</th>
                    <th className="py-2 pr-3 text-right">Qty</th>
                    <th className="py-2 pr-3 text-right">Unit</th>
                    <th className="py-2 pr-3 text-right">Discount</th>
                    <th className="py-2 pr-3 text-right">Total</th>
                    {editable && <th className="py-2 text-right">Actions</th>}
                  </tr>
                </thead>
                <tbody className="divide-y divide-pos-border">
                  {labor.map((line) => (
                    <tr key={line.id}>
                      <td className="py-2 pr-3 text-pos-text">{line.description}</td>
                      <td className="py-2 pr-3 text-right text-pos-text">{line.quantityUnits}</td>
                      <td className="py-2 pr-3 text-right text-pos-text">{formatMoney(line.unitPriceMinor, currency)}</td>
                      <td className="py-2 pr-3 text-right text-pos-muted">{formatMoney(line.lineDiscountMinor, currency)}</td>
                      <td className="py-2 pr-3 text-right font-medium text-pos-text">{formatMoney(line.lineTotalMinor, currency)}</td>
                      {editable && (
                        <td className="py-2 text-right">
                          <div className="flex justify-end gap-1">
                            <IconButton label="Edit labor line" onClick={() => props.onEditLabor(line)}>
                              <Pencil size={15} />
                            </IconButton>
                            <IconButton label="Remove labor line" onClick={() => props.onRemoveLabor(line)} disabled={props.estimateBusy === `labor-${line.id}`}>
                              <Trash2 size={15} />
                            </IconButton>
                          </div>
                        </td>
                      )}
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </section>

        <section className="rounded-lg border border-pos-border bg-pos-surface p-4">
          <div className="mb-3 flex items-center justify-between gap-3">
            <h3 className="text-lg font-semibold text-pos-text">Part lines</h3>
            {editable && <Button icon={<Plus size={16} />} onClick={props.onAddPart}>Add part</Button>}
          </div>
          {editable && (
            <p className="mb-3 rounded-lg border border-pos-warning/35 bg-pos-warning/10 p-3 text-xs text-pos-warning">
              Proposed only — stock is not consumed. Adding an estimate part never changes inventory. Stock moves only when a part is consumed after approval.
            </p>
          )}
          {parts.length === 0 ? (
            <p className="text-sm text-pos-muted">No part lines on this revision.</p>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full min-w-[560px] text-left text-sm">
                <thead className="border-b border-pos-border text-xs uppercase text-pos-muted">
                  <tr>
                    <th className="py-2 pr-3">Item</th>
                    <th className="py-2 pr-3 text-right">Qty</th>
                    <th className="py-2 pr-3 text-right">Price</th>
                    <th className="py-2 pr-3 text-right">Discount</th>
                    <th className="py-2 pr-3 text-right">Total</th>
                    {editable && <th className="py-2 text-right">Actions</th>}
                  </tr>
                </thead>
                <tbody className="divide-y divide-pos-border">
                  {parts.map((line) => (
                    <tr key={line.id}>
                      <td className="py-2 pr-3 text-pos-text">
                        {line.itemNameSnapshot}
                        <span className="block text-xs text-pos-muted">
                          {partMovesInventory(line) ? 'Tracked stock' : line.isServiceSnapshot ? 'Service (no stock)' : 'Non-stock'}
                        </span>
                      </td>
                      <td className="py-2 pr-3 text-right text-pos-text">{line.requestedQuantity}</td>
                      <td className="py-2 pr-3 text-right text-pos-text">{formatMoney(line.unitSellingPriceMinor, currency)}</td>
                      <td className="py-2 pr-3 text-right text-pos-muted">{formatMoney(line.lineDiscountMinor, currency)}</td>
                      <td className="py-2 pr-3 text-right font-medium text-pos-text">{formatMoney(line.lineTotalMinor, currency)}</td>
                      {editable && (
                        <td className="py-2 text-right">
                          <div className="flex justify-end gap-1">
                            <IconButton label="Edit part line" onClick={() => props.onEditPart(line)} disabled={line.consumedQuantity > 0}>
                              <Pencil size={15} />
                            </IconButton>
                            <IconButton label="Remove part line" onClick={() => props.onRemovePart(line)} disabled={line.consumedQuantity > 0 || props.estimateBusy === `part-${line.id}`}>
                              <Trash2 size={15} />
                            </IconButton>
                          </div>
                        </td>
                      )}
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </section>

        {otherRevisions.length > 0 && (
          <section className="rounded-lg border border-pos-border bg-pos-surface p-4">
            <h3 className="mb-3 text-lg font-semibold text-pos-text">Revision history</h3>
            <div className="space-y-2">
              {otherRevisions.map((rev) => (
                <div key={rev.id} className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-pos-border bg-pos-ink p-3 text-sm">
                  <span className="font-medium text-pos-text">Revision {rev.revisionNumber}</span>
                  <Badge tone={rev.status === 'approved' ? 'accent' : rev.status === 'rejected' ? 'danger' : 'neutral'}>{revisionStatusLabel(rev.status)}</Badge>
                  <span className="text-pos-muted">Grand total {formatMoney(rev.grandTotalMinor, currency)}</span>
                </div>
              ))}
            </div>
          </section>
        )}
      </main>

      <aside className="space-y-5">
        <section className="rounded-lg border border-pos-border bg-pos-surface p-4">
          <h3 className="mb-3 text-lg font-semibold text-pos-text">Repair discount</h3>
          {editable ? (
            <>
              <Input
                label={`Discount (${currency})`}
                value={props.discountInput}
                onChange={(event) => props.onDiscountChange(event.target.value)}
                aria-invalid={!props.discountValid}
              />
              {!props.discountValid && <p className="mt-1 text-xs text-pos-danger">Enter a valid amount with up to two decimals.</p>}
            </>
          ) : (
            <SummaryRow label="Repair discount" value={currentRev ? formatMoney(currentRev.repairDiscountMinor, currency) : null} />
          )}
        </section>

        <section className="rounded-lg border border-pos-border bg-pos-surface p-4">
          <h3 className="mb-3 flex items-center gap-2 text-lg font-semibold text-pos-text">
            <ClipboardCheck size={18} /> Authoritative quote
          </h3>
          {isDraftRevision(currentRev) ? (
            quoteState.loading ? (
              <div className="flex items-center gap-2 text-sm text-pos-muted"><Loader2 size={16} className="motion-safe:animate-spin" /> Requesting quote from backend...</div>
            ) : quoteState.error ? (
              <p role="alert" className="rounded-lg border border-pos-danger/35 bg-pos-danger/10 p-3 text-sm text-pos-danger">{quoteState.error}</p>
            ) : !props.desktopEnabled ? (
              <p className="text-sm text-pos-muted">Quotes are computed by the desktop backend only. Browser Preview performs no quote call.</p>
            ) : !totals ? (
              <p className="text-sm text-pos-muted">Add labor or parts to request an authoritative quote.</p>
            ) : (
              <QuoteTotals totals={totals} currency={currency} />
            )
          ) : totals ? (
            <QuoteTotals totals={totals} currency={currency} />
          ) : (
            <p className="text-sm text-pos-muted">No estimate totals are available.</p>
          )}
        </section>

        {(canApproveEstimate(detail) || canRejectEstimate(detail)) && (
          <section className="rounded-lg border border-pos-border bg-pos-surface p-4">
            <h3 className="mb-3 text-lg font-semibold text-pos-text">Approval</h3>
            {!props.quoteReady && (
              <p className="mb-3 text-xs text-pos-muted">Approval unlocks once a fresh authoritative quote matches the current estimate.</p>
            )}
            <div className="grid gap-2">
              <Button
                variant="primary"
                icon={<Check size={16} />}
                onClick={props.onApprove}
                disabled={!props.desktopEnabled || !canApproveEstimate(detail) || !props.quoteReady || Boolean(props.estimateBusy)}
              >
                Approve estimate
              </Button>
              <Button
                variant="danger"
                icon={<Ban size={16} />}
                onClick={props.onReject}
                disabled={!props.desktopEnabled || !canRejectEstimate(detail) || Boolean(props.estimateBusy)}
              >
                Reject estimate
              </Button>
            </div>
          </section>
        )}
      </aside>
    </div>
  );
}

function QuoteTotals({ totals, currency }: { totals: { repairDiscountMinor: number; laborSubtotalMinor: number; partsSubtotalMinor: number; taxableAmountMinor: number; taxTotalMinor: number; grandTotalMinor: number }; currency: string }) {
  return (
    <div>
      <MoneyRow label="Labor subtotal" value={formatMoney(totals.laborSubtotalMinor, currency)} />
      <MoneyRow label="Parts subtotal" value={formatMoney(totals.partsSubtotalMinor, currency)} />
      <MoneyRow label="Repair discount" value={formatMoney(totals.repairDiscountMinor, currency)} />
      <MoneyRow label="Taxable amount" value={formatMoney(totals.taxableAmountMinor, currency)} />
      <MoneyRow label="Tax" value={formatMoney(totals.taxTotalMinor, currency)} />
      <MoneyRow label="Grand total" value={formatMoney(totals.grandTotalMinor, currency)} strong />
    </div>
  );
}

function PartsTab(props: {
  detail: RepairDetail;
  desktopEnabled: boolean;
  currency: string;
  onConsume: (part: RepairPartLine) => void;
  onRestore: (part: RepairPartLine, consumeEvent: RepairPartEvent) => void;
}) {
  const { detail, currency } = props;
  const approvedRevision = detail.approvedEstimateRevision ?? null;
  const parts = approvedRevision != null ? partLinesForRevision(detail, approvedRevision) : [];
  const consumeAllowed = props.desktopEnabled && canConsumeRepairParts(detail);
  const restoreAllowed = props.desktopEnabled && canRestoreRepairParts(detail);

  if (approvedRevision == null) {
    return (
      <section className="rounded-lg border border-pos-border bg-pos-surface p-6 text-center">
        <Package size={22} className="mx-auto text-pos-muted" />
        <p className="mt-2 text-sm text-pos-muted">No approved estimate yet. Parts can be consumed only after an estimate is approved.</p>
      </section>
    );
  }

  if (parts.length === 0) {
    return (
      <section className="rounded-lg border border-pos-border bg-pos-surface p-6 text-center">
        <Package size={22} className="mx-auto text-pos-muted" />
        <p className="mt-2 text-sm text-pos-muted">The approved estimate has no part lines.</p>
      </section>
    );
  }

  return (
    <div className="space-y-4">
      {parts.map((part) => {
        const consumeEvents = consumeEventsForPart(detail, part.id);
        const remaining = remainingConsumable(part);
        const net = netInstalledQuantity(part);
        const moves = partMovesInventory(part);
        return (
          <section key={part.id} className="rounded-lg border border-pos-border bg-pos-surface p-4">
            <div className="flex flex-wrap items-start justify-between gap-3">
              <div>
                <h3 className="text-lg font-semibold text-pos-text">{part.itemNameSnapshot}</h3>
                <p className="mt-1 text-sm text-pos-muted">
                  {moves ? 'Tracked stock item — consumption and restoration move auditable inventory.' : 'Service or non-stock line — no inventory quantity movement occurs.'}
                </p>
              </div>
              {remaining > 0 && (
                <Button icon={<Package size={16} />} onClick={() => props.onConsume(part)} disabled={!consumeAllowed}>
                  Consume
                </Button>
              )}
            </div>

            <div className="mt-3 grid grid-cols-2 gap-2 text-sm md:grid-cols-4">
              <div className="rounded-lg border border-pos-border bg-pos-ink p-3">
                <p className="text-pos-muted">Requested</p>
                <p className="mt-1 font-semibold text-pos-text">{part.requestedQuantity}</p>
              </div>
              <div className="rounded-lg border border-pos-border bg-pos-ink p-3">
                <p className="text-pos-muted">Consumed</p>
                <p className="mt-1 font-semibold text-pos-text">{part.consumedQuantity}</p>
              </div>
              <div className="rounded-lg border border-pos-border bg-pos-ink p-3">
                <p className="text-pos-muted">Restored</p>
                <p className="mt-1 font-semibold text-pos-text">{part.restoredQuantity}</p>
              </div>
              <div className="rounded-lg border border-pos-border bg-pos-ink p-3">
                <p className="text-pos-muted">Net installed</p>
                <p className="mt-1 font-semibold text-pos-text">{net}</p>
              </div>
            </div>

            {consumeEvents.length > 0 && (
              <div className="mt-3">
                <h4 className="mb-2 text-sm font-semibold text-pos-text">Consumption &amp; restoration events</h4>
                <div className="space-y-2">
                  {consumeEvents.map((event) => {
                    const restorable = remainingRestorableEvent(detail, event);
                    return (
                      <div key={event.id} className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-pos-border bg-pos-ink p-3 text-sm">
                        <span className="text-pos-text">Consumed {event.quantity} on {formatDateTime(event.createdAt)}</span>
                        <span className="text-pos-muted">Cost {formatMoney(event.totalCostMinor, currency)}</span>
                        <div className="flex items-center gap-3">
                          <span className="text-pos-muted">{restorable} restorable</span>
                          {restorable > 0 && (
                            <Button icon={<RotateCcw size={16} />} onClick={() => props.onRestore(part, event)} disabled={!restoreAllowed}>
                              Restore
                            </Button>
                          )}
                        </div>
                      </div>
                    );
                  })}
                </div>
              </div>
            )}
          </section>
        );
      })}
    </div>
  );
}

function TimelineTab(props: { detail: RepairDetail; jobSheet: RepairDocument | null; jobSheetError: string | null; currency: string }) {
  const { detail } = props;
  const jobFields = renderJobSheetFields(props.jobSheet);
  return (
    <div className="grid gap-5 xl:grid-cols-2">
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

      <div className="space-y-5">
        <section className="rounded-lg border border-pos-border bg-pos-surface p-4">
          <h3 className="mb-3 flex items-center gap-2 text-lg font-semibold text-pos-text"><FileText size={18} /> Documents</h3>
          {detail.documents.length === 0 ? (
            <p className="text-sm text-pos-muted">No documents recorded.</p>
          ) : (
            <div className="space-y-2">
              {detail.documents.map((doc) => (
                <div key={doc.id} className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-pos-border bg-pos-ink p-3 text-sm">
                  <span className="font-medium text-pos-text">{documentTypeLabel(doc.documentType)}</span>
                  <span className="text-pos-muted">Revision {doc.revisionNumber}</span>
                  <span className="text-pos-muted">{formatDateTime(doc.createdAt)}</span>
                </div>
              ))}
            </div>
          )}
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
      </div>
    </div>
  );
}

const documentTypeLabel = (type: string) =>
  ({
    job_sheet: 'Job sheet',
    estimate: 'Approved estimate',
    final_receipt: 'Final receipt',
    cancellation: 'Cancellation',
    unrepairable: 'Unrepairable record',
  })[type] ?? type;

function LaborLineDialog(props: {
  open: boolean;
  desktopEnabled: boolean;
  line: RepairLaborLine | null;
  onClose: () => void;
  onSubmit: (values: LaborForm) => Promise<string | null>;
}) {
  const [form, setForm] = useState<LaborForm>(emptyLaborForm);
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    if (!props.open) return;
    setError(null);
    setSaving(false);
    setForm(
      props.line
        ? {
            description: props.line.description,
            quantity: String(props.line.quantityUnits),
            unitPrice: formatMinorToInput(props.line.unitPriceMinor),
            lineDiscount: formatMinorToInput(props.line.lineDiscountMinor),
          }
        : emptyLaborForm,
    );
  }, [props.open, props.line]);

  const submit = async () => {
    if (saving) return;
    setSaving(true);
    setError(null);
    const message = await props.onSubmit(form);
    if (message) {
      setError(message);
      setSaving(false);
    }
  };

  return (
    <Dialog
      open={props.open}
      title={props.line ? 'Edit labor line' : 'Add labor line'}
      onClose={props.onClose}
      panelClassName="max-w-lg"
      footer={
        <div className="flex flex-wrap justify-end gap-2">
          <Button variant="ghost" onClick={props.onClose} disabled={saving}>Cancel</Button>
          <Button variant="primary" icon={saving ? <Loader2 size={16} className="motion-safe:animate-spin" /> : <Save size={16} />} onClick={submit} disabled={saving || !props.desktopEnabled}>
            {saving ? 'Saving...' : 'Save labor'}
          </Button>
        </div>
      }
    >
      {error && <p role="alert" className="mb-3 rounded-lg border border-pos-danger/35 bg-pos-danger/10 p-3 text-sm text-pos-danger">{error}</p>}
      <div className="space-y-3">
        <TextArea label="Description" value={form.description} rows={2} onChange={(value) => setForm((f) => ({ ...f, description: value }))} />
        <div className="grid gap-3 md:grid-cols-3">
          <Input label="Quantity" value={form.quantity} onChange={(event) => setForm((f) => ({ ...f, quantity: event.target.value }))} />
          <Input label="Unit price" value={form.unitPrice} onChange={(event) => setForm((f) => ({ ...f, unitPrice: event.target.value }))} />
          <Input label="Line discount" value={form.lineDiscount} onChange={(event) => setForm((f) => ({ ...f, lineDiscount: event.target.value }))} />
        </div>
        <p className="text-xs text-pos-muted">The backend recomputes and validates every total. These inputs are validated only for basic shape.</p>
      </div>
    </Dialog>
  );
}

function PartLineDialog(props: {
  open: boolean;
  desktopEnabled: boolean;
  line: RepairPartLine | null;
  currency: string;
  onClose: () => void;
  onSubmit: (values: PartForm) => Promise<string | null>;
}) {
  const [form, setForm] = useState<PartForm>(emptyPartForm);
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [search, setSearch] = useState('');
  const [results, setResults] = useState<PosItem[]>([]);
  const [searching, setSearching] = useState(false);

  useEffect(() => {
    if (!props.open) return;
    setError(null);
    setSaving(false);
    setSearch('');
    setResults([]);
    setForm(
      props.line
        ? {
            itemId: props.line.itemId != null ? String(props.line.itemId) : '',
            itemName: props.line.itemNameSnapshot,
            requestedQuantity: String(props.line.requestedQuantity),
            sellingPrice: formatMinorToInput(props.line.unitSellingPriceMinor),
            lineDiscount: formatMinorToInput(props.line.lineDiscountMinor),
          }
        : emptyPartForm,
    );
  }, [props.open, props.line]);

  useEffect(() => {
    if (!props.open || props.line) return;
    let cancelled = false;
    setSearching(true);
    salesClient
      .searchItems({ search, limit: 20, offset: 0 })
      .then((page) => {
        if (!cancelled) setResults(page.items);
      })
      .catch(() => {
        if (!cancelled) setResults([]);
      })
      .finally(() => {
        if (!cancelled) setSearching(false);
      });
    return () => {
      cancelled = true;
    };
  }, [props.open, props.line, search]);

  const selectItem = (item: PosItem) => {
    setForm((f) => ({
      ...f,
      itemId: String(item.id),
      itemName: item.name,
      sellingPrice: formatMinorToInput(item.salePriceMinor),
    }));
  };

  const submit = async () => {
    if (saving) return;
    setSaving(true);
    setError(null);
    const message = await props.onSubmit(form);
    if (message) {
      setError(message);
      setSaving(false);
    }
  };

  return (
    <Dialog
      open={props.open}
      title={props.line ? 'Edit part line' : 'Add part line'}
      description="Proposed only — stock is not consumed by adding an estimate part."
      onClose={props.onClose}
      panelClassName="max-w-2xl"
      footer={
        <div className="flex flex-wrap justify-end gap-2">
          <Button variant="ghost" onClick={props.onClose} disabled={saving}>Cancel</Button>
          <Button variant="primary" icon={saving ? <Loader2 size={16} className="motion-safe:animate-spin" /> : <Save size={16} />} onClick={submit} disabled={saving || !props.desktopEnabled || (!props.line && !form.itemId)}>
            {saving ? 'Saving...' : 'Save part'}
          </Button>
        </div>
      }
    >
      {error && <p role="alert" className="mb-3 rounded-lg border border-pos-danger/35 bg-pos-danger/10 p-3 text-sm text-pos-danger">{error}</p>}
      <p className="mb-3 rounded-lg border border-pos-warning/35 bg-pos-warning/10 p-3 text-xs text-pos-warning">Proposed only — stock not yet consumed.</p>
      {props.line ? (
        <div className="mb-3 rounded-lg border border-pos-border bg-pos-ink p-3 text-sm">
          <p className="text-pos-muted">Item</p>
          <p className="mt-1 font-semibold text-pos-text">{form.itemName}</p>
        </div>
      ) : (
        <div className="mb-3 space-y-2">
          <SearchInput label="Search inventory" placeholder="Search items by name or SKU" value={search} onChange={(event) => setSearch(event.target.value)} />
          <div className="max-h-48 space-y-1 overflow-y-auto rounded-lg border border-pos-border bg-pos-ink p-2">
            {searching ? (
              <p className="p-2 text-sm text-pos-muted">Searching...</p>
            ) : results.length === 0 ? (
              <p className="p-2 text-sm text-pos-muted">No items found.</p>
            ) : (
              results.map((item) => (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => selectItem(item)}
                  className={`flex w-full items-center justify-between gap-3 rounded-lg border px-3 py-2 text-left text-sm transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-pos-focus ${
                    form.itemId === String(item.id) ? 'border-pos-accent bg-pos-accent/10' : 'border-pos-border hover:border-pos-border-strong'
                  }`}
                >
                  <span className="min-w-0 truncate text-pos-text">
                    {item.name}
                    <span className="block text-xs text-pos-muted">{item.sku}{item.isService ? ' - Service' : item.trackStock ? ' - Tracked stock' : ' - Non-stock'}</span>
                  </span>
                  <span className="shrink-0 text-pos-muted">{formatMoney(item.salePriceMinor, props.currency)}</span>
                </button>
              ))
            )}
          </div>
        </div>
      )}
      <div className="grid gap-3 md:grid-cols-3">
        <Input label="Requested quantity" value={form.requestedQuantity} onChange={(event) => setForm((f) => ({ ...f, requestedQuantity: event.target.value }))} />
        <Input label="Selling price" value={form.sellingPrice} onChange={(event) => setForm((f) => ({ ...f, sellingPrice: event.target.value }))} />
        <Input label="Line discount" value={form.lineDiscount} onChange={(event) => setForm((f) => ({ ...f, lineDiscount: event.target.value }))} />
      </div>
    </Dialog>
  );
}

function PartActionDialog(props: {
  action: { mode: 'consume' | 'restore'; part: RepairPartLine; consumeEvent: RepairPartEvent | null } | null;
  detail: RepairDetail;
  desktopEnabled: boolean;
  onClose: () => void;
  onSubmit: (quantity: number) => Promise<string | null>;
}) {
  const [value, setValue] = useState('1');
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    if (!props.action) return;
    setValue('1');
    setError(null);
    setSaving(false);
  }, [props.action]);

  if (!props.action) return null;
  const { mode, part, consumeEvent } = props.action;
  const max = mode === 'consume' ? remainingConsumable(part) : remainingRestorableEvent(props.detail, consumeEvent);

  const submit = async () => {
    if (saving) return;
    const quantity = Number(value.trim());
    if (!/^\d+$/.test(value.trim()) || !Number.isInteger(quantity)) {
      setError('Enter a whole number.');
      return;
    }
    setSaving(true);
    setError(null);
    const message = await props.onSubmit(quantity);
    if (message) {
      setError(message);
      setSaving(false);
    }
  };

  return (
    <Dialog
      open={Boolean(props.action)}
      title={mode === 'consume' ? 'Consume part' : 'Restore part'}
      description={mode === 'consume' ? 'Consuming decrements tracked stock through an auditable movement.' : 'Restoring returns tracked stock through an auditable reversal.'}
      onClose={props.onClose}
      panelClassName="max-w-md"
      footer={
        <div className="flex flex-wrap justify-end gap-2">
          <Button variant="ghost" onClick={props.onClose} disabled={saving}>Cancel</Button>
          <Button
            variant="primary"
            icon={saving ? <Loader2 size={16} className="motion-safe:animate-spin" /> : mode === 'consume' ? <Package size={16} /> : <RotateCcw size={16} />}
            onClick={submit}
            disabled={saving || !props.desktopEnabled || max <= 0}
          >
            {saving ? 'Working...' : mode === 'consume' ? 'Consume' : 'Restore'}
          </Button>
        </div>
      }
    >
      {error && <p role="alert" className="mb-3 rounded-lg border border-pos-danger/35 bg-pos-danger/10 p-3 text-sm text-pos-danger">{error}</p>}
      <div className="space-y-3">
        <p className="text-sm text-pos-muted">{part.itemNameSnapshot}</p>
        {!partMovesInventory(part) && (
          <p className="rounded-lg border border-pos-border bg-pos-ink p-3 text-xs text-pos-muted">This is a service or non-stock line — no inventory quantity movement occurs.</p>
        )}
        <Input label={`Quantity (max ${max})`} value={value} onChange={(event) => setValue(event.target.value)} />
      </div>
    </Dialog>
  );
}
