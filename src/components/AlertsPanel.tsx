import { TriangleAlert } from 'lucide-react';
import { EmptyState } from './ui';

export function AlertsPanel() {
  return (
    <EmptyState
      icon={<TriangleAlert size={22} />}
      title="No live alerts"
      description="Low-stock, overdue repair, and payment alerts will appear after the relevant backend workflows exist."
    />
  );
}
