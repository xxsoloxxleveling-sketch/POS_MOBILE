import { Sparkles } from 'lucide-react';
import { EmptyState } from './ui';

export function ForecastWidget() {
  return (
    <EmptyState
      icon={<Sparkles size={22} />}
      title="Forecast unavailable"
      description="Forecasting is disabled until real historical sales data exists. No random projection values are generated in Phase 0."
    />
  );
}
