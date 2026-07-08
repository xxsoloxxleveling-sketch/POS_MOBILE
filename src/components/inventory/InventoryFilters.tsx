import { useEffect, useState } from 'react';
import { FilterX } from 'lucide-react';
import { Button, SearchInput, Select } from '../ui';
import type { ReferenceOptions } from './useReferenceOptions';
import { hasActiveItemFilters } from '../../lib/inventoryClientCore.mjs';

export interface ItemFilters {
  search: string;
  brandId: string;
  categoryId: string;
  partTypeId: string;
  supplierId: string;
  stockStatus: string;
  status: string;
}

interface FiltersProps {
  filters: ItemFilters;
  references: ReferenceOptions;
  disabled: boolean;
  onChange: (next: Partial<ItemFilters>) => void;
  onClear: () => void;
}

const STOCK_STATUS_OPTIONS = [
  { value: 'healthy', label: 'Healthy' },
  { value: 'low', label: 'Low stock' },
  { value: 'out_of_stock', label: 'Out of stock' },
];

const ARCHIVE_OPTIONS = [
  { value: 'active', label: 'Active' },
  { value: 'archived', label: 'Archived' },
  { value: 'all', label: 'Active + archived' },
];

const SEARCH_DEBOUNCE_MS = 250;

/**
 * Server-driven inventory filters. General text search is debounced; pressing
 * Enter commits immediately (so an exact barcode/SKU scan is not delayed).
 * Reference filters send explicit ids. A clear-all action resets everything.
 */
export function InventoryFilters({ filters, references, disabled, onChange, onClear }: FiltersProps) {
  const [searchText, setSearchText] = useState(filters.search);

  // Keep the local field in sync when filters are cleared/reset externally.
  useEffect(() => {
    setSearchText(filters.search);
  }, [filters.search]);

  // Debounce general search typing into the committed filter state.
  useEffect(() => {
    if (searchText === filters.search) {
      return;
    }
    const handle = setTimeout(() => {
      onChange({ search: searchText });
    }, SEARCH_DEBOUNCE_MS);
    return () => clearTimeout(handle);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [searchText]);

  const submitSearchNow = () => {
    if (searchText !== filters.search) {
      onChange({ search: searchText });
    }
  };

  return (
    <div className="grid gap-3 border-b border-pos-border p-4 lg:grid-cols-[minmax(0,1fr)_auto]">
      <form
        onSubmit={(event) => {
          event.preventDefault();
          submitSearchNow();
        }}
      >
        <SearchInput
          label="Search inventory"
          placeholder="Search name, SKU, barcode, brand, or model"
          value={searchText}
          disabled={disabled}
          onChange={(event) => setSearchText(event.target.value)}
        />
      </form>

      <div className="flex flex-wrap items-center gap-2">
        <Select
          aria-label="Filter by brand"
          value={filters.brandId}
          disabled={disabled}
          placeholder="All brands"
          options={references.brands}
          onChange={(event) => onChange({ brandId: event.target.value })}
          className="min-w-36"
        />
        <Select
          aria-label="Filter by category"
          value={filters.categoryId}
          disabled={disabled}
          placeholder="All categories"
          options={references.categories}
          onChange={(event) => onChange({ categoryId: event.target.value })}
          className="min-w-36"
        />
        <Select
          aria-label="Filter by part type"
          value={filters.partTypeId}
          disabled={disabled}
          placeholder="All part types"
          options={references.partTypes}
          onChange={(event) => onChange({ partTypeId: event.target.value })}
          className="min-w-36"
        />
        <Select
          aria-label="Filter by supplier"
          value={filters.supplierId}
          disabled={disabled}
          placeholder="All suppliers"
          options={references.suppliers}
          onChange={(event) => onChange({ supplierId: event.target.value })}
          className="min-w-36"
        />
        <Select
          aria-label="Filter by stock status"
          value={filters.stockStatus}
          disabled={disabled}
          placeholder="Any stock status"
          options={STOCK_STATUS_OPTIONS}
          onChange={(event) => onChange({ stockStatus: event.target.value })}
          className="min-w-36"
        />
        <Select
          aria-label="Filter by archive state"
          value={filters.status}
          disabled={disabled}
          options={ARCHIVE_OPTIONS}
          onChange={(event) => onChange({ status: event.target.value })}
          className="min-w-36"
        />
        <Button
          variant="ghost"
          icon={<FilterX size={16} />}
          disabled={disabled || !hasActiveItemFilters(filters)}
          onClick={onClear}
        >
          Clear
        </Button>
      </div>
    </div>
  );
}
