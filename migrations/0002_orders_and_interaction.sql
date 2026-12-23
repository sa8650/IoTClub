CREATE TABLE coupons (
  id TEXT PRIMARY KEY,
  store_id TEXT NOT NULL REFERENCES seller_stores (id) ON DELETE CASCADE,
  code TEXT NOT NULL COLLATE NOCASE,
  description TEXT NOT NULL DEFAULT '',
  kind TEXT NOT NULL CHECK (kind IN ('percent', 'fixed')),
  percent_off INTEGER CHECK (percent_off IS NULL OR percent_off BETWEEN 1 AND 90),
  amount_off_minor INTEGER CHECK (amount_off_minor IS NULL OR amount_off_minor > 0),
  min_order_minor INTEGER NOT NULL DEFAULT 0 CHECK (min_order_minor >= 0),
  max_discount_minor INTEGER CHECK (max_discount_minor IS NULL OR max_discount_minor > 0),
  starts_at INTEGER,
  ends_at INTEGER,
  usage_limit INTEGER CHECK (usage_limit IS NULL OR usage_limit > 0),
  per_customer_limit INTEGER CHECK (per_customer_limit IS NULL OR per_customer_limit > 0),
  used_count INTEGER NOT NULL DEFAULT 0 CHECK (used_count >= 0),
  is_active INTEGER NOT NULL DEFAULT 1,
  disabled_by_admin INTEGER NOT NULL DEFAULT 0,
  disabled_reason TEXT NOT NULL DEFAULT '',
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL,
  UNIQUE (id, store_id),
  UNIQUE (store_id, code),
  CHECK (usage_limit IS NULL OR used_count <= usage_limit),
  CHECK ((kind = 'percent' AND percent_off IS NOT NULL) OR (kind = 'fixed' AND amount_off_minor IS NOT NULL))
);

CREATE TABLE coupon_products (
  coupon_id TEXT NOT NULL REFERENCES coupons (id) ON DELETE CASCADE,
  product_id TEXT NOT NULL REFERENCES products (id) ON DELETE CASCADE,
  mode TEXT NOT NULL CHECK (mode IN ('include', 'exclude')),
  PRIMARY KEY (coupon_id, product_id)
);

CREATE TABLE carts (
  id TEXT PRIMARY KEY,
  user_id TEXT UNIQUE REFERENCES users (id) ON DELETE CASCADE,
  guest_token_hash TEXT UNIQUE,
  store_id TEXT REFERENCES seller_stores (id) ON DELETE SET NULL,
  coupon_id TEXT,
  version INTEGER NOT NULL DEFAULT 1,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL,
  UNIQUE (id, store_id),
  FOREIGN KEY (coupon_id, store_id) REFERENCES coupons (id, store_id)
);
CREATE INDEX idx_carts_updated ON carts (updated_at);

CREATE TABLE cart_items (
  cart_id TEXT NOT NULL,
  store_id TEXT NOT NULL,
  variant_id TEXT NOT NULL,
  quantity INTEGER NOT NULL CHECK (quantity BETWEEN 1 AND 999),
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL,
  PRIMARY KEY (cart_id, variant_id),
  FOREIGN KEY (cart_id, store_id) REFERENCES carts (id, store_id) ON DELETE CASCADE,
  FOREIGN KEY (variant_id, store_id) REFERENCES product_variants (id, store_id) ON DELETE CASCADE
);

