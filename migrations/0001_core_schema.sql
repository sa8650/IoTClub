CREATE TABLE users (
  id TEXT PRIMARY KEY,
  email TEXT NOT NULL COLLATE NOCASE UNIQUE,
  full_name TEXT NOT NULL,
  phone TEXT,
  password_hash TEXT NOT NULL,
  email_verified_at INTEGER,
  status TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'suspended', 'closed')),
  status_reason TEXT,
  preferred_district TEXT,
  last_login_at INTEGER,
  password_changed_at INTEGER,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL
);
CREATE INDEX idx_users_created ON users (created_at DESC);
CREATE INDEX idx_users_status ON users (status, created_at DESC);

CREATE TABLE admin_roles (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL UNIQUE,
  description TEXT NOT NULL DEFAULT '',
  permissions TEXT NOT NULL DEFAULT '[]' CHECK (json_valid(permissions)),
  is_system INTEGER NOT NULL DEFAULT 0,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL
);

CREATE TABLE admin_members (
  user_id TEXT PRIMARY KEY REFERENCES users (id) ON DELETE CASCADE,
  role_id TEXT NOT NULL REFERENCES admin_roles (id) ON DELETE RESTRICT,
  granted_by TEXT REFERENCES users (id) ON DELETE SET NULL,
  created_at INTEGER NOT NULL
);
CREATE INDEX idx_admin_members_role ON admin_members (role_id);

CREATE TABLE user_sessions (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES users (id) ON DELETE CASCADE,
  token_hash TEXT NOT NULL UNIQUE,
  user_agent TEXT NOT NULL DEFAULT '',
  ip_hash TEXT NOT NULL DEFAULT '',
  created_at INTEGER NOT NULL,
  last_seen_at INTEGER NOT NULL,
  expires_at INTEGER NOT NULL,
  revoked_at INTEGER
);
CREATE INDEX idx_sessions_user ON user_sessions (user_id, revoked_at, expires_at);
CREATE INDEX idx_sessions_expiry ON user_sessions (expires_at);

CREATE TABLE email_otps (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES users (id) ON DELETE CASCADE,
  purpose TEXT NOT NULL CHECK (purpose IN ('verify_email', 'reset_password')),
  code_hash TEXT NOT NULL,
  attempts INTEGER NOT NULL DEFAULT 0,
  max_attempts INTEGER NOT NULL DEFAULT 5,
  expires_at INTEGER NOT NULL,
  consumed_at INTEGER,
  created_at INTEGER NOT NULL
);
CREATE INDEX idx_otps_user ON email_otps (user_id, purpose, created_at DESC);
CREATE INDEX idx_otps_expiry ON email_otps (expires_at);

CREATE TABLE rate_limits (
  bucket TEXT PRIMARY KEY,
  hits INTEGER NOT NULL,
  window_ends_at INTEGER NOT NULL
);
CREATE INDEX idx_rate_limits_window ON rate_limits (window_ends_at);

CREATE TABLE user_addresses (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES users (id) ON DELETE CASCADE,
  label TEXT NOT NULL DEFAULT 'Home',
  full_name TEXT NOT NULL,
  phone TEXT NOT NULL,
  address_line TEXT NOT NULL,
  district TEXT NOT NULL,
  area TEXT NOT NULL,
  postal_code TEXT NOT NULL DEFAULT '',
  instructions TEXT NOT NULL DEFAULT '',
  is_default INTEGER NOT NULL DEFAULT 0,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL
);
CREATE INDEX idx_addresses_user ON user_addresses (user_id, is_default DESC, created_at DESC);

CREATE TABLE media_assets (
  id TEXT PRIMARY KEY,
  owner_id TEXT NOT NULL REFERENCES users (id) ON DELETE CASCADE,
  purpose TEXT NOT NULL CHECK (purpose IN ('product', 'store', 'review', 'banner', 'brand', 'delivery_proof', 'evidence')),
  bucket TEXT NOT NULL CHECK (bucket IN ('public', 'private')),
  object_key TEXT NOT NULL UNIQUE,
  thumb_key TEXT,
  mime TEXT NOT NULL,
  byte_size INTEGER NOT NULL,
  width INTEGER NOT NULL DEFAULT 0,
  height INTEGER NOT NULL DEFAULT 0,
  created_at INTEGER NOT NULL
);
CREATE INDEX idx_media_owner ON media_assets (owner_id, created_at DESC);

