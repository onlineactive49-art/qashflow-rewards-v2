-- =============================================================================
-- QashFlow Rewards V2.0 — Migration 002: Support Tickets & Dynamic Translations
-- =============================================================================

CREATE TABLE IF NOT EXISTS support_tickets (
  id                  UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  ticket_number       VARCHAR(32) NOT NULL UNIQUE,
  user_id             UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  category            VARCHAR(32) NOT NULL CHECK (category IN ('payout','order','affiliate','cpa','account','other')),
  subject             VARCHAR(160) NOT NULL,
  message             TEXT NOT NULL,
  status              VARCHAR(20) NOT NULL DEFAULT 'open'
                      CHECK (status IN ('open','in_progress','resolved','closed')),
  admin_reply         TEXT,
  replied_by_admin_id UUID REFERENCES admin_users(id),
  created_at          TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at          TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_support_tickets_user ON support_tickets(user_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_support_tickets_status ON support_tickets(status, created_at DESC);

CREATE TABLE IF NOT EXISTS translation_overrides (
  key                 VARCHAR(120) PRIMARY KEY,
  value_ar            TEXT NOT NULL,
  value_en            TEXT NOT NULL,
  value_fr            TEXT NOT NULL,
  updated_by_admin_id UUID REFERENCES admin_users(id),
  updated_at          TIMESTAMPTZ NOT NULL DEFAULT now()
);
