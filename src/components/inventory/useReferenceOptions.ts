import { useCallback, useEffect, useState } from 'react';
import { inventoryClient, type DeviceModel } from '../../lib/inventoryClient';
import type { SelectOption } from '../ui';
import { mergeDeviceModel, mergeReferenceOption } from '../../lib/quickCreateReferenceCore.mjs';

/** A reference family whose active options can be optimistically extended. */
export type MergeableReferenceKind = 'brands' | 'categories' | 'partTypes' | 'suppliers';

/** Confirmed active reference options used to populate item-form dropdowns. */
export interface ReferenceOptions {
  brands: SelectOption[];
  categories: SelectOption[];
  partTypes: SelectOption[];
  suppliers: SelectOption[];
  deviceModels: DeviceModel[];
  loading: boolean;
  error: boolean;
  reload: () => void;
  /** Immediately add a just-created simple reference so it is selectable now. */
  addReference: (kind: MergeableReferenceKind, record: { id: number; name: string }) => void;
  /** Immediately add a just-created device model so it is selectable now. */
  addDeviceModel: (record: DeviceModel) => void;
}

const toOptions = <T extends { id: number; name: string }>(items: T[]): SelectOption[] =>
  items.map((item) => ({ value: String(item.id), label: item.name }));

// A generous page size: reference lists in a single shop stay small, and the
// backend clamps to its own maximum regardless.
const REF_LIMIT = 200;

/**
 * Load active reference data for item and filter dropdowns. Only runs inside the
 * desktop runtime (`enabled`); browser preview supplies empty option lists so no
 * invoke fires and nothing is fabricated.
 */
export function useReferenceOptions(enabled: boolean): ReferenceOptions {
  const [brands, setBrands] = useState<SelectOption[]>([]);
  const [categories, setCategories] = useState<SelectOption[]>([]);
  const [partTypes, setPartTypes] = useState<SelectOption[]>([]);
  const [suppliers, setSuppliers] = useState<SelectOption[]>([]);
  const [deviceModels, setDeviceModels] = useState<DeviceModel[]>([]);
  const [loading, setLoading] = useState(enabled);
  const [error, setError] = useState(false);

  const reload = useCallback(() => {
    if (!enabled) {
      setLoading(false);
      return;
    }
    let cancelled = false;
    setLoading(true);
    setError(false);
    const params = { activeOnly: true, limit: REF_LIMIT };
    Promise.all([
      inventoryClient.brands.list(params),
      inventoryClient.categories.list(params),
      inventoryClient.partTypes.list(params),
      inventoryClient.suppliers.list(params),
      inventoryClient.deviceModels.list(params),
    ])
      .then(([b, c, p, s, d]) => {
        if (cancelled) {
          return;
        }
        setBrands(toOptions(b.items));
        setCategories(toOptions(c.items));
        setPartTypes(toOptions(p.items));
        setSuppliers(toOptions(s.items));
        setDeviceModels(d.items);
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
  }, [enabled]);

  useEffect(() => {
    const cleanup = reload();
    return cleanup;
  }, [reload]);

  const setterByKind: Record<
    MergeableReferenceKind,
    React.Dispatch<React.SetStateAction<SelectOption[]>>
  > = {
    brands: setBrands,
    categories: setCategories,
    partTypes: setPartTypes,
    suppliers: setSuppliers,
  };

  const addReference = useCallback(
    (kind: MergeableReferenceKind, record: { id: number; name: string }) => {
      setterByKind[kind]((current) => mergeReferenceOption(current, record));
    },
    // Setters are stable; the map is recreated each render but its members are not.
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [],
  );

  const addDeviceModel = useCallback((record: DeviceModel) => {
    setDeviceModels((current) => mergeDeviceModel(current, record));
  }, []);

  return {
    brands,
    categories,
    partTypes,
    suppliers,
    deviceModels,
    loading,
    error,
    reload,
    addReference,
    addDeviceModel,
  };
}
