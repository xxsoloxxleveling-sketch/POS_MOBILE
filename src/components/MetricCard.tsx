import { cn } from '../lib/utils';
import { TrendingUp, TrendingDown } from 'lucide-react';

interface MetricCardProps {
  title: string;
  value: string;
  trend: number;
  highlightTheme?: 'gold' | 'emerald' | 'amber' | 'crimson' | 'none';
}

export function MetricCard({ title, value, trend, highlightTheme = 'none' }: MetricCardProps) {
  const isPositive = trend >= 0;

  const highlightClasses = {
    none: 'text-white',
    gold: 'text-pos-accent',
    emerald: 'text-pos-success',
    amber: 'text-pos-warning',
    crimson: 'text-pos-danger',
  };

  return (
    <div className="bg-pos-surface border border-gray-800 rounded-2xl p-6 flex flex-col gap-4 relative overflow-hidden group">
      <h3 className="text-gray-400 text-sm font-medium tracking-wide uppercase">{title}</h3>
      <div className="flex items-end justify-between">
        <span className={cn("text-3xl sm:text-4xl font-bold tracking-tight", highlightClasses[highlightTheme])}>
          {value}
        </span>
        <div className={cn(
          "flex items-center gap-1 text-sm font-medium px-2 py-1 rounded-full",
          isPositive ? "bg-pos-success/10 text-pos-success" : "bg-pos-danger/10 text-pos-danger"
        )}>
          {isPositive ? <TrendingUp size={14} /> : <TrendingDown size={14} />}
          <span>{Math.abs(trend)}%</span>
        </div>
      </div>
      
      {/* Subtle bottom highlight bar on hover */}
      <div className="absolute bottom-0 left-0 h-1 w-full bg-gradient-to-r from-transparent via-gray-700 to-transparent opacity-0 group-hover:opacity-100 transition-opacity"></div>
    </div>
  );
}
