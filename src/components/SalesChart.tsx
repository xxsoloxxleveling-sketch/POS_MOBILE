import { LineChart } from 'lucide-react';
import { EmptyState } from './ui';

interface SalesChartProps {
  period?: number;
}

export function SalesChart({ period = 30 }: SalesChartProps) {
  return (
    <EmptyState
      icon={<LineChart size={22} />}
      title="Sales chart unavailable"
      description={`A ${period}-day sales chart will be shown after real sale and expense records are available.`}
    />
  );
}
