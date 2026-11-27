import { config } from '../config/env';
import { ColdChainZone, GeoPoint, VehicleRecord } from '../types/domain';

export interface CandidateEvaluation {
  vehicleId: string;
  eligible: boolean;
  rejectionReasons: string[];
  pickupDistanceMeters: number;
  deliveryDistanceMeters: number;
  totalMissionDistanceMeters: number;
  estimatedTotalMinutes: number;
  projectedArrivalIso: string;
  score: number;
}

export interface SequencedStop {
  id: string;
  point: GeoPoint;
  priority: number;
  legDistanceMeters: number;
  cumulativeDistanceMeters: number;
}

export class GeoRoutingEngine {
  static toRadians(degrees: number): number {
    return (degrees * Math.PI) / 180;
  }

  static toDegrees(radians: number): number {
    return (radians * 180) / Math.PI;
  }

  /**
   * Computes great-circle Haversine distance in integer meters between two WGS84 coordinates.
   */
  static haversineDistanceMeters(a: GeoPoint, b: GeoPoint): number {
    const dLat = this.toRadians(b.latitude - a.latitude);
    const dLon = this.toRadians(b.longitude - a.longitude);
    const lat1 = this.toRadians(a.latitude);
    const lat2 = this.toRadians(b.latitude);

    const sinHalfLat = Math.sin(dLat / 2);
    const sinHalfLon = Math.sin(dLon / 2);

    const h =
      sinHalfLat * sinHalfLat +
      Math.cos(lat1) * Math.cos(lat2) * sinHalfLon * sinHalfLon;
    const c = 2 * Math.atan2(Math.sqrt(h), Math.sqrt(Math.max(0, 1 - h)));

    return Math.round(config.routing.earthRadiusMeters * c);
  }

  /**
   * Applies road network tortuosity multiplier to great-circle distance.
   */
  static roadDistanceMeters(
    a: GeoPoint,
    b: GeoPoint,
    tortuosityFactor = config.routing.roadTortuosityFactor
  ): number {
    return Math.round(this.haversineDistanceMeters(a, b) * tortuosityFactor);
  }

  /**
   * Computes initial compass bearing (0..360 degrees) from point A to point B.
   */
  static initialBearingDegrees(a: GeoPoint, b: GeoPoint): number {
    const lat1 = this.toRadians(a.latitude);
    const lat2 = this.toRadians(b.latitude);
    const dLon = this.toRadians(b.longitude - a.longitude);

    const y = Math.sin(dLon) * Math.cos(lat2);
    const x =
      Math.cos(lat1) * Math.sin(lat2) -
      Math.sin(lat1) * Math.cos(lat2) * Math.cos(dLon);

    const brng = this.toDegrees(Math.atan2(y, x));
    return Math.round(((brng + 360) % 360) * 100) / 100;
  }

  static estimateTravelMinutes(distanceMeters: number, averageSpeedKmh: number): number {
    if (averageSpeedKmh <= 0) {
      throw new Error('INVALID_VEHICLE_SPEED');
    }
    const metersPerMinute = (averageSpeedKmh * 1000) / 60;
    return Math.ceil(distanceMeters / metersPerMinute);
  }

  static isWithinGeofence(point: GeoPoint, center: GeoPoint, radiusMeters: number): boolean {
    return this.haversineDistanceMeters(point, center) <= radiusMeters;
  }