CREATE TABLE orders (
  id TEXT PRIMARY KEY,
  store_id TEXT NOT NULL REFERENCES seller_stores (id) ON DELETE RESTRICT,
  user_id TEXT REFERENCES users (id) ON DELETE SET NULL,
  buyer_key TEXT NOT NULL,
  guest_access_hash TEXT,
  cart_id TEXT NOT NULL,
  cart_version INTEGER NOT NULL,
  checkout_key TEXT NOT NULL UNIQUE,
  status TEXT NOT NULL DEFAULT 'placed' CHECK (status IN ('placed', 'confirmed', 'processing', 'packed', 'ready_for_dispatch', 'shipped', 'in_transit', 'out_for_delivery', 'delivered', 'delivery_failed', 'returned', 'cancelled')),
  customer_name TEXT NOT NULL,
  customer_phone TEXT NOT NULL,
  customer_email TEXT NOT NULL DEFAULT '',
  address_line TEXT NOT NULL,
  district TEXT NOT NULL,
  area TEXT NOT NULL,
  postal_code TEXT NOT NULL DEFAULT '',
  delivery_instructions TEXT NOT NULL DEFAULT '',
  coupon_id TEXT,
  coupon_code TEXT NOT NULL DEFAULT '',
  shipping_service TEXT NOT NULL CHECK (shipping_service IN ('standard', 'express')),
  shipping_min_days INTEGER NOT NULL DEFAULT 0,
  shipping_max_days INTEGER NOT NULL DEFAULT 0,
  subtotal_minor INTEGER NOT NULL CHECK (subtotal_minor > 0),
  discount_minor INTEGER NOT NULL DEFAULT 0 CHECK (discount_minor >= 0),
  shipping_minor INTEGER NOT NULL DEFAULT 0 CHECK (shipping_minor >= 0),
  total_minor INTEGER NOT NULL,
  item_count INTEGER NOT NULL,
  items_verified INTEGER NOT NULL DEFAULT 0,
  is_new INTEGER NOT NULL DEFAULT 1,
  cancel_requested_at INTEGER,
  cancel_request_reason TEXT NOT NULL DEFAULT '',
  cancelled_by TEXT CHECK (cancelled_by IS NULL OR cancelled_by IN ('customer', 'seller', 'admin')),
  cancel_reason_code TEXT NOT NULL DEFAULT '',
  cancel_note TEXT NOT NULL DEFAULT '',
  fault TEXT NOT NULL DEFAULT 'none' CHECK (fault IN ('none', 'seller', 'customer', 'external')),
  confirmed_at INTEGER,
  shipped_at INTEGER,
  delivered_at INTEGER,
  cancelled_at INTEGER,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL,
  UNIQUE (id, store_id),
  UNIQUE (cart_id, cart_version),
  CHECK (total_minor = subtotal_minor - discount_minor + shipping_minor),
  CHECK (discount_minor <= subtotal_minor),
  FOREIGN KEY (coupon_id, store_id) REFERENCES coupons (id, store_id)
);
CREATE INDEX idx_orders_store ON orders (store_id, status, created_at DESC);
CREATE INDEX idx_orders_store_created ON orders (store_id, created_at DESC);
CREATE INDEX idx_orders_user ON orders (user_id, created_at DESC);
CREATE INDEX idx_orders_status ON orders (status, created_at DESC);
CREATE INDEX idx_orders_created ON orders (created_at DESC);
CREATE INDEX idx_orders_buyer ON orders (buyer_key, store_id);

CREATE TABLE order_items (
  id TEXT PRIMARY KEY,
  order_id TEXT NOT NULL,
  store_id TEXT NOT NULL,
  product_id TEXT NOT NULL,
  variant_id TEXT NOT NULL,
  product_name TEXT NOT NULL,
  variant_name TEXT NOT NULL DEFAULT '',
  sku TEXT NOT NULL,
  image_asset_id TEXT,
  unit_price_minor INTEGER NOT NULL CHECK (unit_price_minor > 0),
  quantity INTEGER NOT NULL CHECK (quantity > 0),
  line_total_minor INTEGER NOT NULL,
  is_returnable INTEGER NOT NULL DEFAULT 1,
  warranty TEXT NOT NULL DEFAULT '',
  UNIQUE (order_id, variant_id),
  CHECK (line_total_minor = unit_price_minor * quantity),
  FOREIGN KEY (order_id, store_id) REFERENCES orders (id, store_id) ON DELETE CASCADE,
  FOREIGN KEY (variant_id, store_id) REFERENCES product_variants (id, store_id),
  FOREIGN KEY (product_id, store_id) REFERENCES products (id, store_id)
);
CREATE INDEX idx_order_items_product ON order_items (product_id, order_id);

