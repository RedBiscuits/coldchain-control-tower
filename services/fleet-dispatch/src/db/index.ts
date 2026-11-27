import { PGlite } from '@electric-sql/pglite';

let dbInstance: PGlite | null = null;

export async function getDb(): Promise<PGlite> {
  if (!dbInstance) {
    dbInstance = new PGlite();
    await initializeSchema(dbInstance);
    await seedDefaultData(dbInstance);
  }
  return dbInstance;
}

export async function resetDatabaseAndSeed(): Promise<PGlite> {
  const db = await getDb();
  await db.exec(`
    DROP TABLE IF EXISTS outbox_events CASCADE;
    DROP TABLE IF EXISTS temperature_excursions CASCADE;
    DROP TABLE IF EXISTS telemetry_readings CASCADE;
    DROP TABLE IF EXISTS shipments CASCADE;
    DROP TABLE IF EXISTS vehicles CASCADE;
    DROP TABLE IF EXISTS depots CASCADE;
  `);
  await initializeSchema(db);
  await seedDefaultData(db);
  return db;
}

async function initializeSchema(db: PGlite): Promise<void> {
  await db.exec(`
    CREATE TABLE IF NOT EXISTS depots (
      id TEXT PRIMARY KEY,
      code TEXT NOT NULL UNIQUE,
      name TEXT NOT NULL,
      city TEXT NOT NULL,
      latitude DOUBLE PRECISION NOT NULL,
      longitude DOUBLE PRECISION NOT NULL,
      geofence_radius_meters INTEGER NOT NULL DEFAULT 1500,
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    );

    CREATE TABLE IF NOT EXISTS vehicles (
      id TEXT PRIMARY KEY,
      plate_number TEXT NOT NULL UNIQUE,
      depot_id TEXT NOT NULL REFERENCES depots(id),
      supported_zone TEXT NOT NULL,
      max_payload_kg INTEGER NOT NULL CHECK (max_payload_kg > 0),
      max_volume_liters INTEGER NOT NULL CHECK (max_volume_liters > 0),
      current_load_kg INTEGER NOT NULL DEFAULT 0 CHECK (current_load_kg >= 0),
      current_volume_liters INTEGER NOT NULL DEFAULT 0 CHECK (current_volume_liters >= 0),
      latitude DOUBLE PRECISION NOT NULL,
      longitude DOUBLE PRECISION NOT NULL,
      fuel_range_meters INTEGER NOT NULL CHECK (fuel_range_meters >= 0),
      average_speed_kmh INTEGER NOT NULL DEFAULT 65,
      shift_remaining_minutes INTEGER NOT NULL DEFAULT 480,
      current_temp_milli_c INTEGER NOT NULL,
      status TEXT NOT NULL DEFAULT 'AVAILABLE',
      version INTEGER NOT NULL DEFAULT 1,
      updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    );

    CREATE TABLE IF NOT EXISTS shipments (
      id TEXT PRIMARY KEY,
      tracking_code TEXT NOT NULL UNIQUE,
      origin_depot_id TEXT NOT NULL REFERENCES depots(id),
      assigned_vehicle_id TEXT REFERENCES vehicles(id),
      cargo_type TEXT NOT NULL,
      required_zone TEXT NOT NULL,
      weight_kg INTEGER NOT NULL CHECK (weight_kg > 0),
      volume_liters INTEGER NOT NULL CHECK (volume_liters > 0),
      pickup_lat DOUBLE PRECISION NOT NULL,
      pickup_lon DOUBLE PRECISION NOT NULL,
      dropoff_lat DOUBLE PRECISION NOT NULL,
      dropoff_lon DOUBLE PRECISION NOT NULL,
      sla_deadline_at TIMESTAMPTZ NOT NULL,
      priority_level INTEGER NOT NULL DEFAULT 1,
      status TEXT NOT NULL DEFAULT 'PENDING',
      estimated_distance_meters INTEGER,
      estimated_duration_minutes INTEGER,
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    );

    CREATE TABLE IF NOT EXISTS telemetry_readings (
      id TEXT PRIMARY KEY,
      vehicle_id TEXT NOT NULL REFERENCES vehicles(id),
      sensor_id TEXT NOT NULL,
      temp_milli_c INTEGER NOT NULL,
      humidity_bps INTEGER NOT NULL DEFAULT 4500,
      door_open BOOLEAN NOT NULL DEFAULT FALSE,
      latitude DOUBLE PRECISION NOT NULL,
      longitude DOUBLE PRECISION NOT NULL,
      recorded_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    );

    CREATE TABLE IF NOT EXISTS temperature_excursions (
      id TEXT PRIMARY KEY,
      vehicle_id TEXT NOT NULL REFERENCES vehicles(id),
      shipment_id TEXT REFERENCES shipments(id),
      zone TEXT NOT NULL,
      observed_temp_milli_c INTEGER NOT NULL,
      threshold_temp_milli_c INTEGER NOT NULL,
      deviation_milli_c INTEGER NOT NULL,
      severity TEXT NOT NULL,
      status TEXT NOT NULL DEFAULT 'OPEN',
      opened_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      resolved_at TIMESTAMPTZ
    );

    CREATE TABLE IF NOT EXISTS outbox_events (
      id TEXT PRIMARY KEY,
      event_type TEXT NOT NULL,
      aggregate_type TEXT NOT NULL,
      aggregate_id TEXT NOT NULL,
      payload JSONB NOT NULL,
      status TEXT NOT NULL DEFAULT 'PENDING',
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    );
  `);
}