  /**
   * Evaluates whether a vehicle can fulfill a cold-chain shipment within SLA and fuel/capacity constraints.
   */
  static evaluateVehicleCandidate(
    vehicle: VehicleRecord,
    shipment: {
      required_zone: ColdChainZone;
      weight_kg: number;
      volume_liters: number;
      pickup_lat: number;
      pickup_lon: number;
      dropoff_lat: number;
      dropoff_lon: number;
      sla_deadline_at: string;
    },
    now: Date = new Date()
  ): CandidateEvaluation {
    const rejectionReasons: string[] = [];

    if (vehicle.status !== 'AVAILABLE' && vehicle.status !== 'DISPATCHED') {
      rejectionReasons.push(`VEHICLE_UNAVAILABLE_STATUS_${vehicle.status}`);
    }

    if (vehicle.supported_zone !== shipment.required_zone) {
      rejectionReasons.push('INCOMPATIBLE_COLD_CHAIN_ZONE');
    }

    const remainingWeightKg = vehicle.max_payload_kg - vehicle.current_load_kg;
    if (remainingWeightKg < shipment.weight_kg) {
      rejectionReasons.push('INSUFFICIENT_PAYLOAD_CAPACITY');
    }

    const remainingVolumeLiters = vehicle.max_volume_liters - vehicle.current_volume_liters;
    if (remainingVolumeLiters < shipment.volume_liters) {
      rejectionReasons.push('INSUFFICIENT_VOLUME_CAPACITY');
    }

    const vehiclePos: GeoPoint = { latitude: vehicle.latitude, longitude: vehicle.longitude };
    const pickupPos: GeoPoint = { latitude: shipment.pickup_lat, longitude: shipment.pickup_lon };
    const dropoffPos: GeoPoint = { latitude: shipment.dropoff_lat, longitude: shipment.dropoff_lon };

    const pickupDistanceMeters = this.roadDistanceMeters(vehiclePos, pickupPos);
    const deliveryDistanceMeters = this.roadDistanceMeters(pickupPos, dropoffPos);
    const totalMissionDistanceMeters = pickupDistanceMeters + deliveryDistanceMeters;

    const requiredFuelMeters = Math.ceil(
      totalMissionDistanceMeters * (1 + config.routing.safetyRangeReserveRatio)
    );
    if (vehicle.fuel_range_meters < requiredFuelMeters) {
      rejectionReasons.push('INSUFFICIENT_FUEL_RANGE_WITH_RESERVE');
    }

    const loadingBufferMinutes = 15;
    const travelMinutes = this.estimateTravelMinutes(
      totalMissionDistanceMeters,
      vehicle.average_speed_kmh
    );
    const estimatedTotalMinutes = travelMinutes + loadingBufferMinutes;

    if (vehicle.shift_remaining_minutes < estimatedTotalMinutes) {
      rejectionReasons.push('INSUFFICIENT_DRIVER_SHIFT_HOURS');
    }

    const projectedArrivalMs = now.getTime() + estimatedTotalMinutes * 60_000;
    const deadlineMs = new Date(shipment.sla_deadline_at).getTime();
    if (projectedArrivalMs > deadlineMs) {
      rejectionReasons.push('SLA_DEADLINE_BREACH_PROJECTED');
    }

    const utilizationRatio =
      (vehicle.current_load_kg + shipment.weight_kg) / vehicle.max_payload_kg;
    const distanceKilometers = totalMissionDistanceMeters / 1000;
    const score =
      rejectionReasons.length === 0
        ? Math.round((10000 - distanceKilometers * 12 + utilizationRatio * 500) * 100) / 100
        : -1;

    return {
      vehicleId: vehicle.id,
      eligible: rejectionReasons.length === 0,
      rejectionReasons,
      pickupDistanceMeters,
      deliveryDistanceMeters,
      totalMissionDistanceMeters,
      estimatedTotalMinutes,
      projectedArrivalIso: new Date(projectedArrivalMs).toISOString(),
      score,
    };
  }

  /**
   * Orders multi-stop deliveries using priority-weighted nearest-neighbor heuristic.
   */
  static optimizeMultiStopSequence(
    origin: GeoPoint,
    stops: Array<{ id: string; point: GeoPoint; priority: number }>
  ): SequencedStop[] {
    const remaining = [...stops];
    const ordered: SequencedStop[] = [];
    let currentPos = origin;
    let cumulativeDistanceMeters = 0;

    while (remaining.length > 0) {
      let bestIdx = 0;
      let bestCost = Number.POSITIVE_INFINITY;
      let bestLegMeters = 0;

      for (let i = 0; i < remaining.length; i++) {
        const candidate = remaining[i];
        const legMeters = this.roadDistanceMeters(currentPos, candidate.point);
        const priorityWeight = Math.max(1, candidate.priority);
        const weightedCost = legMeters / priorityWeight;

        if (weightedCost < bestCost) {
          bestCost = weightedCost;
          bestIdx = i;
          bestLegMeters = legMeters;
        }
      }

      const [chosen] = remaining.splice(bestIdx, 1);
      cumulativeDistanceMeters += bestLegMeters;
      ordered.push({
        id: chosen.id,
        point: chosen.point,
        priority: chosen.priority,
        legDistanceMeters: bestLegMeters,
        cumulativeDistanceMeters,
      });
      currentPos = chosen.point;
    }

    return ordered;
  }
}