CREATE TABLE order_events (
  id TEXT PRIMARY KEY,
  order_id TEXT NOT NULL REFERENCES orders (id) ON DELETE CASCADE,
  actor_type TEXT NOT NULL CHECK (actor_type IN ('customer', 'seller', 'admin', 'system')),
  actor_id TEXT REFERENCES users (id) ON DELETE SET NULL,
  event TEXT NOT NULL,
  from_status TEXT,
  to_status TEXT,
  note TEXT NOT NULL DEFAULT '',
  is_public INTEGER NOT NULL DEFAULT 1,
  created_at INTEGER NOT NULL
);
CREATE INDEX idx_order_events_order ON order_events (order_id, created_at);

CREATE TABLE invoices (
  id TEXT PRIMARY KEY,
  order_id TEXT NOT NULL UNIQUE,
  store_id TEXT NOT NULL,
  user_id TEXT REFERENCES users (id) ON DELETE SET NULL,
  total_minor INTEGER NOT NULL,
  issued_at INTEGER NOT NULL,
  FOREIGN KEY (order_id, store_id) REFERENCES orders (id, store_id) ON DELETE RESTRICT
);
CREATE INDEX idx_invoices_store ON invoices (store_id, issued_at DESC);

CREATE TABLE payments (
  id TEXT PRIMARY KEY,
  order_id TEXT NOT NULL UNIQUE REFERENCES orders (id) ON DELETE CASCADE,
  method TEXT NOT NULL CHECK (method IN ('cod', 'bkash', 'nagad', 'rocket')),
  status TEXT NOT NULL CHECK (status IN ('pending', 'awaiting_verification', 'verified', 'failed', 'refunded', 'cod_pending', 'cod_collected')),
  amount_minor INTEGER NOT NULL,
  refunded_minor INTEGER NOT NULL DEFAULT 0 CHECK (refunded_minor >= 0 AND refunded_minor <= amount_minor),
  account_snapshot TEXT NOT NULL DEFAULT '{}' CHECK (json_valid(account_snapshot)),
  transaction_reference TEXT NOT NULL DEFAULT '',
  sender_number TEXT NOT NULL DEFAULT '',
  verified_by TEXT REFERENCES users (id) ON DELETE SET NULL,
  verified_at INTEGER,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL
);
CREATE INDEX idx_payments_status ON payments (status, created_at DESC);
CREATE INDEX idx_payments_reference ON payments (transaction_reference);

CREATE TABLE payment_events (
  id TEXT PRIMARY KEY,
  payment_id TEXT NOT NULL REFERENCES payments (id) ON DELETE CASCADE,
  actor_type TEXT NOT NULL,
  actor_id TEXT REFERENCES users (id) ON DELETE SET NULL,
  from_status TEXT,
  to_status TEXT NOT NULL,
  note TEXT NOT NULL DEFAULT '',
  created_at INTEGER NOT NULL
);
CREATE INDEX idx_payment_events_payment ON payment_events (payment_id, created_at);

CREATE TABLE shipments (
  id TEXT PRIMARY KEY,
  order_id TEXT NOT NULL UNIQUE REFERENCES orders (id) ON DELETE CASCADE,
  courier_name TEXT NOT NULL DEFAULT '',
  tracking_number TEXT NOT NULL DEFAULT '',
  tracking_url TEXT NOT NULL DEFAULT '',
  dispatch_note TEXT NOT NULL DEFAULT '',
  dispatched_at INTEGER,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL
);

CREATE TABLE shipment_events (
  id TEXT PRIMARY KEY,
  shipment_id TEXT NOT NULL REFERENCES shipments (id) ON DELETE CASCADE,
  status TEXT NOT NULL,
  location TEXT NOT NULL DEFAULT '',
  note TEXT NOT NULL DEFAULT '',
  actor_id TEXT REFERENCES users (id) ON DELETE SET NULL,
  created_at INTEGER NOT NULL
);
CREATE INDEX idx_shipment_events_shipment ON shipment_events (shipment_id, created_at);

