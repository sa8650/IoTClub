CREATE VIRTUAL TABLE product_search USING fts5 (
  title,
  model,
  brand,
  sku,
  category,
  store,
  specs,
  body,
  tokenize = 'unicode61 remove_diacritics 2',
  prefix = '2 3 4'
);

CREATE TABLE search_terms (
  term TEXT PRIMARY KEY,
  display TEXT NOT NULL,
  kind TEXT NOT NULL CHECK (kind IN ('word', 'model', 'brand', 'category', 'phrase')),
  weight INTEGER NOT NULL DEFAULT 1,
  updated_at INTEGER NOT NULL
);
CREATE INDEX idx_search_terms_kind ON search_terms (kind, weight DESC);

CREATE TABLE search_synonyms (
  term TEXT NOT NULL,
  expansion TEXT NOT NULL,
  created_at INTEGER NOT NULL,
  PRIMARY KEY (term, expansion)
);

CREATE TABLE search_queries (
  query TEXT PRIMARY KEY,
  hits INTEGER NOT NULL DEFAULT 1,
  result_count INTEGER NOT NULL DEFAULT 0,
  last_searched_at INTEGER NOT NULL
);
CREATE INDEX idx_search_queries_hits ON search_queries (hits DESC);

CREATE TABLE product_daily_stats (
  product_id TEXT NOT NULL REFERENCES products (id) ON DELETE CASCADE,
  day INTEGER NOT NULL,
  views INTEGER NOT NULL DEFAULT 0,
  cart_adds INTEGER NOT NULL DEFAULT 0,
  orders INTEGER NOT NULL DEFAULT 0,
  units INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY (product_id, day)
);
CREATE INDEX idx_daily_stats_day ON product_daily_stats (day);

CREATE TABLE product_rankings (
  product_id TEXT PRIMARY KEY REFERENCES products (id) ON DELETE CASCADE,
  version TEXT NOT NULL,
  score REAL NOT NULL DEFAULT 0,
  trending_score REAL NOT NULL DEFAULT 0,
  rating_score REAL NOT NULL DEFAULT 0,
  completed_units INTEGER NOT NULL DEFAULT 0,
  completed_buyers INTEGER NOT NULL DEFAULT 0,
  breakdown TEXT NOT NULL DEFAULT '{}' CHECK (json_valid(breakdown)),
  override_points REAL,
  override_reason TEXT NOT NULL DEFAULT '',
  baseline_at INTEGER NOT NULL DEFAULT 0,
  computed_at INTEGER NOT NULL
);
CREATE INDEX idx_product_rankings_score ON product_rankings (score DESC);
CREATE INDEX idx_product_rankings_trending ON product_rankings (trending_score DESC);
CREATE INDEX idx_product_rankings_units ON product_rankings (completed_units DESC);
CREATE INDEX idx_product_rankings_rating ON product_rankings (rating_score DESC);
CREATE INDEX idx_product_rankings_computed ON product_rankings (computed_at);

CREATE TABLE product_ranking_history (
  id TEXT PRIMARY KEY,
  product_id TEXT NOT NULL REFERENCES products (id) ON DELETE CASCADE,
  version TEXT NOT NULL,
  score REAL NOT NULL,
  reason TEXT NOT NULL,
  breakdown TEXT NOT NULL DEFAULT '{}',
  actor_id TEXT REFERENCES users (id) ON DELETE SET NULL,
  created_at INTEGER NOT NULL
);
CREATE INDEX idx_product_ranking_history ON product_ranking_history (product_id, created_at DESC);

CREATE TABLE seller_rankings (
  store_id TEXT PRIMARY KEY REFERENCES seller_stores (id) ON DELETE CASCADE,
  version TEXT NOT NULL,
  score REAL NOT NULL DEFAULT 0,
  confidence REAL NOT NULL DEFAULT 0,
  tier TEXT NOT NULL DEFAULT 'new',
  completed_orders INTEGER NOT NULL DEFAULT 0,
  breakdown TEXT NOT NULL DEFAULT '{}' CHECK (json_valid(breakdown)),
  override_points REAL,
  override_reason TEXT NOT NULL DEFAULT '',
  baseline_at INTEGER NOT NULL DEFAULT 0,
  computed_at INTEGER NOT NULL
);
CREATE INDEX idx_seller_rankings_score ON seller_rankings (score DESC);