CREATE TABLE categories (
  id TEXT PRIMARY KEY,
  parent_id TEXT REFERENCES categories (id) ON DELETE RESTRICT,
  name TEXT NOT NULL,
  slug TEXT NOT NULL UNIQUE,
  description TEXT NOT NULL DEFAULT '',
  icon TEXT NOT NULL DEFAULT 'cpu',
  position INTEGER NOT NULL DEFAULT 0,
  is_active INTEGER NOT NULL DEFAULT 1,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL
);
CREATE INDEX idx_categories_parent ON categories (parent_id, position);

CREATE TABLE brands (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL COLLATE NOCASE UNIQUE,
  slug TEXT NOT NULL UNIQUE,
  description TEXT NOT NULL DEFAULT '',
  website TEXT NOT NULL DEFAULT '',
  logo_asset_id TEXT REFERENCES media_assets (id) ON DELETE SET NULL,
  is_active INTEGER NOT NULL DEFAULT 1,
  is_featured INTEGER NOT NULL DEFAULT 0,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL
);

CREATE TABLE spec_definitions (
  key TEXT PRIMARY KEY,
  label TEXT NOT NULL,
  unit TEXT NOT NULL DEFAULT '',
  value_type TEXT NOT NULL DEFAULT 'text' CHECK (value_type IN ('text', 'number', 'choice')),
  choices TEXT NOT NULL DEFAULT '[]' CHECK (json_valid(choices)),
  position INTEGER NOT NULL DEFAULT 0
);

CREATE TABLE category_specs (
  category_id TEXT NOT NULL REFERENCES categories (id) ON DELETE CASCADE,
  spec_key TEXT NOT NULL REFERENCES spec_definitions (key) ON DELETE CASCADE,
  position INTEGER NOT NULL DEFAULT 0,
  is_filterable INTEGER NOT NULL DEFAULT 1,
  is_highlight INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY (category_id, spec_key)
);

CREATE TABLE seller_stores (
  id TEXT PRIMARY KEY,
  owner_id TEXT NOT NULL UNIQUE REFERENCES users (id) ON DELETE RESTRICT,
  name TEXT NOT NULL DEFAULT '',
  slug TEXT UNIQUE,
  description TEXT NOT NULL DEFAULT '',
  status TEXT NOT NULL DEFAULT 'draft' CHECK (status IN ('draft', 'submitted', 'under_review', 'info_required', 'approved', 'rejected', 'suspended')),
  status_reason TEXT NOT NULL DEFAULT '',
  business_type TEXT NOT NULL DEFAULT 'individual' CHECK (business_type IN ('individual', 'sole_proprietorship', 'partnership', 'limited_company')),
  primary_category_id TEXT REFERENCES categories (id) ON DELETE SET NULL,
  business_address TEXT NOT NULL DEFAULT '',
  district TEXT NOT NULL DEFAULT '',
  area TEXT NOT NULL DEFAULT '',
  business_phone TEXT NOT NULL DEFAULT '',
  business_email TEXT NOT NULL DEFAULT '',
  support_phone TEXT NOT NULL DEFAULT '',
  support_email TEXT NOT NULL DEFAULT '',
  show_support_contact INTEGER NOT NULL DEFAULT 0,
  logo_asset_id TEXT REFERENCES media_assets (id) ON DELETE SET NULL,
  banner_asset_id TEXT REFERENCES media_assets (id) ON DELETE SET NULL,
  announcement TEXT NOT NULL DEFAULT '',
  is_open INTEGER NOT NULL DEFAULT 1,
  closed_message TEXT NOT NULL DEFAULT '',
  return_policy TEXT NOT NULL DEFAULT '',
  return_window_days INTEGER NOT NULL DEFAULT 7 CHECK (return_window_days BETWEEN 0 AND 90),
  shipping_policy TEXT NOT NULL DEFAULT '',
  handling_days INTEGER NOT NULL DEFAULT 2 CHECK (handling_days BETWEEN 0 AND 30),
  is_featured INTEGER NOT NULL DEFAULT 0,
  is_business_verified INTEGER NOT NULL DEFAULT 0,
  follower_count INTEGER NOT NULL DEFAULT 0,
  rating_count INTEGER NOT NULL DEFAULT 0,
  rating_avg REAL NOT NULL DEFAULT 0,
  approved_at INTEGER,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL
);
CREATE INDEX idx_stores_status ON seller_stores (status, updated_at DESC);
CREATE INDEX idx_stores_district ON seller_stores (district, status);