CREATE TABLE delivery_proofs (
  id TEXT PRIMARY KEY,
  shipment_id TEXT NOT NULL REFERENCES shipments (id) ON DELETE CASCADE,
  asset_id TEXT REFERENCES media_assets (id) ON DELETE SET NULL,
  recipient_name TEXT NOT NULL DEFAULT '',
  note TEXT NOT NULL DEFAULT '',
  delivered_at INTEGER NOT NULL,
  submitted_by TEXT REFERENCES users (id) ON DELETE SET NULL,
  created_at INTEGER NOT NULL
);
CREATE INDEX idx_delivery_proofs_shipment ON delivery_proofs (shipment_id);

CREATE TABLE coupon_redemptions (
  id TEXT PRIMARY KEY,
  coupon_id TEXT NOT NULL REFERENCES coupons (id) ON DELETE CASCADE,
  order_id TEXT NOT NULL UNIQUE REFERENCES orders (id) ON DELETE CASCADE,
  buyer_key TEXT NOT NULL,
  use_number INTEGER NOT NULL,
  discount_minor INTEGER NOT NULL,
  released_at INTEGER,
  created_at INTEGER NOT NULL
);
CREATE UNIQUE INDEX idx_redemptions_unique_use ON coupon_redemptions (coupon_id, buyer_key, use_number) WHERE released_at IS NULL;

CREATE TABLE return_requests (
  id TEXT PRIMARY KEY,
  order_id TEXT NOT NULL REFERENCES orders (id) ON DELETE CASCADE,
  order_item_id TEXT NOT NULL REFERENCES order_items (id) ON DELETE CASCADE,
  store_id TEXT NOT NULL REFERENCES seller_stores (id) ON DELETE CASCADE,
  quantity INTEGER NOT NULL CHECK (quantity > 0),
  reason_code TEXT NOT NULL,
  details TEXT NOT NULL DEFAULT '',
  evidence_asset_id TEXT REFERENCES media_assets (id) ON DELETE SET NULL,
  status TEXT NOT NULL DEFAULT 'requested' CHECK (status IN ('requested', 'approved', 'rejected', 'received', 'refunded', 'withdrawn', 'escalated')),
  seller_note TEXT NOT NULL DEFAULT '',
  refund_minor INTEGER NOT NULL DEFAULT 0,
  is_seller_fault INTEGER NOT NULL DEFAULT 0,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL
);
CREATE UNIQUE INDEX idx_returns_open_item ON return_requests (order_item_id) WHERE status IN ('requested', 'approved', 'received', 'escalated', 'refunded');
CREATE INDEX idx_returns_store ON return_requests (store_id, status, created_at DESC);
CREATE INDEX idx_returns_order ON return_requests (order_id);

CREATE TABLE product_reviews (
  id TEXT PRIMARY KEY,
  product_id TEXT NOT NULL,
  store_id TEXT NOT NULL,
  order_id TEXT NOT NULL,
  order_item_id TEXT NOT NULL UNIQUE REFERENCES order_items (id) ON DELETE CASCADE,
  invoice_id TEXT NOT NULL REFERENCES invoices (id) ON DELETE RESTRICT,
  user_id TEXT NOT NULL REFERENCES users (id) ON DELETE CASCADE,
  rating INTEGER NOT NULL CHECK (rating BETWEEN 1 AND 5),
  title TEXT NOT NULL DEFAULT '',
  body TEXT NOT NULL DEFAULT '',
  status TEXT NOT NULL DEFAULT 'visible' CHECK (status IN ('visible', 'hidden')),
  moderation_note TEXT NOT NULL DEFAULT '',
  seller_response TEXT NOT NULL DEFAULT '',
  seller_responded_at INTEGER,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL,
  UNIQUE (order_id, product_id),
  FOREIGN KEY (order_id, store_id) REFERENCES orders (id, store_id) ON DELETE CASCADE,
  FOREIGN KEY (product_id, store_id) REFERENCES products (id, store_id) ON DELETE CASCADE
);
CREATE INDEX idx_reviews_product ON product_reviews (product_id, status, created_at DESC);
CREATE INDEX idx_reviews_store ON product_reviews (store_id, status, created_at DESC);
CREATE INDEX idx_reviews_user ON product_reviews (user_id, created_at DESC);

