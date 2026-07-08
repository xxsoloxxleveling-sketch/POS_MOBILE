import type { InventorySummary } from '../../lib/inventoryClient';
import { formatMinorUnits } from '../../lib/inventoryClientCore.mjs';

interface SummaryCardsProps {
  summary: InventorySummary | null;
  currencyCode: string;
  loading: boolean;
}

interface Metric {
  label: string;
  value: string;
  tone?: 'default' | 'warning' | 'danger';
}

/**
 * Inventory summary metrics sourced entirely from `get_inventory_summary`.
 * Money uses the persisted store currency and integer minor units.
 */
export function SummaryCards({ summary, currencyCode, loading }: SummaryCardsProps) {
  const metrics: Metric[] = summary
    ? [
        { label: 'Total SKUs', value: String(summary.totalSkus) },
        { label: 'Active SKUs', value: String(summary.activeSkus) },
        { label: 'Tracked units', value: String(summary.totalTrackedUnits) },
        { label: 'Value at cost', value: formatMinorUnits(summary.inventoryValueCostMinor, currencyCode) },
        { label: 'Value at retail', value: formatMinorUnits(summary.inventoryValueSaleMinor, currencyCode) },
        {
          label: 'Low stock',
          value: String(summary.lowStockCount),
          tone: summary.lowStockCount > 0 ? 'warning' : 'default',
        },
        {
          label: 'Out of stock',
          value: String(summary.outOfStockCount),
          tone: summary.outOfStockCount > 0 ? 'danger' : 'default',
        },
      ]
    : [];

  if (loading && !summary) {
    return (
      <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 xl:grid-cols-7" aria-hidden="true">
        {Array.from({ length: 7 }).map((_, index) => (
          <div key={index} className="h-20 animate-pulse rounded-lg border border-pos-border bg-pos-surface" />
        ))}
      </div>
    );
  }

  if (!summary) {
    return null;
  }

  const toneClass = {
    default: 'text-pos-text',
    warning: 'text-pos-warning',
    danger: 'text-pos-danger',
  } as const;

  return (
    <dl className="grid grid-cols-2 gap-3 sm:grid-cols-3 xl:grid-cols-7">
      {metrics.map((metric) => (
        <div
          key={metric.label}
          className="rounded-lg border border-pos-border bg-pos-surface px-3 py-3"
        >
          <dt className="text-xs font-medium text-pos-muted">{metric.label}</dt>
          <dd className={`mt-1 text-lg font-semibold ${toneClass[metric.tone ?? 'default']}`}>
            {metric.value}
          </dd>
        </div>
      ))}
    </dl>
  );
}