async function seedDefaultData(db: PGlite): Promise<void> {
  await db.query(
    `INSERT INTO depots (id, code, name, city, latitude, longitude, geofence_radius_meters)
     VALUES
       ('depot_riyadh_hub', 'RUH-NORTH-01', 'Riyadh Cold-Chain BioHub', 'Riyadh', 24.7136, 46.6753, 2000),
       ('depot_jeddah_port', 'JED-PORT-02', 'Jeddah Red Sea Cryo Terminal', 'Jeddah', 21.4858, 39.1925, 2500),
       ('depot_dammam_east', 'DMM-IND-03', 'Dammam Eastern Logistics Park', 'Dammam', 26.4207, 50.0888, 2000)
     ON CONFLICT (id) DO NOTHING`
  );

  await db.query(
    `INSERT INTO vehicles (
       id, plate_number, depot_id, supported_zone,
       max_payload_kg, max_volume_liters, current_load_kg, current_volume_liters,
       latitude, longitude, fuel_range_meters, average_speed_kmh,
       shift_remaining_minutes, current_temp_milli_c, status, version
     ) VALUES
       ('veh_cryo_01', 'KSA-CRYO-101', 'depot_riyadh_hub', 'FROZEN_MINUS_20C', 2500, 12000, 0, 0, 24.7150, 46.6760, 450000, 70, 420, -21000, 'AVAILABLE', 1),
       ('veh_chilled_01', 'KSA-CHIL-202', 'depot_riyadh_hub', 'CHILLED_2_TO_8C', 3500, 16000, 0, 0, 24.7200, 46.6850, 500000, 65, 460, 4500, 'AVAILABLE', 1),
       ('veh_chilled_02', 'KSA-CHIL-203', 'depot_riyadh_hub', 'CHILLED_2_TO_8C', 1800, 8000, 0, 0, 24.7800, 46.7300, 320000, 60, 390, 5200, 'AVAILABLE', 1),
       ('veh_ambient_01', 'KSA-AMBI-301', 'depot_jeddah_port', 'AMBIENT_15_TO_25C', 5000, 24000, 0, 0, 21.4900, 39.1950, 600000, 75, 480, 19500, 'AVAILABLE', 1)
     ON CONFLICT (id) DO NOTHING`
  );
}
