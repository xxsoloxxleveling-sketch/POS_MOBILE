import { PieChart } from 'lucide-react';
import { EmptyState } from './ui';

export function InventoryChart() {
  return (
    <EmptyState
      icon={<PieChart size={22} />}
      title="Inventory chart unavailable"
      description="Category charts will be rendered from real inventory records after Phase 2."
    />
  );
}
