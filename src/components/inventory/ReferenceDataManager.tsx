import { useCallback, useEffect, useState } from 'react';
import { Pencil, Plus, Power, RotateCcw } from 'lucide-react';
import {
  Badge,
  Button,
  EmptyState,
  ErrorState,
  IconButton,
  Input,
  LoadingState,
  SearchInput,
  Select,
} from '../ui';
import { Field } from './Field';
import {
  inventoryClient,
  type DeviceModel,
  type ReferenceRecord,
  type Supplier,
} from '../../lib/inventoryClient';
import type { ClientError } from '../../lib/tauriClient';
import {
  validateDeviceModelForm,
  validateReferenceName,
  validateSupplierForm,
} from '../../lib/inventoryClientCore.mjs';

type EntityKind = 'brands' | 'categories' | 'partTypes' | 'deviceModels' | 'suppliers';

interface ManagerProps {
  kind: EntityKind;
  canPersist: boolean;
  /** Active brands, needed for the device-model brand selector. */
  brandOptions: { value: string; label: string }[];
  /** Notify the parent so item dropdowns refresh after a reference change. */
  onChanged: () => void;
}

type AnyRecord = ReferenceRecord | DeviceModel | Supplier;

const KIND_LABELS: Record<EntityKind, { singular: string; plural: string }> = {
  brands: { singular: 'Brand', plural: 'Brands' },
  categories: { singular: 'Category', plural: 'Categories' },
  partTypes: { singular: 'Part type', plural: 'Part types' },
  deviceModels: { singular: 'Device model', plural: 'Device models' },
  suppliers: { singular: 'Supplier', plural: 'Suppliers' },
};

const conflictMessage = (error: ClientError, singular: string): string => {
  if (error.code === 'conflict') {
    return `A ${singular.toLowerCase()} with that name already exists.`;
  }
  if (error.code === 'validation_error') {
    return 'Please correct the highlighted fields.';
  }
  return error.message;
};

/**
 * One reusable management interface for every reference-data kind. Supports
 * search, list, create, edit, deactivate, reactivate, and conflict feedback.
 * Device models require an explicit brand; suppliers expose contact fields.
 */
