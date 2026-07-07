import { Database, DatabaseZap, Loader2, MonitorSmartphone, TriangleAlert } from 'lucide-react';
import type { LucideIcon } from 'lucide-react';
import { Badge } from './ui';
import { useAppInit } from '../app/AppInitProvider';
import type { DatabaseStatus } from '../app/AppInitProvider';

type Tone = 'neutral' | 'success' | 'warning' | 'danger' | 'accent';

interface StatusPresentation {
  label: string;
  tone: Tone;
  Icon: LucideIcon;
  spin?: boolean;
}

// Local-database status only. This is intentionally distinct from internet
// connectivity: an unreachable network never changes this indicator, and it
// never reads "offline".
const PRESENTATION: Record<DatabaseStatus, StatusPresentation> = {
  initializing: { label: 'Database: Initializing', tone: 'warning', Icon: Loader2, spin: true },
  ready: { label: 'Database: Ready', tone: 'success', Icon: DatabaseZap },
  unavailable: { label: 'Database: Unavailable', tone: 'danger', Icon: TriangleAlert },
  browser_preview: { label: 'Database: Browser preview', tone: 'neutral', Icon: MonitorSmartphone },
};

/**
 * Accessible local-database status indicator for the shell header. Combines a
 * readable text label with a distinct icon so status is never conveyed by color
 * alone.
 */
export function DatabaseStatusBadge() {
  const { databaseStatus } = useAppInit();
  const { label, tone, Icon, spin } = PRESENTATION[databaseStatus] ?? {
    label: 'Database: Unknown',
    tone: 'neutral' as Tone,
    Icon: Database,
  };

  return (
    <Badge tone={tone} className="gap-1.5" role="status" aria-live="polite" aria-label={label}>
      <Icon size={13} aria-hidden="true" className={spin ? 'animate-spin' : undefined} />
      <span>{label}</span>
    </Badge>
  );
}
