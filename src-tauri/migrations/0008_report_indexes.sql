-- Phase 5 Reporting Indexes
-- Forward-only. Never edit released migrations.

CREATE INDEX idx_repair_jobs_created_at
    ON repair_jobs (created_at DESC, id DESC);

CREATE INDEX idx_stock_movements_created_at
    ON stock_movements (created_at DESC, id DESC);