CREATE TABLE seller_verifications (
  store_id TEXT PRIMARY KEY REFERENCES seller_stores (id) ON DELETE CASCADE,
  legal_name_enc TEXT,
  date_of_birth_enc TEXT,
  contact_phone_enc TEXT,
  contact_email_enc TEXT,
  present_address_enc TEXT,
  permanent_address_enc TEXT,
  nid_number_enc TEXT,
  nid_fingerprint TEXT,
  nid_last4 TEXT,
  extra_info_enc TEXT,
  consent_version TEXT,
  consent_at INTEGER,
  submitted_at INTEGER,
  reviewed_at INTEGER,
  reviewed_by TEXT REFERENCES users (id) ON DELETE SET NULL,
  purge_after INTEGER,
  purged_at INTEGER,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL
);
CREATE INDEX idx_verifications_fingerprint ON seller_verifications (nid_fingerprint);
CREATE INDEX idx_verifications_purge ON seller_verifications (purge_after);

CREATE TABLE verification_documents (
  id TEXT PRIMARY KEY,
  store_id TEXT NOT NULL REFERENCES seller_stores (id) ON DELETE CASCADE,
  kind TEXT NOT NULL CHECK (kind IN ('nid_front', 'nid_back', 'selfie', 'trade_license', 'other')),
  object_key TEXT NOT NULL UNIQUE,
  file_name TEXT NOT NULL,
  mime TEXT NOT NULL,
  byte_size INTEGER NOT NULL,
  created_at INTEGER NOT NULL
);
CREATE INDEX idx_verification_documents_store ON verification_documents (store_id, kind);

CREATE TABLE verification_events (
  id TEXT PRIMARY KEY,
  store_id TEXT NOT NULL REFERENCES seller_stores (id) ON DELETE CASCADE,
  actor_id TEXT REFERENCES users (id) ON DELETE SET NULL,
  event TEXT NOT NULL,
  from_status TEXT,
  to_status TEXT,
  note TEXT NOT NULL DEFAULT '',
  created_at INTEGER NOT NULL
);
CREATE INDEX idx_verification_events_store ON verification_events (store_id, created_at DESC);

CREATE TABLE seller_payment_methods (
  id TEXT PRIMARY KEY,
  store_id TEXT NOT NULL REFERENCES seller_stores (id) ON DELETE CASCADE,
  method TEXT NOT NULL CHECK (method IN ('cod', 'bkash', 'nagad', 'rocket')),
  account_type TEXT NOT NULL DEFAULT 'personal' CHECK (account_type IN ('personal', 'merchant', 'agent', 'none')),
  account_name TEXT NOT NULL DEFAULT '',
  account_number TEXT NOT NULL DEFAULT '',
  instructions TEXT NOT NULL DEFAULT '',
  requires_reference INTEGER NOT NULL DEFAULT 1,
  is_enabled INTEGER NOT NULL DEFAULT 1,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL,
  UNIQUE (store_id, method)
);

CREATE TABLE seller_shipping_zones (
  id TEXT PRIMARY KEY,
  store_id TEXT NOT NULL REFERENCES seller_stores (id) ON DELETE CASCADE,
  name TEXT NOT NULL,
  is_active INTEGER NOT NULL DEFAULT 1,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL
);
CREATE INDEX idx_zones_store ON seller_shipping_zones (store_id);

CREATE TABLE seller_shipping_zone_areas (
  zone_id TEXT NOT NULL REFERENCES seller_shipping_zones (id) ON DELETE CASCADE,
  store_id TEXT NOT NULL REFERENCES seller_stores (id) ON DELETE CASCADE,
  district TEXT NOT NULL DEFAULT '',
  area TEXT NOT NULL DEFAULT '',
  PRIMARY KEY (store_id, district, area)
);
CREATE INDEX idx_zone_areas_zone ON seller_shipping_zone_areas (zone_id);
CREATE INDEX idx_zone_areas_district ON seller_shipping_zone_areas (district, store_id);