CREATE TABLE review_images (
  review_id TEXT NOT NULL REFERENCES product_reviews (id) ON DELETE CASCADE,
  asset_id TEXT NOT NULL REFERENCES media_assets (id) ON DELETE CASCADE,
  position INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY (review_id, asset_id)
);

CREATE TABLE product_questions (
  id TEXT PRIMARY KEY,
  product_id TEXT NOT NULL REFERENCES products (id) ON DELETE CASCADE,
  user_id TEXT NOT NULL REFERENCES users (id) ON DELETE CASCADE,
  parent_id TEXT REFERENCES product_questions (id) ON DELETE CASCADE,
  kind TEXT NOT NULL DEFAULT 'question' CHECK (kind IN ('question', 'comment', 'reply')),
  body TEXT NOT NULL,
  is_seller INTEGER NOT NULL DEFAULT 0,
  status TEXT NOT NULL DEFAULT 'visible' CHECK (status IN ('visible', 'hidden')),
  moderation_note TEXT NOT NULL DEFAULT '',
  created_at INTEGER NOT NULL
);
CREATE INDEX idx_questions_product ON product_questions (product_id, status, created_at DESC);
CREATE INDEX idx_questions_parent ON product_questions (parent_id, created_at);

CREATE TABLE conversations (
  id TEXT PRIMARY KEY,
  buyer_id TEXT NOT NULL REFERENCES users (id) ON DELETE CASCADE,
  store_id TEXT NOT NULL REFERENCES seller_stores (id) ON DELETE CASCADE,
  blocked_by TEXT CHECK (blocked_by IS NULL OR blocked_by IN ('buyer', 'seller', 'admin')),
  buyer_unread INTEGER NOT NULL DEFAULT 0,
  seller_unread INTEGER NOT NULL DEFAULT 0,
  last_message TEXT NOT NULL DEFAULT '',
  last_message_at INTEGER NOT NULL,
  created_at INTEGER NOT NULL,
  UNIQUE (buyer_id, store_id)
);
CREATE INDEX idx_conversations_buyer ON conversations (buyer_id, last_message_at DESC);
CREATE INDEX idx_conversations_store ON conversations (store_id, last_message_at DESC);

CREATE TABLE conversation_messages (
  seq INTEGER PRIMARY KEY AUTOINCREMENT,
  id TEXT NOT NULL UNIQUE,
  conversation_id TEXT NOT NULL REFERENCES conversations (id) ON DELETE CASCADE,
  sender_id TEXT NOT NULL REFERENCES users (id) ON DELETE CASCADE,
  sender_side TEXT NOT NULL CHECK (sender_side IN ('buyer', 'seller')),
  body TEXT NOT NULL,
  product_id TEXT REFERENCES products (id) ON DELETE SET NULL,
  order_id TEXT REFERENCES orders (id) ON DELETE SET NULL,
  created_at INTEGER NOT NULL
);
CREATE INDEX idx_messages_conversation ON conversation_messages (conversation_id, seq DESC);

CREATE TABLE notifications (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES users (id) ON DELETE CASCADE,
  audience TEXT NOT NULL DEFAULT 'customer' CHECK (audience IN ('customer', 'seller', 'admin')),
  kind TEXT NOT NULL,
  title TEXT NOT NULL,
  body TEXT NOT NULL DEFAULT '',
  link TEXT NOT NULL DEFAULT '',
  read_at INTEGER,
  created_at INTEGER NOT NULL
);
CREATE INDEX idx_notifications_user ON notifications (user_id, audience, created_at DESC);
CREATE INDEX idx_notifications_unread ON notifications (user_id, read_at);

