ALTER TABLE seller_stores ADD COLUMN cod_advance_mode TEXT NOT NULL DEFAULT 'none' CHECK (cod_advance_mode IN ('none', 'delivery', 'custom'));
ALTER TABLE seller_stores ADD COLUMN cod_advance_minor INTEGER NOT NULL DEFAULT 0 CHECK (cod_advance_minor >= 0);
ALTER TABLE payments ADD COLUMN advance_minor INTEGER NOT NULL DEFAULT 0 CHECK (advance_minor >= 0);
ALTER TABLE payments ADD COLUMN advance_method TEXT NOT NULL DEFAULT '' CHECK (advance_method IN ('', 'bkash', 'nagad', 'rocket'));
ALTER TABLE payments ADD COLUMN advance_status TEXT NOT NULL DEFAULT 'none' CHECK (advance_status IN ('none', 'pending', 'awaiting_verification', 'verified', 'failed'));
ALTER TABLE payments ADD COLUMN advance_reference TEXT NOT NULL DEFAULT '';
ALTER TABLE payments ADD COLUMN advance_sender_number TEXT NOT NULL DEFAULT '';
ALTER TABLE payments ADD COLUMN advance_verified_by TEXT REFERENCES users (id) ON DELETE SET NULL;
ALTER TABLE payments ADD COLUMN advance_verified_at INTEGER;
