export type ColdChainZone = 'FROZEN_MINUS_20C' | 'CHILLED_2_TO_8C' | 'AMBIENT_15_TO_25C';

export type VehicleStatus = 'AVAILABLE' | 'DISPATCHED' | 'MAINTENANCE' | 'QUARANTINED_THERMAL';

export type ShipmentStatus = 'PENDING' | 'ASSIGNED' | 'IN_TRANSIT' | 'DELIVERED' | 'DIVERTED' | 'CANCELLED';

export type ExcursionSeverity = 'WARNING' | 'CRITICAL';

export type ExcursionStatus = 'OPEN' | 'RESOLVED' | 'ESCALATED';

export interface GeoPoint {
  latitude: number;
  longitude: number;
}

export interface ThermalBoundsMilliC {
  minMilliC: number;
  maxMilliC: number;
}

export const THERMAL_ZONE_BOUNDS: Record<ColdChainZone, ThermalBoundsMilliC> = {
  FROZEN_MINUS_20C: { minMilliC: -25000, maxMilliC: -18000 },
  CHILLED_2_TO_8C: { minMilliC: 2000, maxMilliC: 8000 },
  AMBIENT_15_TO_25C: { minMilliC: 15000, maxMilliC: 25000 },
};

export interface DepotRecord {
  id: string;
  code: string;
  name: string;
  city: string;
  latitude: number;
  longitude: number;
  geofence_radius_meters: number;
  created_at: string;
}

export interface VehicleRecord {
  id: string;
  plate_number: string;
  depot_id: string;
  supported_zone: ColdChainZone;
  max_payload_kg: number;
  max_volume_liters: number;
  current_load_kg: number;
  current_volume_liters: number;
  latitude: number;
  longitude: number;
  fuel_range_meters: number;
  average_speed_kmh: number;
  shift_remaining_minutes: number;
  current_temp_milli_c: number;
  status: VehicleStatus;
  version: number;
  updated_at: string;
}

export interface ShipmentRecord {
  id: string;
  tracking_code: string;
  origin_depot_id: string;
  assigned_vehicle_id: string | null;
  cargo_type: string;
  required_zone: ColdChainZone;
  weight_kg: number;
  volume_liters: number;
  pickup_lat: number;
  pickup_lon: number;
  dropoff_lat: number;
  dropoff_lon: number;
  sla_deadline_at: string;
  priority_level: number;
  status: ShipmentStatus;
  estimated_distance_meters: number | null;
  estimated_duration_minutes: number | null;
  created_at: string;
}

export interface TelemetryReadingRecord {
  id: string;
  vehicle_id: string;
  sensor_id: string;
  temp_milli_c: number;
  humidity_bps: number;
  door_open: boolean;
  latitude: number;
  longitude: number;
  recorded_at: string;
}

export interface TemperatureExcursionRecord {
  id: string;
  vehicle_id: string;
  shipment_id: string | null;
  zone: ColdChainZone;
  observed_temp_milli_c: number;
  threshold_temp_milli_c: number;
  deviation_milli_c: number;
  severity: ExcursionSeverity;
  status: ExcursionStatus;
  opened_at: string;
  resolved_at: string | null;
}

export interface OutboxEventRecord {
  id: string;
  event_type: string;
  aggregate_type: string;
  aggregate_id: string;
  payload: Record<string, unknown>;
  status: 'PENDING' | 'PUBLISHED' | 'FAILED';
  created_at: string;
}