export function ReferenceDataManager({ kind, canPersist, brandOptions, onChanged }: ManagerProps) {
  const labels = KIND_LABELS[kind];
  const client = inventoryClient[kind];

  const [records, setRecords] = useState<AnyRecord[]>([]);
  const [loading, setLoading] = useState(canPersist);
  const [error, setError] = useState(false);
  const [search, setSearch] = useState('');
  const [busyId, setBusyId] = useState<number | null>(null);

  const [editing, setEditing] = useState<AnyRecord | null>(null);
  const [creating, setCreating] = useState(false);

  const load = useCallback(() => {
    if (!canPersist) {
      setLoading(false);
      return;
    }
    let cancelled = false;
    setLoading(true);
    setError(false);
    const params = { search: search.trim() || undefined, limit: 200 };
    client
      .list(params)
      .then((page: { items: AnyRecord[] }) => {
        if (!cancelled) {
          setRecords(page.items);
        }
      })
      .catch(() => {
        if (!cancelled) {
          setError(true);
        }
      })
      .finally(() => {
        if (!cancelled) {
          setLoading(false);
        }
      });
    return () => {
      cancelled = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [kind, canPersist, search]);

  useEffect(() => {
    const cleanup = load();
    return cleanup;
  }, [load]);

  const afterMutation = () => {
    load();
    onChanged();
  };

  const toggleActive = async (record: AnyRecord) => {
    if (!canPersist) {
      return;
    }
    setBusyId(record.id);
    try {
      if (record.isActive) {
        await client.deactivate(record.id);
      } else {
        await client.reactivate(record.id);
      }
      afterMutation();
    } catch {
      // A failed toggle leaves the confirmed state unchanged; reload to be sure.
      load();
    } finally {
      setBusyId(null);
    }
  };

  const closeForm = () => {
    setEditing(null);
    setCreating(false);
  };

  const formOpen = creating || editing !== null;

  return (
    <div className="flex flex-col gap-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="w-full max-w-sm">
          <SearchInput
            label={`Search ${labels.plural.toLowerCase()}`}
            placeholder={`Search ${labels.plural.toLowerCase()}`}
            value={search}
            disabled={!canPersist}
            onChange={(event) => setSearch(event.target.value)}
          />
        </div>
        <Button
          variant="primary"
          icon={<Plus size={16} />}
          disabled={!canPersist}
          onClick={() => {
            setEditing(null);
            setCreating(true);
          }}
        >
          New {labels.singular.toLowerCase()}
        </Button>
      </div>

      {formOpen && (
        <ReferenceForm
          kind={kind}
          record={editing}
          brandOptions={brandOptions}
          canPersist={canPersist}
          onCancel={closeForm}
          onSaved={() => {
            closeForm();
            afterMutation();
          }}
        />
      )}

      {error ? (
        <ErrorState title={`${labels.plural} unavailable`} onRetry={load} />
      ) : loading && records.length === 0 ? (
        <LoadingState label={`Loading ${labels.plural.toLowerCase()}`} />
      ) : records.length === 0 ? (
        <EmptyState
          title={`No ${labels.plural.toLowerCase()} yet`}
          description={`Create your first ${labels.singular.toLowerCase()} to use it across inventory.`}
        />
      ) : (
        <div className="overflow-x-auto rounded-lg border border-pos-border">
          <table className="w-full border-collapse text-left text-sm">
            <thead>
              <tr className="border-b border-pos-border text-xs uppercase tracking-wide text-pos-muted">
                <th scope="col" className="px-3 py-2 font-medium">Name</th>
                {kind === 'deviceModels' && <th scope="col" className="px-3 py-2 font-medium">Model code</th>}
                {kind === 'suppliers' && <th scope="col" className="px-3 py-2 font-medium">Contact</th>}
                <th scope="col" className="px-3 py-2 font-medium">Status</th>
                <th scope="col" className="px-3 py-2 text-right font-medium">Actions</th>
              </tr>
            </thead>
            <tbody>
              {records.map((record) => (
                <tr key={record.id} className="border-b border-pos-border/60">
                  <td className="px-3 py-2 font-medium text-pos-text">{record.name}</td>
                  {kind === 'deviceModels' && (
                    <td className="px-3 py-2 text-pos-muted">{(record as DeviceModel).modelCode ?? '—'}</td>
                  )}
                  {kind === 'suppliers' && (
                    <td className="px-3 py-2 text-pos-muted">
                      {(record as Supplier).phone ?? (record as Supplier).email ?? '—'}
                    </td>
                  )}
                  <td className="px-3 py-2">
                    <Badge tone={record.isActive ? 'success' : 'neutral'}>
                      {record.isActive ? 'Active' : 'Inactive'}
                    </Badge>
                  </td>
                  <td className="px-3 py-2">
                    <div className="flex items-center justify-end gap-1">
                      <IconButton
                        label={`Edit ${record.name}`}
                        disabled={!canPersist || busyId === record.id}
                        onClick={() => {
                          setCreating(false);
                          setEditing(record);
                        }}
                      >
                        <Pencil size={16} />
                      </IconButton>
                      <IconButton
                        label={record.isActive ? `Deactivate ${record.name}` : `Reactivate ${record.name}`}
                        disabled={!canPersist || busyId === record.id}
                        onClick={() => toggleActive(record)}
                      >
                        {record.isActive ? <Power size={16} /> : <RotateCcw size={16} />}
                      </IconButton>
                    </div>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}

interface ReferenceFormProps {
  kind: EntityKind;
  record: AnyRecord | null;
  brandOptions: { value: string; label: string }[];
  canPersist: boolean;
  onCancel: () => void;
  onSaved: () => void;
}

function ReferenceForm({ kind, record, brandOptions, canPersist, onCancel, onSaved }: ReferenceFormProps) {
  const labels = KIND_LABELS[kind];
  // Every reference client shares a create/update(id, request) shape; the
  // per-kind validator produces the matching request, so treat it uniformly.
  const client = inventoryClient[kind] as {
    create: (request: unknown) => Promise<AnyRecord>;
    update: (id: number, request: unknown) => Promise<AnyRecord>;
  };

  const [values, setValues] = useState<Record<string, string>>(() => seedValues(kind, record));
  const [fieldErrors, setFieldErrors] = useState<Partial<Record<string, string>>>({});
  const [banner, setBanner] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    setValues(seedValues(kind, record));
    setFieldErrors({});
    setBanner(null);
  }, [kind, record]);

  const set = (field: string, value: string) => {
    setValues((current) => ({ ...current, [field]: value }));
    setFieldErrors((current) => ({ ...current, [field]: undefined }));
    setBanner(null);
  };

  const validate = (
    formValues: Record<string, string>,
  ): { valid: boolean; errors: Record<string, string>; request?: unknown } => {
    if (kind === 'deviceModels') {
      return validateDeviceModelForm(formValues) as { valid: boolean; errors: Record<string, string>; request?: unknown };
    }
    if (kind === 'suppliers') {
      return validateSupplierForm(formValues) as { valid: boolean; errors: Record<string, string>; request?: unknown };
    }
    return validateReferenceName(formValues) as { valid: boolean; errors: Record<string, string>; request?: unknown };
  };

  const handleSubmit = async (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (saving || !canPersist) {
      return;
    }
    const validation = validate(values);
    if (!validation.valid) {
      setFieldErrors(validation.errors);
      return;
    }
    setSaving(true);
    setBanner(null);
    try {
      if (record) {
        await client.update(record.id, validation.request);
      } else {
        await client.create(validation.request);
      }
      onSaved();
    } catch (error) {
      setBanner(conflictMessage(error as ClientError, labels.singular));
    } finally {
      setSaving(false);
    }
  };

  return (
    <form
      onSubmit={handleSubmit}
      className="flex flex-col gap-3 rounded-lg border border-pos-border bg-pos-surface p-4"
      noValidate
    >
      <h3 className="text-sm font-semibold text-pos-text">
        {record ? `Edit ${labels.singular.toLowerCase()}` : `New ${labels.singular.toLowerCase()}`}
      </h3>

      {banner && (
        <div role="alert" className="rounded-lg border border-pos-danger/35 bg-pos-danger/5 p-3 text-sm text-pos-text">
          {banner}
        </div>
      )}

      <fieldset disabled={!canPersist || saving} className="contents">
        {kind === 'deviceModels' && (
          <Field error={fieldErrors.brandId}>
            <Select
              label="Brand"
              name="brandId"
              value={values.brandId ?? ''}
              placeholder="Select a brand"
              options={brandOptions}
              onChange={(e) => set('brandId', e.target.value)}
              aria-invalid={Boolean(fieldErrors.brandId)}
            />
          </Field>
        )}

        <Field error={fieldErrors.name}>
          <Input
            label="Name"
            name="name"
            value={values.name ?? ''}
            onChange={(e) => set('name', e.target.value)}
            aria-invalid={Boolean(fieldErrors.name)}
            autoComplete="off"
          />
        </Field>

        {kind === 'deviceModels' && (
          <Field>
            <Input
              label="Model code (optional)"
              name="modelCode"
              value={values.modelCode ?? ''}
              onChange={(e) => set('modelCode', e.target.value)}
              autoComplete="off"
            />
          </Field>
        )}

        {kind === 'suppliers' && (
          <div className="grid grid-cols-1 gap-3 md:grid-cols-2">
            <Field>
              <Input
                label="Phone (optional)"
                name="phone"
                value={values.phone ?? ''}
                onChange={(e) => set('phone', e.target.value)}
                autoComplete="off"
              />
            </Field>
            <Field>
              <Input
                label="Email (optional)"
                name="email"
                value={values.email ?? ''}
                onChange={(e) => set('email', e.target.value)}
                autoComplete="off"
              />
            </Field>
            <Field>
              <Input
                label="Address (optional)"
                name="address"
                value={values.address ?? ''}
                onChange={(e) => set('address', e.target.value)}
                autoComplete="off"
              />
            </Field>
            <Field>
              <Input
                label="Notes (optional)"
                name="notes"
                value={values.notes ?? ''}
                onChange={(e) => set('notes', e.target.value)}
                autoComplete="off"
              />
            </Field>
          </div>
        )}
      </fieldset>

      <div className="flex justify-end gap-2">
        <Button variant="ghost" onClick={onCancel} disabled={saving}>
          Cancel
        </Button>
        <Button type="submit" variant="primary" disabled={!canPersist || saving}>
          {saving ? 'Saving…' : record ? 'Save' : 'Create'}
        </Button>
      </div>
    </form>
  );
}

function seedValues(kind: EntityKind, record: AnyRecord | null): Record<string, string> {
  if (kind === 'deviceModels') {
    const model = record as DeviceModel | null;
    return {
      name: model?.name ?? '',
      brandId: model ? String(model.brandId) : '',
      modelCode: model?.modelCode ?? '',
    };
  }
  if (kind === 'suppliers') {
    const supplier = record as Supplier | null;
    return {
      name: supplier?.name ?? '',
      phone: supplier?.phone ?? '',
      email: supplier?.email ?? '',
      address: supplier?.address ?? '',
      notes: supplier?.notes ?? '',
    };
  }
  return { name: record?.name ?? '' };
}
