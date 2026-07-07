import { ClipboardList, Plus, Wrench } from 'lucide-react';
import { Badge, Button, EmptyState } from '../components/ui';

const columns = ['Intake', 'Waiting for parts', 'In progress', 'Ready for pickup'];

export function Repairs() {
  return (
    <div className="mx-auto flex h-full w-full max-w-[1600px] flex-col gap-5">
      <div className="flex flex-col justify-between gap-3 sm:flex-row sm:items-center">
        <div>
          <Badge tone="warning">Repair persistence pending</Badge>
          <h2 className="mt-2 text-2xl font-semibold text-pos-text">Repair pipeline</h2>
          <p className="mt-1 text-sm text-pos-muted">
            Job intake and part consumption will be enabled after backend transactions exist.
          </p>
        </div>
        <Button disabled variant="primary" icon={<Plus size={18} />}>
          New job
        </Button>
      </div>

      <div className="grid min-h-[520px] flex-1 gap-4 overflow-x-auto pb-2 lg:grid-cols-4">
        {columns.map((column) => (
          <section key={column} className="min-w-64 rounded-lg border border-pos-border bg-pos-surface">
            <div className="flex items-center justify-between border-b border-pos-border p-4">
              <h3 className="font-semibold text-pos-text">{column}</h3>
              <Badge>0</Badge>
            </div>
            <div className="p-4">
              <EmptyState
                className="min-h-72"
                icon={column === 'Intake' ? <ClipboardList size={20} /> : <Wrench size={20} />}
                title="No jobs"
                description="Real repair jobs will appear here after Phase 4 persistence is implemented."
              />
            </div>
          </section>
        ))}
      </div>
    </div>
  );
}