CREATE TABLE email_log (
  id TEXT PRIMARY KEY,
  template TEXT NOT NULL,
  recipient_masked TEXT NOT NULL,
  status TEXT NOT NULL CHECK (status IN ('sent', 'failed', 'not_configured')),
  detail TEXT NOT NULL DEFAULT '',
  created_at INTEGER NOT NULL
);
CREATE INDEX idx_email_log_created ON email_log (created_at DESC);

CREATE TABLE support_tickets (
  id TEXT PRIMARY KEY,
  number TEXT NOT NULL UNIQUE,
  user_id TEXT REFERENCES users (id) ON DELETE SET NULL,
  contact_name TEXT NOT NULL,
  contact_email TEXT NOT NULL,
  category TEXT NOT NULL CHECK (category IN ('general', 'account', 'order_problem', 'payment', 'return_dispute', 'seller_complaint', 'technical')),
  subject TEXT NOT NULL,
  store_id TEXT REFERENCES seller_stores (id) ON DELETE SET NULL,
  order_id TEXT REFERENCES orders (id) ON DELETE SET NULL,
  return_id TEXT REFERENCES return_requests (id) ON DELETE SET NULL,
  status TEXT NOT NULL DEFAULT 'open' CHECK (status IN ('open', 'in_progress', 'waiting_customer', 'waiting_seller', 'escalated', 'resolved', 'closed')),
  priority TEXT NOT NULL DEFAULT 'normal' CHECK (priority IN ('low', 'normal', 'high', 'urgent')),
  assigned_to TEXT REFERENCES users (id) ON DELETE SET NULL,
  outcome TEXT NOT NULL DEFAULT 'none' CHECK (outcome IN ('none', 'seller_fault', 'customer_fault', 'no_fault')),
  resolution TEXT NOT NULL DEFAULT '',
  resolved_at INTEGER,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL
);
CREATE INDEX idx_tickets_status ON support_tickets (status, updated_at DESC);
CREATE INDEX idx_tickets_user ON support_tickets (user_id, updated_at DESC);
CREATE INDEX idx_tickets_store ON support_tickets (store_id, updated_at DESC);

CREATE TABLE support_messages (
  id TEXT PRIMARY KEY,
  ticket_id TEXT NOT NULL REFERENCES support_tickets (id) ON DELETE CASCADE,
  author_id TEXT REFERENCES users (id) ON DELETE SET NULL,
  author_role TEXT NOT NULL CHECK (author_role IN ('customer', 'seller', 'admin', 'system')),
  body TEXT NOT NULL,
  is_internal INTEGER NOT NULL DEFAULT 0,
  evidence_asset_id TEXT REFERENCES media_assets (id) ON DELETE SET NULL,
  created_at INTEGER NOT NULL
);
CREATE INDEX idx_support_messages_ticket ON support_messages (ticket_id, created_at);

CREATE TABLE content_reports (
  id TEXT PRIMARY KEY,
  reporter_id TEXT NOT NULL REFERENCES users (id) ON DELETE CASCADE,
  target_type TEXT NOT NULL CHECK (target_type IN ('product', 'store', 'review', 'question', 'conversation')),
  target_id TEXT NOT NULL,
  store_id TEXT REFERENCES seller_stores (id) ON DELETE SET NULL,
  reason TEXT NOT NULL,
  details TEXT NOT NULL DEFAULT '',
  status TEXT NOT NULL DEFAULT 'open' CHECK (status IN ('open', 'reviewing', 'actioned', 'dismissed')),
  resolution TEXT NOT NULL DEFAULT '',
  handled_by TEXT REFERENCES users (id) ON DELETE SET NULL,
  handled_at INTEGER,
  created_at INTEGER NOT NULL
);
CREATE UNIQUE INDEX idx_reports_open_unique ON content_reports (reporter_id, target_type, target_id) WHERE status IN ('open', 'reviewing');
CREATE INDEX idx_reports_status ON content_reports (status, created_at DESC);
CREATE INDEX idx_reports_target ON content_reports (target_type, target_id);
