import { Clock3 } from 'lucide-react';
import { EmptyState } from './ui';

export function RecentTransactions() {
  return (
    <EmptyState
      icon={<Clock3 size={22} />}
      title="No recent activity"
      description="Sales, repair, payment, and credit activity will appear only after persisted transactions exist."
    />
  );
}
