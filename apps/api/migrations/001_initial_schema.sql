-- =============================================================================
-- QashFlow Rewards V2.0 — Complete PostgreSQL Initial Schema (001)
-- Covers ALL 34 blueprint tables + idempotency_keys, digital_entitlements,
-- refresh_tokens, and system_settings + Double-Entry & Append-Only Triggers.
-- =============================================================================

CREATE EXTENSION IF NOT EXISTS pgcrypto;
CREATE EXTENSION IF NOT EXISTS citext;

-- -----------------------------------------------------------------------------
-- 1. Currencies & Countries (Geo & Multi-Currency Foundation)
-- -----------------------------------------------------------------------------
CREATE TABLE currencies (
  code            CHAR(3) PRIMARY KEY CHECK (code ~ '^[A-Z]{3}$'),
  name_ar         VARCHAR(64) NOT NULL,
  name_en         VARCHAR(64) NOT NULL,
  name_fr         VARCHAR(64) NOT NULL,
  symbol_ar       VARCHAR(16) NOT NULL,
  symbol_latin    VARCHAR(16) NOT NULL,
  decimal_places  SMALLINT NOT NULL DEFAULT 2 CHECK (decimal_places BETWEEN 0 AND 4),
  rate_per_usd    NUMERIC(18, 8) NOT NULL CHECK (rate_per_usd > 0),
  is_active       BOOLEAN NOT NULL DEFAULT true,
  rate_updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE countries (
  code                       CHAR(2) PRIMARY KEY CHECK (code ~ '^[A-Z]{2}$'),
  name_ar                    VARCHAR(80) NOT NULL,
  name_en                    VARCHAR(80) NOT NULL,
  name_fr                    VARCHAR(80) NOT NULL,
  default_currency_code      CHAR(3) NOT NULL REFERENCES currencies(code),
  dial_code                  VARCHAR(10) NOT NULL,
  is_active                  BOOLEAN NOT NULL DEFAULT true,
  cod_enabled                BOOLEAN NOT NULL DEFAULT true,
  cpa_enabled                BOOLEAN NOT NULL DEFAULT true,
  crypto_payout_allowed      BOOLEAN NOT NULL DEFAULT false,
  min_withdrawal_minor       BIGINT NOT NULL DEFAULT 2000 CHECK (min_withdrawal_minor > 0),
  default_shipping_fee_minor BIGINT NOT NULL DEFAULT 0 CHECK (default_shipping_fee_minor >= 0),
  updated_at                 TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX idx_countries_active ON countries(is_active);
CREATE INDEX idx_countries_currency ON countries(default_currency_code);

-- -----------------------------------------------------------------------------
-- 2. Users, Profiles & Sessions (Auth & Identity)
-- -----------------------------------------------------------------------------
CREATE TABLE users (
  id                  UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  email               CITEXT NOT NULL UNIQUE,
  phone               VARCHAR(32) UNIQUE,
  password_hash       TEXT,
  oauth_provider      VARCHAR(32),
  oauth_sub           VARCHAR(128),
  status              VARCHAR(24) NOT NULL DEFAULT 'active'
                      CHECK (status IN ('active','suspended','banned','pending_verification')),
  email_verified_at   TIMESTAMPTZ,
  two_factor_enabled  BOOLEAN NOT NULL DEFAULT false,
  referral_code       VARCHAR(24) NOT NULL UNIQUE,
  referred_by_user_id UUID REFERENCES users(id) CHECK (referred_by_user_id IS NULL OR referred_by_user_id <> id),
  risk_score          SMALLINT NOT NULL DEFAULT 0 CHECK (risk_score BETWEEN 0 AND 100),
  last_login_at       TIMESTAMPTZ,
  created_at          TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at          TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX idx_users_oauth_unique ON users(oauth_provider, oauth_sub) WHERE oauth_sub IS NOT NULL;
CREATE INDEX idx_users_referred_by ON users(referred_by_user_id);
CREATE INDEX idx_users_status_created ON users(status, created_at DESC);

CREATE TABLE user_profiles (
  user_id                 UUID PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
  full_name               VARCHAR(120) NOT NULL,
  avatar_url              TEXT,
  language_code           CHAR(2) NOT NULL DEFAULT 'ar' CHECK (language_code IN ('ar','fr','en')),
  country_code            CHAR(2) NOT NULL REFERENCES countries(code),
  preferred_currency_code CHAR(3) NOT NULL REFERENCES currencies(code),
  city                    VARCHAR(100),
  kyc_status              VARCHAR(20) NOT NULL DEFAULT 'none'
                          CHECK (kyc_status IN ('none','pending','verified','rejected')),
  storefront_slug         VARCHAR(64) UNIQUE,
  marketing_channels      JSONB NOT NULL DEFAULT '[]'::jsonb,
  created_at              TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at              TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX idx_user_profiles_country ON user_profiles(country_code);
CREATE INDEX idx_user_profiles_kyc ON user_profiles(kyc_status);

-- -----------------------------------------------------------------------------
-- 3. Admin RBAC & Audit Logs
-- -----------------------------------------------------------------------------
CREATE TABLE admin_roles (
  id             UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  code           VARCHAR(48) NOT NULL UNIQUE,
  name_ar        VARCHAR(80) NOT NULL,
  name_en        VARCHAR(80) NOT NULL,
  is_system_role BOOLEAN NOT NULL DEFAULT false,
  created_at     TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE admin_permissions (
  id             UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  role_id        UUID NOT NULL REFERENCES admin_roles(id) ON DELETE CASCADE,
  permission_key VARCHAR(80) NOT NULL,
  UNIQUE(role_id, permission_key)
);
CREATE INDEX idx_admin_permissions_role ON admin_permissions(role_id);

CREATE TABLE admin_users (
  id            UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id       UUID UNIQUE REFERENCES users(id),
  email         CITEXT NOT NULL UNIQUE,
  password_hash TEXT,
  role_id       UUID NOT NULL REFERENCES admin_roles(id),
  mfa_enabled   BOOLEAN NOT NULL DEFAULT false,
  is_active     BOOLEAN NOT NULL DEFAULT true,
  last_login_at TIMESTAMPTZ,
  created_at    TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX idx_admin_users_role ON admin_users(role_id);

CREATE TABLE refresh_tokens (
  id          UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  actor_type  VARCHAR(10) NOT NULL CHECK (actor_type IN ('user','admin')),
  actor_id    UUID NOT NULL,
  family_id   UUID NOT NULL,
  token_hash  CHAR(64) NOT NULL UNIQUE,
  expires_at  TIMESTAMPTZ NOT NULL,
  revoked_at  TIMESTAMPTZ,
  replaced_by UUID REFERENCES refresh_tokens(id),
  ip_address  INET,
  user_agent  VARCHAR(255),
  created_at  TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX idx_refresh_tokens_actor ON refresh_tokens(actor_type, actor_id);
CREATE INDEX idx_refresh_tokens_family ON refresh_tokens(family_id);

CREATE TABLE audit_logs (
  id            UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  actor_type    VARCHAR(16) NOT NULL CHECK (actor_type IN ('admin','system','webhook')),
  actor_id      UUID,
  action        VARCHAR(80) NOT NULL,
  resource_type VARCHAR(48) NOT NULL,
  resource_id   VARCHAR(80) NOT NULL,
  before_state  JSONB,
  after_state   JSONB,
  ip_address    INET,
  user_agent    VARCHAR(255),
  created_at    TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX idx_audit_logs_created ON audit_logs(created_at DESC);
CREATE INDEX idx_audit_logs_actor ON audit_logs(actor_id, created_at DESC);
CREATE INDEX idx_audit_logs_resource ON audit_logs(resource_type, resource_id);

-- -----------------------------------------------------------------------------
-- 4. Double-Entry Financial Ledger, Wallets, Payment Providers & Payouts
-- -----------------------------------------------------------------------------
CREATE TABLE wallets (
  id                      UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id                 UUID NOT NULL REFERENCES users(id) ON DELETE RESTRICT,
  currency_code           CHAR(3) NOT NULL DEFAULT 'USD' REFERENCES currencies(code),
  available_balance_minor BIGINT NOT NULL DEFAULT 0 CHECK (available_balance_minor >= 0),
  pending_balance_minor   BIGINT NOT NULL DEFAULT 0 CHECK (pending_balance_minor >= 0),
  reversed_balance_minor  BIGINT NOT NULL DEFAULT 0 CHECK (reversed_balance_minor >= 0),
  points_balance          BIGINT NOT NULL DEFAULT 0 CHECK (points_balance >= 0),
  version                 BIGINT NOT NULL DEFAULT 1,
  updated_at              TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE(user_id, currency_code)
);

CREATE TABLE ledger_accounts (
  id            UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  code          VARCHAR(96) NOT NULL UNIQUE,
  owner_type    VARCHAR(16) NOT NULL CHECK (owner_type IN ('system','user','supplier')),
  owner_id      UUID,
  account_type  VARCHAR(24) NOT NULL CHECK (account_type IN ('asset','liability','revenue','expense','equity')),
  bucket        VARCHAR(32) NOT NULL,
  currency_code CHAR(3) NOT NULL DEFAULT 'USD' REFERENCES currencies(code),
  balance_minor BIGINT NOT NULL DEFAULT 0,
  created_at    TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX idx_ledger_accounts_owner_bucket
  ON ledger_accounts(owner_type, COALESCE(owner_id, '00000000-0000-0000-0000-000000000000'::uuid), bucket, currency_code);

CREATE TABLE transactions (
  id              UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  idempotency_key VARCHAR(128) NOT NULL UNIQUE,
  user_id         UUID REFERENCES users(id),
  tx_type         VARCHAR(40) NOT NULL,
  status          VARCHAR(20) NOT NULL DEFAULT 'posted'
                  CHECK (status IN ('posted','pending','reversed','failed')),
  reference_type  VARCHAR(32),
  reference_id    UUID,
  amount_minor    BIGINT NOT NULL CHECK (amount_minor > 0),
  currency_code   CHAR(3) NOT NULL DEFAULT 'USD' REFERENCES currencies(code),
  description     TEXT NOT NULL,
  metadata        JSONB NOT NULL DEFAULT '{}'::jsonb,
  created_at      TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX idx_transactions_user_created ON transactions(user_id, created_at DESC);
CREATE INDEX idx_transactions_ref ON transactions(reference_type, reference_id);
CREATE INDEX idx_transactions_type_status ON transactions(tx_type, status);

CREATE TABLE ledger_entries (
  id                  UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  transaction_id      UUID NOT NULL REFERENCES transactions(id) ON DELETE RESTRICT,
  ledger_account_id   UUID NOT NULL REFERENCES ledger_accounts(id) ON DELETE RESTRICT,
  direction           VARCHAR(6) NOT NULL CHECK (direction IN ('debit','credit')),
  amount_minor        BIGINT NOT NULL CHECK (amount_minor > 0),
  currency_code       CHAR(3) NOT NULL DEFAULT 'USD' REFERENCES currencies(code),
  balance_after_minor BIGINT NOT NULL,
  created_at          TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX idx_ledger_entries_account_created ON ledger_entries(ledger_account_id, created_at DESC);
CREATE INDEX idx_ledger_entries_tx ON ledger_entries(transaction_id);

CREATE TABLE payment_providers (
  id                   UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  code                 VARCHAR(40) NOT NULL UNIQUE,
  display_name_ar      VARCHAR(80) NOT NULL,
  display_name_en      VARCHAR(80) NOT NULL,
  display_name_fr      VARCHAR(80) NOT NULL,
  direction            VARCHAR(16) NOT NULL CHECK (direction IN ('payin','payout','both')),
  adapter_key          VARCHAR(64) NOT NULL,
  supported_countries  CHAR(2)[] NOT NULL,
  supported_currencies CHAR(3)[] NOT NULL,
  fee_fixed_minor      BIGINT NOT NULL DEFAULT 0 CHECK (fee_fixed_minor >= 0),
  fee_percent          NUMERIC(6, 4) NOT NULL DEFAULT 0 CHECK (fee_percent >= 0 AND fee_percent <= 100),
  min_amount_minor     BIGINT NOT NULL CHECK (min_amount_minor > 0),
  max_amount_minor     BIGINT NOT NULL CHECK (max_amount_minor >= min_amount_minor),
  config_encrypted     TEXT,
  compliance_verified  BOOLEAN NOT NULL DEFAULT false,
  is_active            BOOLEAN NOT NULL DEFAULT false,
  updated_at           TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX idx_payment_providers_countries ON payment_providers USING GIN(supported_countries);
CREATE INDEX idx_payment_providers_dir_active ON payment_providers(direction, is_active);

CREATE TABLE payout_requests (
  id                     UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  idempotency_key        VARCHAR(128) NOT NULL UNIQUE,
  user_id                UUID NOT NULL REFERENCES users(id),
  wallet_id              UUID NOT NULL REFERENCES wallets(id),
  payment_provider_id    UUID NOT NULL REFERENCES payment_providers(id),
  country_code           CHAR(2) NOT NULL REFERENCES countries(code),
  requested_amount_minor BIGINT NOT NULL CHECK (requested_amount_minor > 0),
  fee_amount_minor       BIGINT NOT NULL DEFAULT 0 CHECK (fee_amount_minor >= 0),
  net_payout_minor       BIGINT NOT NULL CHECK (net_payout_minor > 0),
  currency_code          CHAR(3) NOT NULL REFERENCES currencies(code),
  fx_rate_snapshot       NUMERIC(18, 8) NOT NULL,
  destination_encrypted  TEXT NOT NULL,
  destination_masked     VARCHAR(64) NOT NULL,
  status                 VARCHAR(24) NOT NULL DEFAULT 'pending'
                         CHECK (status IN ('pending','risk_review','approved','processing','paid','rejected','failed')),
  risk_score             SMALLINT NOT NULL DEFAULT 0,
  ledger_hold_tx_id      UUID NOT NULL REFERENCES transactions(id),
  ledger_final_tx_id     UUID REFERENCES transactions(id),
  external_payout_ref    VARCHAR(128),
  reviewed_by_admin_id   UUID REFERENCES admin_users(id),
  review_note            TEXT,
  created_at             TIMESTAMPTZ NOT NULL DEFAULT now(),
  processed_at           TIMESTAMPTZ
);
CREATE INDEX idx_payout_requests_user ON payout_requests(user_id, created_at DESC);
CREATE INDEX idx_payout_requests_status ON payout_requests(status, created_at);
CREATE UNIQUE INDEX idx_payout_one_open_per_user
  ON payout_requests(user_id) WHERE status IN ('pending','risk_review','processing');

-- -----------------------------------------------------------------------------
-- 5. Suppliers, Products (Physical + Digital), Services, Orders & Shipments
-- -----------------------------------------------------------------------------
CREATE TABLE suppliers (
  id                    UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  code                  VARCHAR(48) NOT NULL UNIQUE,
  name                  VARCHAR(120) NOT NULL,
  supplier_type         VARCHAR(20) NOT NULL CHECK (supplier_type IN ('admin_internal','external_api')),
  domain_scope          VARCHAR(20) NOT NULL CHECK (domain_scope IN ('physical','digital','service','mixed')),
  supported_countries   CHAR(2)[] NOT NULL,
  contact_email         VARCHAR(120),
  contact_phone         VARCHAR(32),
  settlement_currency   CHAR(3) NOT NULL DEFAULT 'USD' REFERENCES currencies(code),
  approval_status       VARCHAR(20) NOT NULL DEFAULT 'pending'
                        CHECK (approval_status IN ('pending','approved','suspended')),
  delivery_success_rate NUMERIC(5, 2) NOT NULL DEFAULT 100.00,
  created_at            TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at            TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE supplier_integrations (
  id                       UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  supplier_id              UUID NOT NULL REFERENCES suppliers(id) ON DELETE CASCADE,
  adapter_key              VARCHAR(64) NOT NULL,
  base_url                 TEXT NOT NULL,
  auth_type                VARCHAR(24) NOT NULL CHECK (auth_type IN ('api_key','bearer','hmac','oauth2')),
  credentials_encrypted    TEXT NOT NULL,
  webhook_secret_encrypted TEXT,
  field_mapping            JSONB NOT NULL DEFAULT '{}'::jsonb,
  sync_interval_minutes    INT NOT NULL DEFAULT 60 CHECK (sync_interval_minutes >= 5),
  last_health_status       VARCHAR(20) NOT NULL DEFAULT 'untested',
  last_synced_at           TIMESTAMPTZ,
  is_enabled               BOOLEAN NOT NULL DEFAULT false,
  UNIQUE(supplier_id, adapter_key)
);

CREATE TABLE product_categories (
  id           UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  parent_id    UUID REFERENCES product_categories(id),
  catalog_type VARCHAR(16) NOT NULL CHECK (catalog_type IN ('physical','digital','service')),
  slug         VARCHAR(80) NOT NULL UNIQUE,
  name_ar      VARCHAR(100) NOT NULL,
  name_en      VARCHAR(100) NOT NULL,
  name_fr      VARCHAR(100) NOT NULL,
  icon         VARCHAR(40),
  sort_order   INT NOT NULL DEFAULT 0,
  is_active    BOOLEAN NOT NULL DEFAULT true
);

CREATE TABLE products (
  id                         UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  sku                        VARCHAR(64) NOT NULL UNIQUE,
  slug                       VARCHAR(120) NOT NULL UNIQUE,
  supplier_id                UUID NOT NULL REFERENCES suppliers(id),
  external_product_id        VARCHAR(128),
  category_id                UUID NOT NULL REFERENCES product_categories(id),
  product_type               VARCHAR(16) NOT NULL CHECK (product_type IN ('physical','digital')),
  title_ar                   VARCHAR(180) NOT NULL,
  title_en                   VARCHAR(180) NOT NULL,
  title_fr                   VARCHAR(180) NOT NULL,
  description_ar             TEXT NOT NULL,
  description_en             TEXT NOT NULL,
  description_fr             TEXT NOT NULL,
  images                     JSONB NOT NULL DEFAULT '[]'::jsonb,
  specs                      JSONB NOT NULL DEFAULT '{}'::jsonb,
  currency_code              CHAR(3) NOT NULL DEFAULT 'USD' REFERENCES currencies(code),
  supplier_cost_minor        BIGINT NOT NULL CHECK (supplier_cost_minor >= 0),
  selling_price_minor        BIGINT NOT NULL CHECK (selling_price_minor > supplier_cost_minor),
  affiliate_commission_type  VARCHAR(12) NOT NULL CHECK (affiliate_commission_type IN ('fixed','percent')),
  affiliate_commission_value BIGINT NOT NULL CHECK (affiliate_commission_value >= 0),
  max_referral_margin_minor  BIGINT NOT NULL CHECK (max_referral_margin_minor >= 0),
  stock_quantity             INT,
  available_countries        CHAR(2)[] NOT NULL,
  cod_allowed                BOOLEAN NOT NULL DEFAULT true,
  refund_window_days         SMALLINT NOT NULL DEFAULT 7 CHECK (refund_window_days >= 0),
  status                     VARCHAR(20) NOT NULL DEFAULT 'active'
                             CHECK (status IN ('draft','active','paused','archived')),
  created_at                 TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at                 TIMESTAMPTZ NOT NULL DEFAULT now(),
  CHECK (product_type <> 'digital' OR cod_allowed = false)
);
CREATE INDEX idx_products_countries ON products USING GIN(available_countries);
CREATE INDEX idx_products_type_status ON products(product_type, status);
CREATE INDEX idx_products_supplier ON products(supplier_id);
CREATE INDEX idx_products_category ON products(category_id);

CREATE TABLE digital_products (
  product_id       UUID PRIMARY KEY REFERENCES products(id) ON DELETE CASCADE,
  digital_category VARCHAR(32) NOT NULL,
  delivery_mode    VARCHAR(24) NOT NULL CHECK (delivery_mode IN ('s3_file','license_pool','external_provider_api')),
  s3_object_key    TEXT,
  file_sha256      CHAR(64),
  file_size_bytes  BIGINT,
  max_downloads    SMALLINT NOT NULL DEFAULT 5 CHECK (max_downloads >= 1),
  url_ttl_seconds  INT NOT NULL DEFAULT 900 CHECK (url_ttl_seconds BETWEEN 60 AND 86400),
  external_sku     VARCHAR(128),
  updated_at       TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE services (
  id                         UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  slug                       VARCHAR(120) NOT NULL UNIQUE,
  supplier_id                UUID NOT NULL REFERENCES suppliers(id),
  category_id                UUID NOT NULL REFERENCES product_categories(id),
  external_service_id        VARCHAR(128),
  title_ar                   VARCHAR(180) NOT NULL,
  title_en                   VARCHAR(180) NOT NULL,
  title_fr                   VARCHAR(180) NOT NULL,
  description_ar             TEXT NOT NULL,
  description_en             TEXT NOT NULL,
  description_fr             TEXT NOT NULL,
  currency_code              CHAR(3) NOT NULL DEFAULT 'USD' REFERENCES currencies(code),
  provider_cost_minor        BIGINT NOT NULL CHECK (provider_cost_minor >= 0),
  selling_price_minor        BIGINT NOT NULL CHECK (selling_price_minor > provider_cost_minor),
  profit_margin_minor        BIGINT GENERATED ALWAYS AS (selling_price_minor - provider_cost_minor) STORED,
  affiliate_commission_minor BIGINT NOT NULL CHECK (affiliate_commission_minor >= 0),
  delivery_time_hours        INT NOT NULL DEFAULT 48 CHECK (delivery_time_hours > 0),
  brief_schema               JSONB NOT NULL DEFAULT '[]'::jsonb,
  compliance_approved        BOOLEAN NOT NULL DEFAULT false,
  is_active                  BOOLEAN NOT NULL DEFAULT false,
  created_at                 TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at                 TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX idx_services_active ON services(is_active, compliance_approved);

CREATE TABLE affiliate_links (
  id              UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id         UUID NOT NULL REFERENCES users(id),
  code            VARCHAR(32) NOT NULL UNIQUE,
  target_type     VARCHAR(16) NOT NULL CHECK (target_type IN ('product','service','storefront')),
  product_id      UUID REFERENCES products(id),
  service_id      UUID REFERENCES services(id),
  custom_headline VARCHAR(160),
  utm_source      VARCHAR(64),
  utm_campaign    VARCHAR(64),
  clicks_count    BIGINT NOT NULL DEFAULT 0,
  orders_count    BIGINT NOT NULL DEFAULT 0,
  is_active       BOOLEAN NOT NULL DEFAULT true,
  created_at      TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX idx_affiliate_links_user ON affiliate_links(user_id, created_at DESC);
CREATE INDEX idx_affiliate_links_product ON affiliate_links(product_id);

CREATE TABLE orders (
  id                  UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  order_number        VARCHAR(32) NOT NULL UNIQUE,
  idempotency_key     VARCHAR(128) NOT NULL UNIQUE,
  order_type          VARCHAR(16) NOT NULL CHECK (order_type IN ('physical','digital','service')),
  buyer_user_id       UUID REFERENCES users(id),
  affiliate_user_id   UUID REFERENCES users(id),
  affiliate_link_id   UUID REFERENCES affiliate_links(id),
  country_code        CHAR(2) NOT NULL REFERENCES countries(code),
  currency_code       CHAR(3) NOT NULL REFERENCES currencies(code),
  fx_rate_snapshot    NUMERIC(18, 8) NOT NULL,
  subtotal_minor      BIGINT NOT NULL CHECK (subtotal_minor >= 0),
  shipping_minor      BIGINT NOT NULL DEFAULT 0 CHECK (shipping_minor >= 0),
  total_minor         BIGINT NOT NULL CHECK (total_minor >= 0),
  eligible_margin_minor BIGINT NOT NULL DEFAULT 0 CHECK (eligible_margin_minor >= 0),
  payment_method      VARCHAR(24) NOT NULL CHECK (payment_method IN ('cod','online_gateway')),
  payment_provider_id UUID REFERENCES payment_providers(id),
  payment_status      VARCHAR(20) NOT NULL DEFAULT 'unpaid'
                      CHECK (payment_status IN ('unpaid','paid','refunded','failed')),
  payment_reference   VARCHAR(128),
  order_status        VARCHAR(24) NOT NULL DEFAULT 'pending'
                      CHECK (order_status IN ('pending','confirmed','processing','shipped','delivered','completed','cancelled','returned','refunded')),
  customer_name       VARCHAR(120) NOT NULL,
  customer_phone      VARCHAR(32) NOT NULL,
  customer_email      CITEXT,
  customer_city       VARCHAR(100),
  customer_address    TEXT,
  risk_score          SMALLINT NOT NULL DEFAULT 0,
  hold_until          TIMESTAMPTZ,
  delivered_at        TIMESTAMPTZ,
  created_at          TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at          TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX idx_orders_affiliate ON orders(affiliate_user_id, created_at DESC);
CREATE INDEX idx_orders_status ON orders(order_status, created_at DESC);
CREATE INDEX idx_orders_phone ON orders(customer_phone);
CREATE INDEX idx_orders_hold ON orders(hold_until) WHERE hold_until IS NOT NULL;

CREATE TABLE order_items (
  id                    UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  order_id              UUID NOT NULL REFERENCES orders(id) ON DELETE CASCADE,
  item_type             VARCHAR(16) NOT NULL CHECK (item_type IN ('physical','digital','service')),
  product_id            UUID REFERENCES products(id),
  service_id            UUID REFERENCES services(id),
  supplier_id           UUID NOT NULL REFERENCES suppliers(id),
  title_snapshot        VARCHAR(180) NOT NULL,
  quantity              INT NOT NULL CHECK (quantity > 0),
  unit_price_minor      BIGINT NOT NULL CHECK (unit_price_minor >= 0),
  unit_cost_minor       BIGINT NOT NULL CHECK (unit_cost_minor >= 0),
  unit_commission_minor BIGINT NOT NULL CHECK (unit_commission_minor >= 0),
  service_brief         JSONB,
  external_order_id     VARCHAR(128),
  fulfillment_status    VARCHAR(24) NOT NULL DEFAULT 'pending',
  CHECK ((product_id IS NOT NULL AND service_id IS NULL) OR (product_id IS NULL AND service_id IS NOT NULL))
);
CREATE INDEX idx_order_items_order ON order_items(order_id);

CREATE TABLE digital_entitlements (
  id                    UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  order_item_id         UUID NOT NULL UNIQUE REFERENCES order_items(id) ON DELETE CASCADE,
  customer_email        CITEXT NOT NULL,
  access_token_hash     CHAR(64) NOT NULL UNIQUE,
  license_key_encrypted TEXT,
  download_count        SMALLINT NOT NULL DEFAULT 0,
  max_downloads         SMALLINT NOT NULL DEFAULT 5,
  revoked_at            TIMESTAMPTZ,
  expires_at            TIMESTAMPTZ,
  created_at            TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE shipments (
  id                  UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  order_id            UUID NOT NULL REFERENCES orders(id) ON DELETE CASCADE,
  carrier_name        VARCHAR(80) NOT NULL,
  tracking_number     VARCHAR(120) NOT NULL,
  tracking_url        TEXT,
  shipment_status     VARCHAR(24) NOT NULL
                      CHECK (shipment_status IN ('label_created','picked_up','in_transit','out_for_delivery','delivered','failed_attempt','returned')),
  status_history      JSONB NOT NULL DEFAULT '[]'::jsonb,
  cod_collected_minor BIGINT NOT NULL DEFAULT 0,
  shipped_at          TIMESTAMPTZ,
  delivered_at        TIMESTAMPTZ,
  updated_at          TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE(carrier_name, tracking_number)
);
CREATE INDEX idx_shipments_order ON shipments(order_id);

-- -----------------------------------------------------------------------------
-- 6. Referrals (3-Level Closure Table) & Commissions
-- -----------------------------------------------------------------------------
CREATE TABLE referrals (
  id                 UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  ancestor_user_id   UUID NOT NULL REFERENCES users(id),
  descendant_user_id UUID NOT NULL REFERENCES users(id),
  level              SMALLINT NOT NULL CHECK (level BETWEEN 1 AND 3),
  created_at         TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE(ancestor_user_id, descendant_user_id),
  UNIQUE(descendant_user_id, level),
  CHECK (ancestor_user_id <> descendant_user_id)
);
CREATE INDEX idx_referrals_ancestor_level ON referrals(ancestor_user_id, level);

CREATE TABLE affiliate_commissions (
  id            UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  order_id      UUID NOT NULL REFERENCES orders(id),
  user_id       UUID NOT NULL REFERENCES users(id),
  currency_code CHAR(3) NOT NULL DEFAULT 'USD' REFERENCES currencies(code),
  amount_minor  BIGINT NOT NULL CHECK (amount_minor > 0),
  status        VARCHAR(20) NOT NULL CHECK (status IN ('pending','available','reversed')),
  hold_until    TIMESTAMPTZ,
  pending_tx_id UUID NOT NULL REFERENCES transactions(id),
  cleared_tx_id UUID REFERENCES transactions(id),
  reversal_tx_id UUID REFERENCES transactions(id),
  created_at    TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at    TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE(order_id, user_id)
);
CREATE INDEX idx_affiliate_comm_status_hold ON affiliate_commissions(status, hold_until);

CREATE TABLE referral_commissions (
  id                    UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  beneficiary_user_id   UUID NOT NULL REFERENCES users(id),
  source_user_id        UUID NOT NULL REFERENCES users(id),
  level                 SMALLINT NOT NULL CHECK (level BETWEEN 1 AND 3),
  source_event_type     VARCHAR(24) NOT NULL CHECK (source_event_type IN ('order_sale','cpa_conversion')),
  source_event_id       UUID NOT NULL,
  eligible_margin_minor BIGINT NOT NULL CHECK (eligible_margin_minor > 0),
  commission_rate_pct   NUMERIC(5, 2) NOT NULL CHECK (commission_rate_pct > 0 AND commission_rate_pct <= 50),
  amount_minor          BIGINT NOT NULL CHECK (amount_minor > 0),
  currency_code         CHAR(3) NOT NULL DEFAULT 'USD' REFERENCES currencies(code),
  status                VARCHAR(20) NOT NULL CHECK (status IN ('pending','available','reversed')),
  pending_tx_id         UUID NOT NULL REFERENCES transactions(id),
  cleared_tx_id         UUID REFERENCES transactions(id),
  reversal_tx_id        UUID REFERENCES transactions(id),
  created_at            TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE(source_event_type, source_event_id, beneficiary_user_id, level)
);
CREATE INDEX idx_referral_comm_beneficiary ON referral_commissions(beneficiary_user_id, level, created_at DESC);

-- -----------------------------------------------------------------------------
-- 7. CPA Networks, Offers, Conversions, Integrations, Webhooks & Idempotency
-- -----------------------------------------------------------------------------
CREATE TABLE cpa_networks (
  id                        UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  slug                      VARCHAR(48) NOT NULL UNIQUE,
  name                      VARCHAR(80) NOT NULL,
  integration_type          VARCHAR(24) NOT NULL CHECK (integration_type IN ('api','sdk','offerwall_url','postback_only')),
  adapter_key               VARCHAR(64) NOT NULL,
  api_url                   TEXT,
  api_key_encrypted         TEXT NOT NULL,
  postback_secret_encrypted TEXT NOT NULL,
  allowed_postback_ips      INET[] NOT NULL DEFAULT '{}',
  disabled_countries        CHAR(2)[] NOT NULL DEFAULT '{}',
  default_user_share_pct    NUMERIC(5, 2) NOT NULL DEFAULT 50.00 CHECK (default_user_share_pct BETWEEN 1 AND 95),
  incentive_policy_verified BOOLEAN NOT NULL DEFAULT false,
  is_active                 BOOLEAN NOT NULL DEFAULT false,
  updated_at                TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE cpa_offers (
  id                    UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  network_id            UUID NOT NULL REFERENCES cpa_networks(id) ON DELETE CASCADE,
  external_offer_id     VARCHAR(128) NOT NULL,
  title_ar              VARCHAR(200) NOT NULL,
  title_en              VARCHAR(200) NOT NULL,
  title_fr              VARCHAR(200) NOT NULL,
  instructions_ar       TEXT NOT NULL,
  instructions_en       TEXT NOT NULL,
  instructions_fr       TEXT NOT NULL,
  category              VARCHAR(32) NOT NULL,
  platform              VARCHAR(32) NOT NULL,
  gross_payout_minor    BIGINT NOT NULL CHECK (gross_payout_minor > 0),
  user_reward_minor     BIGINT NOT NULL CHECK (user_reward_minor > 0 AND user_reward_minor < gross_payout_minor),
  platform_margin_minor BIGINT GENERATED ALWAYS AS (gross_payout_minor - user_reward_minor) STORED,
  currency_code         CHAR(3) NOT NULL DEFAULT 'USD' REFERENCES currencies(code),
  allowed_countries     CHAR(2)[] NOT NULL,
  disabled_countries    CHAR(2)[] NOT NULL DEFAULT '{}',
  tracking_url_template TEXT NOT NULL,
  hold_days             SMALLINT NOT NULL DEFAULT 7 CHECK (hold_days >= 0),
  is_active             BOOLEAN NOT NULL DEFAULT true,
  updated_at            TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE(network_id, external_offer_id)
);
CREATE INDEX idx_cpa_offers_countries ON cpa_offers USING GIN(allowed_countries);

CREATE TABLE cpa_conversions (
  id                     UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  network_id             UUID NOT NULL REFERENCES cpa_networks(id),
  offer_id               UUID NOT NULL REFERENCES cpa_offers(id),
  user_id                UUID NOT NULL REFERENCES users(id),
  external_conversion_id VARCHAR(128) NOT NULL,
  click_id               VARCHAR(128),
  country_code           CHAR(2) NOT NULL REFERENCES countries(code),
  gross_payout_minor     BIGINT NOT NULL,
  user_reward_minor      BIGINT NOT NULL,
  platform_margin_minor  BIGINT NOT NULL,
  status                 VARCHAR(20) NOT NULL CHECK (status IN ('pending','approved','rejected','chargeback')),
  hold_until             TIMESTAMPTZ,
  pending_tx_id          UUID REFERENCES transactions(id),
  approved_tx_id         UUID REFERENCES transactions(id),
  chargeback_tx_id       UUID REFERENCES transactions(id),
  raw_payload            JSONB NOT NULL,
  created_at             TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at             TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE(network_id, external_conversion_id)
);
CREATE INDEX idx_cpa_conversions_user ON cpa_conversions(user_id, created_at DESC);
CREATE INDEX idx_cpa_conversions_status_hold ON cpa_conversions(status, hold_until);

CREATE TABLE api_integrations (
  id                UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  category          VARCHAR(32) NOT NULL,
  name              VARCHAR(80) NOT NULL,
  adapter_key       VARCHAR(80) NOT NULL,
  endpoint_url      TEXT,
  config_public     JSONB NOT NULL DEFAULT '{}'::jsonb,
  secrets_encrypted TEXT,
  health_status     VARCHAR(20) NOT NULL DEFAULT 'untested',
  last_tested_at    TIMESTAMPTZ,
  is_enabled        BOOLEAN NOT NULL DEFAULT false,
  updated_at        TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE webhooks (
  id                UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  source_type       VARCHAR(24) NOT NULL,
  provider_code     VARCHAR(64) NOT NULL,
  external_event_id VARCHAR(128) NOT NULL,
  signature_valid   BOOLEAN NOT NULL,
  headers           JSONB NOT NULL DEFAULT '{}'::jsonb,
  payload           JSONB NOT NULL,
  processing_status VARCHAR(20) NOT NULL DEFAULT 'received'
                    CHECK (processing_status IN ('received','processed','ignored','failed')),
  attempts          SMALLINT NOT NULL DEFAULT 0,
  last_error        TEXT,
  received_at       TIMESTAMPTZ NOT NULL DEFAULT now(),
  processed_at      TIMESTAMPTZ,
  UNIQUE(provider_code, external_event_id)
);

CREATE TABLE idempotency_keys (
  key             VARCHAR(128) PRIMARY KEY,
  scope           VARCHAR(80) NOT NULL,
  actor_id        UUID,
  request_hash    CHAR(64) NOT NULL,
  response_status SMALLINT,
  response_body   JSONB,
  expires_at      TIMESTAMPTZ NOT NULL,
  created_at      TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX idx_idempotency_expires ON idempotency_keys(expires_at);

-- -----------------------------------------------------------------------------
-- 8. Notifications, Fraud Flags & System Settings
-- -----------------------------------------------------------------------------
CREATE TABLE notifications (
  id         UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id    UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  channel    VARCHAR(16) NOT NULL CHECK (channel IN ('in_app','push','email')),
  category   VARCHAR(32) NOT NULL,
  title      VARCHAR(160) NOT NULL,
  body       TEXT NOT NULL,
  action_url TEXT,
  read_at    TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX idx_notifications_user ON notifications(user_id, read_at, created_at DESC);

CREATE TABLE fraud_flags (
  id                   UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id              UUID REFERENCES users(id),
  entity_type          VARCHAR(24) NOT NULL,
  entity_id            UUID NOT NULL,
  rule_code            VARCHAR(64) NOT NULL,
  severity             VARCHAR(16) NOT NULL CHECK (severity IN ('low','medium','high','critical')),
  score_delta          SMALLINT NOT NULL,
  signals              JSONB NOT NULL DEFAULT '{}'::jsonb,
  resolution_status    VARCHAR(20) NOT NULL DEFAULT 'open'
                       CHECK (resolution_status IN ('open','investigating','confirmed_fraud','false_positive')),
  resolved_by_admin_id UUID REFERENCES admin_users(id),
  created_at           TIMESTAMPTZ NOT NULL DEFAULT now(),
  resolved_at          TIMESTAMPTZ
);
CREATE INDEX idx_fraud_flags_open ON fraud_flags(resolution_status, severity, created_at DESC);
CREATE INDEX idx_fraud_flags_user ON fraud_flags(user_id);

CREATE TABLE system_settings (
  key        VARCHAR(80) PRIMARY KEY,
  value      JSONB NOT NULL,
  updated_by UUID REFERENCES admin_users(id),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- -----------------------------------------------------------------------------
-- 9. Financial Integrity & Immutability Triggers (Enforced at DB Level!)
-- -----------------------------------------------------------------------------

-- Prevent any UPDATE or DELETE on append-only tables (ledger_entries, audit_logs)
CREATE OR REPLACE FUNCTION prevent_mutation() RETURNS trigger AS $$
BEGIN
  RAISE EXCEPTION 'Table % is append-only; % is prohibited', TG_TABLE_NAME, TG_OP;
END;
$$ LANGUAGE plpgsql;

CREATE TRIGGER trg_ledger_entries_append_only
  BEFORE UPDATE OR DELETE ON ledger_entries
  FOR EACH ROW EXECUTE FUNCTION prevent_mutation();

CREATE TRIGGER trg_audit_logs_append_only
  BEFORE UPDATE OR DELETE ON audit_logs
  FOR EACH ROW EXECUTE FUNCTION prevent_mutation();

-- Enforce SUM(debit) == SUM(credit) for every transaction at COMMIT time
CREATE OR REPLACE FUNCTION verify_ledger_tx_balanced() RETURNS trigger AS $$
DECLARE
  v_debits  BIGINT;
  v_credits BIGINT;
  v_count   BIGINT;
BEGIN
  SELECT
    COALESCE(SUM(CASE WHEN direction = 'debit'  THEN amount_minor ELSE 0 END), 0),
    COALESCE(SUM(CASE WHEN direction = 'credit' THEN amount_minor ELSE 0 END), 0),
    COUNT(*)
  INTO v_debits, v_credits, v_count
  FROM ledger_entries
  WHERE transaction_id = NEW.transaction_id;

  IF v_count < 2 OR v_debits <> v_credits THEN
    RAISE EXCEPTION 'Unbalanced double-entry transaction %: entries=%, debits=%, credits=%',
      NEW.transaction_id, v_count, v_debits, v_credits;
  END IF;
  RETURN NULL;
END;
$$ LANGUAGE plpgsql;

CREATE CONSTRAINT TRIGGER trg_ledger_entries_balanced
  AFTER INSERT ON ledger_entries
  DEFERRABLE INITIALLY DEFERRED
  FOR EACH ROW EXECUTE FUNCTION verify_ledger_tx_balanced();