CREATE TABLE seller_shipping_rates (
  id TEXT PRIMARY KEY,
  zone_id TEXT NOT NULL REFERENCES seller_shipping_zones (id) ON DELETE CASCADE,
  service TEXT NOT NULL CHECK (service IN ('standard', 'express')),
  fee_minor INTEGER NOT NULL CHECK (fee_minor >= 0),
  free_over_minor INTEGER CHECK (free_over_minor IS NULL OR free_over_minor > 0),
  min_days INTEGER NOT NULL DEFAULT 1 CHECK (min_days >= 0),
  max_days INTEGER NOT NULL DEFAULT 3 CHECK (max_days >= min_days),
  UNIQUE (zone_id, service)
);

CREATE TABLE products (
  seq INTEGER PRIMARY KEY AUTOINCREMENT,
  id TEXT NOT NULL UNIQUE,
  store_id TEXT NOT NULL REFERENCES seller_stores (id) ON DELETE RESTRICT,
  category_id TEXT NOT NULL REFERENCES categories (id) ON DELETE RESTRICT,
  brand_id TEXT REFERENCES brands (id) ON DELETE SET NULL,
  name TEXT NOT NULL,
  slug TEXT NOT NULL UNIQUE,
  model_number TEXT NOT NULL DEFAULT '',
  model_key TEXT NOT NULL DEFAULT '',
  summary TEXT NOT NULL DEFAULT '',
  description TEXT NOT NULL DEFAULT '',
  condition TEXT NOT NULL DEFAULT 'new' CHECK (condition IN ('new', 'used', 'refurbished', 'open_box')),
  condition_note TEXT NOT NULL DEFAULT '',
  warranty TEXT NOT NULL DEFAULT '',
  shipping_note TEXT NOT NULL DEFAULT '',
  datasheet_url TEXT NOT NULL DEFAULT '',
  documentation_url TEXT NOT NULL DEFAULT '',
  is_returnable INTEGER NOT NULL DEFAULT 1,
  shipping_mode TEXT NOT NULL DEFAULT 'all' CHECK (shipping_mode IN ('all', 'only', 'except')),
  status TEXT NOT NULL DEFAULT 'draft' CHECK (status IN ('draft', 'pending_review', 'published', 'rejected', 'archived', 'suspended')),
  status_reason TEXT NOT NULL DEFAULT '',
  is_store_featured INTEGER NOT NULL DEFAULT 0,
  price_minor INTEGER NOT NULL DEFAULT 0,
  list_price_minor INTEGER NOT NULL DEFAULT 0,
  discount_percent INTEGER NOT NULL DEFAULT 0,
  available_stock INTEGER NOT NULL DEFAULT 0,
  variant_count INTEGER NOT NULL DEFAULT 1,
  primary_image_id TEXT REFERENCES media_assets (id) ON DELETE SET NULL,
  rating_count INTEGER NOT NULL DEFAULT 0,
  rating_avg REAL NOT NULL DEFAULT 0,
  published_at INTEGER,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL,
  UNIQUE (id, store_id)
);
CREATE INDEX idx_products_public ON products (status, published_at DESC);
CREATE INDEX idx_products_store ON products (store_id, status, updated_at DESC);
CREATE INDEX idx_products_category ON products (category_id, status, published_at DESC);
CREATE INDEX idx_products_brand ON products (brand_id, status);
CREATE INDEX idx_products_price ON products (status, price_minor);
CREATE INDEX idx_products_model ON products (model_key, status);
CREATE INDEX idx_products_discount ON products (status, discount_percent DESC);

CREATE TABLE product_images (
  product_id TEXT NOT NULL REFERENCES products (id) ON DELETE CASCADE,
  asset_id TEXT NOT NULL REFERENCES media_assets (id) ON DELETE CASCADE,
  alt TEXT NOT NULL DEFAULT '',
  position INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY (product_id, asset_id)
);