CREATE TABLE seller_ranking_history (
  id TEXT PRIMARY KEY,
  store_id TEXT NOT NULL REFERENCES seller_stores (id) ON DELETE CASCADE,
  version TEXT NOT NULL,
  score REAL NOT NULL,
  reason TEXT NOT NULL,
  breakdown TEXT NOT NULL DEFAULT '{}',
  actor_id TEXT REFERENCES users (id) ON DELETE SET NULL,
  created_at INTEGER NOT NULL
);
CREATE INDEX idx_seller_ranking_history ON seller_ranking_history (store_id, created_at DESC);

CREATE TABLE seller_violations (
  id TEXT PRIMARY KEY,
  store_id TEXT NOT NULL REFERENCES seller_stores (id) ON DELETE CASCADE,
  kind TEXT NOT NULL,
  points INTEGER NOT NULL CHECK (points BETWEEN 1 AND 20),
  note TEXT NOT NULL DEFAULT '',
  created_by TEXT REFERENCES users (id) ON DELETE SET NULL,
  created_at INTEGER NOT NULL,
  revoked_at INTEGER
);
CREATE INDEX idx_violations_store ON seller_violations (store_id, revoked_at);

CREATE TABLE homepage_banners (
  id TEXT PRIMARY KEY,
  title TEXT NOT NULL,
  subtitle TEXT NOT NULL DEFAULT '',
  cta_label TEXT NOT NULL DEFAULT '',
  link TEXT NOT NULL DEFAULT '/products',
  image_asset_id TEXT REFERENCES media_assets (id) ON DELETE SET NULL,
  position INTEGER NOT NULL DEFAULT 0,
  is_active INTEGER NOT NULL DEFAULT 1,
  starts_at INTEGER,
  ends_at INTEGER,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL
);

CREATE TABLE homepage_sections (
  key TEXT PRIMARY KEY,
  title TEXT NOT NULL,
  subtitle TEXT NOT NULL DEFAULT '',
  position INTEGER NOT NULL,
  is_enabled INTEGER NOT NULL DEFAULT 1,
  item_limit INTEGER NOT NULL DEFAULT 10 CHECK (item_limit BETWEEN 2 AND 24),
  updated_at INTEGER NOT NULL
);

CREATE TABLE homepage_section_items (
  section_key TEXT NOT NULL REFERENCES homepage_sections (key) ON DELETE CASCADE,
  item_type TEXT NOT NULL CHECK (item_type IN ('product', 'store')),
  item_id TEXT NOT NULL,
  position INTEGER NOT NULL DEFAULT 0,
  created_at INTEGER NOT NULL,
  PRIMARY KEY (section_key, item_type, item_id)
);

CREATE TABLE platform_settings (
  key TEXT PRIMARY KEY,
  value TEXT NOT NULL CHECK (json_valid(value)),
  updated_by TEXT REFERENCES users (id) ON DELETE SET NULL,
  updated_at INTEGER NOT NULL
);

CREATE TABLE admin_audit_logs (
  id TEXT PRIMARY KEY,
  actor_id TEXT REFERENCES users (id) ON DELETE SET NULL,
  action TEXT NOT NULL,
  target_type TEXT NOT NULL DEFAULT '',
  target_id TEXT NOT NULL DEFAULT '',
  summary TEXT NOT NULL DEFAULT '',
  metadata TEXT NOT NULL DEFAULT '{}' CHECK (json_valid(metadata)),
  ip_hash TEXT NOT NULL DEFAULT '',
  created_at INTEGER NOT NULL
);
CREATE INDEX idx_audit_created ON admin_audit_logs (created_at DESC);
CREATE INDEX idx_audit_target ON admin_audit_logs (target_type, target_id, created_at DESC);
CREATE INDEX idx_audit_action ON admin_audit_logs (action, created_at DESC);

CREATE TABLE job_runs (
  job TEXT PRIMARY KEY,
  last_run_at INTEGER NOT NULL DEFAULT 0,
  lease_until INTEGER NOT NULL DEFAULT 0,
  detail TEXT NOT NULL DEFAULT ''
);
