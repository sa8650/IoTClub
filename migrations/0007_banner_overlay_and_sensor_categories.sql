ALTER TABLE homepage_banners ADD COLUMN show_title INTEGER NOT NULL DEFAULT 1;
ALTER TABLE homepage_banners ADD COLUMN show_subtitle INTEGER NOT NULL DEFAULT 1;
ALTER TABLE homepage_banners ADD COLUMN show_cta INTEGER NOT NULL DEFAULT 0;
UPDATE homepage_banners SET show_title = title <> '', show_subtitle = subtitle <> '', show_cta = cta_label <> '';
UPDATE categories SET name = 'PIR & Motion Sensors', icon = 'radar' WHERE slug = 'motion-sensors';
UPDATE categories SET name = 'Distance & Ultrasonic Sensors', icon = 'ruler' WHERE slug = 'distance-sensors';
UPDATE categories SET name = 'Pressure & Barometric Sensors', icon = 'gauge' WHERE slug = 'pressure-sensors';
UPDATE categories SET icon = 'zap' WHERE slug = 'current-and-voltage-sensors';
INSERT INTO categories (id, parent_id, name, slug, description, icon, position, is_active, created_at, updated_at) VALUES
  ('cat_ir_and_proximity_sensors', 'cat_sensors', 'IR & Proximity Sensors', 'ir-and-proximity-sensors', '', 'scan-line', 8, 1, unixepoch() * 1000, unixepoch() * 1000),
  ('cat_light_and_uv_sensors', 'cat_sensors', 'Light & UV Sensors', 'light-and-uv-sensors', '', 'sun', 9, 1, unixepoch() * 1000, unixepoch() * 1000),
  ('cat_gas_smoke_and_air_quality_sensors', 'cat_sensors', 'Gas, Smoke & Air Quality Sensors', 'gas-smoke-and-air-quality-sensors', '', 'wind', 10, 1, unixepoch() * 1000, unixepoch() * 1000),
  ('cat_soil_moisture_sensors', 'cat_sensors', 'Soil Moisture Sensors', 'soil-moisture-sensors', '', 'droplets', 11, 1, unixepoch() * 1000, unixepoch() * 1000),
  ('cat_water_level_and_rain_sensors', 'cat_sensors', 'Water Level & Rain Sensors', 'water-level-and-rain-sensors', '', 'cloud-rain', 12, 1, unixepoch() * 1000, unixepoch() * 1000),
  ('cat_sound_and_microphone_sensors', 'cat_sensors', 'Sound & Microphone Sensors', 'sound-and-microphone-sensors', '', 'audio-lines', 13, 1, unixepoch() * 1000, unixepoch() * 1000),
  ('cat_flame_and_fire_sensors', 'cat_sensors', 'Flame & Fire Sensors', 'flame-and-fire-sensors', '', 'flame', 14, 1, unixepoch() * 1000, unixepoch() * 1000),
  ('cat_vibration_and_tilt_sensors', 'cat_sensors', 'Vibration & Tilt Sensors', 'vibration-and-tilt-sensors', '', 'vibrate', 15, 1, unixepoch() * 1000, unixepoch() * 1000),
  ('cat_magnetic_hall_and_reed_sensors', 'cat_sensors', 'Magnetic, Hall Effect & Reed Sensors', 'magnetic-hall-effect-and-reed-sensors', '', 'magnet', 16, 1, unixepoch() * 1000, unixepoch() * 1000),
  ('cat_load_cell_and_weight_sensors', 'cat_sensors', 'Load Cell & Weight Sensors', 'load-cell-and-weight-sensors', '', 'scale', 17, 1, unixepoch() * 1000, unixepoch() * 1000),
  ('cat_gps_and_position_sensors', 'cat_sensors', 'GPS & Position Sensors', 'gps-and-position-sensors', '', 'navigation', 18, 1, unixepoch() * 1000, unixepoch() * 1000),
  ('cat_ph_tds_and_water_quality_sensors', 'cat_sensors', 'pH, TDS & Water Quality Sensors', 'ph-tds-and-water-quality-sensors', '', 'flask-conical', 19, 1, unixepoch() * 1000, unixepoch() * 1000),
  ('cat_flow_and_level_sensors', 'cat_sensors', 'Flow & Level Sensors', 'flow-and-level-sensors', '', 'waves', 20, 1, unixepoch() * 1000, unixepoch() * 1000);
