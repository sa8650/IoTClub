ALTER TABLE homepage_banners ADD COLUMN seller_id TEXT REFERENCES users (id) ON DELETE CASCADE;
ALTER TABLE homepage_banners ADD COLUMN store_id TEXT REFERENCES seller_stores (id) ON DELETE CASCADE;
ALTER TABLE homepage_banners ADD COLUMN destination_type TEXT CHECK (destination_type IN ('store', 'product'));
ALTER TABLE homepage_banners ADD COLUMN destination_id TEXT;
ALTER TABLE homepage_banners ADD COLUMN status TEXT NOT NULL DEFAULT 'approved' CHECK (status IN ('approved', 'pending', 'rejected'));
CREATE INDEX idx_banners_seller ON homepage_banners (seller_id, created_at);
DELETE FROM homepage_sections WHERE key = 'categories';
INSERT INTO categories (id, parent_id, name, slug, description, icon, position, is_active, created_at, updated_at) VALUES
  ('cat_3d_printing', NULL, '3D Printing', '3d-printing', 'Printers, filament and printed parts', 'printer', 14, 1, unixepoch() * 1000, unixepoch() * 1000),
  ('cat_industrial_automation', NULL, 'Industrial Automation', 'industrial-automation', 'PLCs, HMIs and industrial parts', 'factory', 15, 1, unixepoch() * 1000, unixepoch() * 1000),
  ('cat_artificial_intelligence', NULL, 'Artificial Intelligence (AI)', 'artificial-intelligence', 'AI boards, kits and accelerators', 'brain', 16, 1, unixepoch() * 1000, unixepoch() * 1000),
  ('cat_cnc_and_laser', NULL, 'CNC and Laser', 'cnc-and-laser', 'CNC routers, laser cutters and parts', 'cog', 17, 1, unixepoch() * 1000, unixepoch() * 1000),
  ('cat_3d_printers', 'cat_3d_printing', '3D Printer', '3d-printer', '', 'printer', 1, 1, unixepoch() * 1000, unixepoch() * 1000),
  ('cat_3d_printed', 'cat_3d_printing', '3D Printed', '3d-printed', '', 'printer', 2, 1, unixepoch() * 1000, unixepoch() * 1000),
  ('cat_plc', 'cat_industrial_automation', 'PLC', 'plc', '', 'factory', 1, 1, unixepoch() * 1000, unixepoch() * 1000),
  ('cat_hmi', 'cat_industrial_automation', 'HMI', 'hmi', '', 'monitor', 2, 1, unixepoch() * 1000, unixepoch() * 1000),
  ('cat_industrial_component', 'cat_industrial_automation', 'Industrial Component', 'industrial-component', '', 'component', 3, 1, unixepoch() * 1000, unixepoch() * 1000),
  ('cat_plc_cable', 'cat_industrial_automation', 'PLC Cable', 'plc-cable', '', 'cable', 4, 1, unixepoch() * 1000, unixepoch() * 1000),
  ('cat_cnc_laser_cutter', 'cat_cnc_and_laser', 'CNC and Laser Cutter', 'cnc-and-laser-cutter', '', 'cog', 1, 1, unixepoch() * 1000, unixepoch() * 1000),
  ('cat_cnc_router', 'cat_cnc_and_laser', 'CNC Router Machine', 'cnc-router-machine', '', 'cog', 2, 1, unixepoch() * 1000, unixepoch() * 1000),
  ('cat_learning_kit', 'cat_microcontrollers', 'Learning Kit', 'learning-kit', '', 'graduation-cap', 7, 1, unixepoch() * 1000, unixepoch() * 1000),
  ('cat_arduino_shield', 'cat_microcontrollers', 'Arduino Shield', 'arduino-shield', '', 'shield', 8, 1, unixepoch() * 1000, unixepoch() * 1000),
  ('cat_home_automation', 'cat_iot_modules', 'Home Automation', 'home-automation', '', 'home', 4, 1, unixepoch() * 1000, unixepoch() * 1000),
  ('cat_thermal_printer', 'cat_iot_modules', 'Thermal Printer', 'thermal-printer', '', 'printer', 5, 1, unixepoch() * 1000, unixepoch() * 1000),
  ('cat_robotics_parts', 'cat_robotics', 'Robotics Parts', 'robotics-parts', '', 'bot', 5, 1, unixepoch() * 1000, unixepoch() * 1000),
  ('cat_quadcopter', 'cat_robotics', 'Quadcopter', 'quadcopter', '', 'send', 6, 1, unixepoch() * 1000, unixepoch() * 1000),
  ('cat_robots', 'cat_robotics', 'Robots', 'robots', '', 'bot', 7, 1, unixepoch() * 1000, unixepoch() * 1000),
  ('cat_actuators', 'cat_robotics', 'Solenoid / Lock / Actuator', 'solenoid-lock-actuator', '', 'lock', 8, 1, unixepoch() * 1000, unixepoch() * 1000),
  ('cat_electronics_module', 'cat_electronic_components', 'Electronics Module', 'electronics-module', '', 'circuit-board', 6, 1, unixepoch() * 1000, unixepoch() * 1000),
  ('cat_audio_modules', 'cat_electronic_components', 'Audio / Voice / Speech Module', 'audio-voice-speech-module', '', 'audio-lines', 7, 1, unixepoch() * 1000, unixepoch() * 1000),
  ('cat_keypad_hmi', 'cat_displays', 'Keypad / Touch / Human Interface', 'keypad-touch-human-interface', '', 'keyboard', 6, 1, unixepoch() * 1000, unixepoch() * 1000)
ON CONFLICT (id) DO NOTHING;
