-- Phase 7: Production Performance Composite & Partial Indexes
-- Accelerates home KPIs, affiliate order breakdowns, commission clearing/reversals, and risk triage.

CREATE INDEX IF NOT EXISTS idx_orders_affiliate_type_status
  ON orders(affiliate_user_id, order_type, order_status)
  WHERE affiliate_user_id IS NOT NULL;

CREATE INDEX IF NOT EXISTS idx_orders_buyer_created
  ON orders(buyer_user_id, created_at DESC)
  WHERE buyer_user_id IS NOT NULL;

CREATE INDEX IF NOT EXISTS idx_affiliate_comm_user_status
  ON affiliate_commissions(user_id, status);

CREATE INDEX IF NOT EXISTS idx_referral_comm_source_event
  ON referral_commissions(source_event_type, source_event_id);

CREATE INDEX IF NOT EXISTS idx_users_risk_score_high
  ON users(risk_score DESC)
  WHERE risk_score > 0;
