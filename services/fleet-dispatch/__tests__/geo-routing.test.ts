import { describe, it, expect } from 'vitest';
import { GeoRoutingEngine } from '../src/services/GeoRoutingEngine';
import { VehicleRecord } from '../src/types/domain';

describe('GeoRoutingEngine — Haversine, Candidate Scoring & Multi-Stop Sequencing', () => {
  const baseVehicle: VehicleRecord = {
    id: 'veh_test_01',
    plate_number: 'KSA-TEST-100',
    depot_id: 'depot_riyadh_hub',
    supported_zone: 'CHILLED_2_TO_8C',
    max_payload_kg: 2000,
    max_volume_liters: 10000,
    current_load_kg: 400,
    current_volume_liters: 2000,
    latitude: 24.7136,
    longitude: 46.6753,
    fuel_range_meters: 350000,
    average_speed_kmh: 65,
    shift_remaining_minutes: 360,
    current_temp_milli_c: 4500,
    status: 'AVAILABLE',
    version: 1,
    updated_at: new Date().toISOString(),
  };

  it('computes accurate Haversine and road-tortuosity distances between Riyadh coordinates', () => {
    const riyadhHub = { latitude: 24.7136, longitude: 46.6753 };
    const kingKhalidHospital = { latitude: 24.7239, longitude: 46.6219 };

    const straightMeters = GeoRoutingEngine.haversineDistanceMeters(riyadhHub, kingKhalidHospital);
    expect(straightMeters).toBeGreaterThan(5000);
    expect(straightMeters).toBeLessThan(6000);

    const roadMeters = GeoRoutingEngine.roadDistanceMeters(riyadhHub, kingKhalidHospital, 1.28);
    expect(roadMeters).toBe(Math.round(straightMeters * 1.28));
  });

  it('computes compass bearing and geofence containment accurately', () => {
    const center = { latitude: 24.7136, longitude: 46.6753 };
    const dueNorth = { latitude: 24.8136, longitude: 46.6753 };
    const nearby = { latitude: 24.7180, longitude: 46.6790 };

    const bearing = GeoRoutingEngine.initialBearingDegrees(center, dueNorth);
    expect(bearing).toBeCloseTo(0, 0);

    expect(GeoRoutingEngine.isWithinGeofence(nearby, center, 1500)).toBe(true);
    expect(GeoRoutingEngine.isWithinGeofence(dueNorth, center, 1500)).toBe(false);
  });

  it('approves an eligible cold-chain vehicle and computes positive dispatch score', () => {
    const now = new Date('2026-11-15T10:00:00Z');
    const evalResult = GeoRoutingEngine.evaluateVehicleCandidate(
      baseVehicle,
      {
        required_zone: 'CHILLED_2_TO_8C',
        weight_kg: 800,
        volume_liters: 4000,
        pickup_lat: 24.7250,
        pickup_lon: 46.6900,
        dropoff_lat: 24.7900,
        dropoff_lon: 46.7500,
        sla_deadline_at: '2026-11-15T13:00:00Z',
      },
      now
    );

    expect(evalResult.eligible).toBe(true);
    expect(evalResult.rejectionReasons).toEqual([]);
    expect(evalResult.score).toBeGreaterThan(9000);
  });

  it('rejects candidates when thermal zone, payload, fuel reserve, or SLA deadline is violated', () => {
    const now = new Date('2026-11-15T10:00:00Z');
    const evalResult = GeoRoutingEngine.evaluateVehicleCandidate(
      {
        ...baseVehicle,
        fuel_range_meters: 5000,
      },
      {
        required_zone: 'FROZEN_MINUS_20C',
        weight_kg: 1900,
        volume_liters: 9500,
        pickup_lat: 24.7250,
        pickup_lon: 46.6900,
        dropoff_lat: 24.9500,
        dropoff_lon: 46.8500,
        sla_deadline_at: '2026-11-15T10:10:00Z',
      },
      now
    );

    expect(evalResult.eligible).toBe(false);
    expect(evalResult.rejectionReasons).toContain('INCOMPATIBLE_COLD_CHAIN_ZONE');
    expect(evalResult.rejectionReasons).toContain('INSUFFICIENT_PAYLOAD_CAPACITY');
    expect(evalResult.rejectionReasons).toContain('INSUFFICIENT_VOLUME_CAPACITY');
    expect(evalResult.rejectionReasons).toContain('INSUFFICIENT_FUEL_RANGE_WITH_RESERVE');
    expect(evalResult.rejectionReasons).toContain('SLA_DEADLINE_BREACH_PROJECTED');
  });

  it('orders multi-stop deliveries using priority-weighted nearest-neighbor sequencing', () => {
    const origin = { latitude: 24.7136, longitude: 46.6753 };
    const stops = [
      { id: 'stop_far_low', point: { latitude: 24.9500, longitude: 46.9000 }, priority: 1 },
      { id: 'stop_near_std', point: { latitude: 24.7200, longitude: 46.6800 }, priority: 1 },
      { id: 'stop_mid_urgent', point: { latitude: 24.7500, longitude: 46.7000 }, priority: 10 },
    ];

    const sequence = GeoRoutingEngine.optimizeMultiStopSequence(origin, stops);
    expect(sequence).toHaveLength(3);
    expect(sequence[0].id).toBe('stop_mid_urgent');
    expect(sequence[1].id).toBe('stop_near_std');
    expect(sequence[2].id).toBe('stop_far_low');
  });
});
