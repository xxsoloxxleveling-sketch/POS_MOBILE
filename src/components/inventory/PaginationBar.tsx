import { ChevronLeft, ChevronRight } from 'lucide-react';
import { Button, Select } from '../ui';
import { PAGE_SIZE_OPTIONS, buildPageInfo } from '../../lib/inventoryClientCore.mjs';

interface PaginationBarProps {
  total: number;
  limit: number;
  offset: number;
  disabled: boolean;
  onPrev: () => void;
  onNext: () => void;
  onPageSize: (size: number) => void;
}

const PAGE_SIZE_SELECT = PAGE_SIZE_OPTIONS.map((size: number) => ({
  value: String(size),
  label: `${size} / page`,
}));

/** Previous/next pagination plus page-size selection, driven by backend totals. */
export function PaginationBar({
  total,
  limit,
  offset,
  disabled,
  onPrev,
  onNext,
  onPageSize,
}: PaginationBarProps) {
  const info = buildPageInfo({ total, limit, offset });

  return (
    <div className="flex flex-wrap items-center justify-between gap-3 border-t border-pos-border p-3 text-sm text-pos-muted">
      <div aria-live="polite">
        {info.total === 0 ? 'No items' : `Showing ${info.from}–${info.to} of ${info.total}`}
      </div>
      <div className="flex items-center gap-2">
        <Select
          aria-label="Items per page"
          value={String(limit)}
          options={PAGE_SIZE_SELECT}
          disabled={disabled}
          onChange={(event) => onPageSize(Number(event.target.value))}
          className="min-w-28"
        />
        <Button
          variant="secondary"
          icon={<ChevronLeft size={16} />}
          disabled={disabled || !info.hasPrev}
          onClick={onPrev}
        >
          Prev
        </Button>
        <span className="min-w-20 text-center tabular-nums">
          {info.pageCount === 0 ? '0 / 0' : `${info.page} / ${info.pageCount}`}
        </span>
        <Button
          variant="secondary"
          icon={<ChevronRight size={16} />}
          disabled={disabled || !info.hasNext}
          onClick={onNext}
        >
          Next
        </Button>
      </div>
    </div>
  );
}