CREATE TABLE product_variants (
  id TEXT PRIMARY KEY,
  product_id TEXT NOT NULL,
  store_id TEXT NOT NULL,
  name TEXT NOT NULL DEFAULT 'Standard',
  sku TEXT NOT NULL,
  price_minor INTEGER NOT NULL CHECK (price_minor > 0),
  sale_price_minor INTEGER CHECK (sale_price_minor IS NULL OR (sale_price_minor > 0 AND sale_price_minor < price_minor)),
  image_asset_id TEXT REFERENCES media_assets (id) ON DELETE SET NULL,
  position INTEGER NOT NULL DEFAULT 0,
  is_active INTEGER NOT NULL DEFAULT 1,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL,
  UNIQUE (id, store_id),
  UNIQUE (store_id, sku),
  FOREIGN KEY (product_id, store_id) REFERENCES products (id, store_id) ON DELETE CASCADE
);
CREATE INDEX idx_variants_product ON product_variants (product_id, position);

CREATE TABLE product_inventory (
  variant_id TEXT PRIMARY KEY REFERENCES product_variants (id) ON DELETE CASCADE,
  on_hand INTEGER NOT NULL DEFAULT 0 CHECK (on_hand >= 0),
  reserved INTEGER NOT NULL DEFAULT 0 CHECK (reserved >= 0),
  low_stock_threshold INTEGER NOT NULL DEFAULT 3 CHECK (low_stock_threshold >= 0),
  updated_at INTEGER NOT NULL,
  CHECK (reserved <= on_hand)
);

CREATE TABLE inventory_movements (
  id TEXT PRIMARY KEY,
  variant_id TEXT NOT NULL REFERENCES product_variants (id) ON DELETE CASCADE,
  store_id TEXT NOT NULL REFERENCES seller_stores (id) ON DELETE CASCADE,
  kind TEXT NOT NULL CHECK (kind IN ('initial', 'adjustment', 'order_reserved', 'order_released', 'order_shipped', 'return_restocked')),
  on_hand_delta INTEGER NOT NULL DEFAULT 0,
  reserved_delta INTEGER NOT NULL DEFAULT 0,
  order_id TEXT,
  actor_id TEXT REFERENCES users (id) ON DELETE SET NULL,
  note TEXT NOT NULL DEFAULT '',
  created_at INTEGER NOT NULL
);
CREATE INDEX idx_movements_variant ON inventory_movements (variant_id, created_at DESC);
CREATE INDEX idx_movements_store ON inventory_movements (store_id, created_at DESC);

CREATE TABLE product_specs (
  product_id TEXT NOT NULL REFERENCES products (id) ON DELETE CASCADE,
  spec_key TEXT NOT NULL,
  label TEXT NOT NULL,
  value TEXT NOT NULL,
  value_key TEXT NOT NULL,
  unit TEXT NOT NULL DEFAULT '',
  position INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY (product_id, spec_key)
);
CREATE INDEX idx_specs_lookup ON product_specs (spec_key, value_key, product_id);

CREATE TABLE product_shipping_areas (
  product_id TEXT NOT NULL REFERENCES products (id) ON DELETE CASCADE,
  district TEXT NOT NULL,
  PRIMARY KEY (product_id, district)
);

CREATE TABLE store_collections (
  id TEXT PRIMARY KEY,
  store_id TEXT NOT NULL REFERENCES seller_stores (id) ON DELETE CASCADE,
  name TEXT NOT NULL,
  position INTEGER NOT NULL DEFAULT 0,
  created_at INTEGER NOT NULL
);
CREATE INDEX idx_collections_store ON store_collections (store_id, position);

CREATE TABLE store_collection_items (
  collection_id TEXT NOT NULL REFERENCES store_collections (id) ON DELETE CASCADE,
  product_id TEXT NOT NULL REFERENCES products (id) ON DELETE CASCADE,
  position INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY (collection_id, product_id)
);

CREATE TABLE store_followers (
  store_id TEXT NOT NULL REFERENCES seller_stores (id) ON DELETE CASCADE,
  user_id TEXT NOT NULL REFERENCES users (id) ON DELETE CASCADE,
  created_at INTEGER NOT NULL,
  PRIMARY KEY (store_id, user_id)
);
CREATE INDEX idx_followers_user ON store_followers (user_id, created_at DESC);

CREATE TABLE wishlists (
  user_id TEXT NOT NULL REFERENCES users (id) ON DELETE CASCADE,
  product_id TEXT NOT NULL REFERENCES products (id) ON DELETE CASCADE,
  created_at INTEGER NOT NULL,
  PRIMARY KEY (user_id, product_id)
);
