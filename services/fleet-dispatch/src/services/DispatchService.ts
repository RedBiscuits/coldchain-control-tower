import type { PGlite } from '@electric-sql/pglite';
import { v4 as uuidv4 } from 'uuid';
import {
  ColdChainZone,
  OutboxEventRecord,
  ShipmentRecord,
  ShipmentStatus,
  VehicleRecord,
} from '../types/domain';
import { CandidateEvaluation, GeoRoutingEngine } from './GeoRoutingEngine';

export interface CreateShipmentInput {
  trackingCode?: string;
  originDepotId: string;
  cargoType: string;
  requiredZone: ColdChainZone;
  weightKg: number;
  volumeLiters: number;
  pickupLat: number;
  pickupLon: number;
  dropoffLat: number;
  dropoffLon: number;
  slaDeadlineAt: string;
  priorityLevel?: number;
}

export interface DispatchAssignmentResult {
  shipment: ShipmentRecord;
  assignedVehicle: VehicleRecord;
  evaluation: CandidateEvaluation;
}

export class DispatchService {
  constructor(private readonly db: PGlite) {}

  async listVehicles(depotId?: string): Promise<VehicleRecord[]> {
    const res = depotId
      ? await this.db.query<VehicleRecord>(
          `SELECT * FROM vehicles WHERE depot_id = $1 ORDER BY id ASC`,
          [depotId]
        )
      : await this.db.query<VehicleRecord>(`SELECT * FROM vehicles ORDER BY id ASC`);
    return res.rows;
  }

  async getVehicle(vehicleId: string): Promise<VehicleRecord> {
    const res = await this.db.query<VehicleRecord>(
      `SELECT * FROM vehicles WHERE id = $1`,
      [vehicleId]
    );
    if (res.rows.length === 0) {
      throw new Error('VEHICLE_NOT_FOUND');
    }
    return res.rows[0];
  }

  async createShipment(input: CreateShipmentInput): Promise<ShipmentRecord> {
    const id = `shp_${uuidv4()}`;
    const trackingCode =
      input.trackingCode || `BIO-${uuidv4().slice(0, 8).toUpperCase()}`;

    const res = await this.db.query<ShipmentRecord>(
      `INSERT INTO shipments (
        id, tracking_code, origin_depot_id, cargo_type, required_zone,
        weight_kg, volume_liters, pickup_lat, pickup_lon, dropoff_lat, dropoff_lon,
        sla_deadline_at, priority_level, status
      ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, 'PENDING')
      RETURNING *`,
      [
        id,
        trackingCode,
        input.originDepotId,
        input.cargoType,
        input.requiredZone,
        input.weightKg,
        input.volumeLiters,
        input.pickupLat,
        input.pickupLon,
        input.dropoffLat,
        input.dropoffLon,
        input.slaDeadlineAt,
        input.priorityLevel ?? 1,
      ]
    );

    return res.rows[0];
  }

  async getShipment(shipmentId: string): Promise<ShipmentRecord> {
    const res = await this.db.query<ShipmentRecord>(
      `SELECT * FROM shipments WHERE id = $1`,
      [shipmentId]
    );
    if (res.rows.length === 0) {
      throw new Error('SHIPMENT_NOT_FOUND');
    }
    return res.rows[0];
  }

  async listShipments(status?: ShipmentStatus): Promise<ShipmentRecord[]> {
    const res = status
      ? await this.db.query<ShipmentRecord>(
          `SELECT * FROM shipments WHERE status = $1 ORDER BY priority_level DESC, created_at ASC`,
          [status]
        )
      : await this.db.query<ShipmentRecord>(
          `SELECT * FROM shipments ORDER BY priority_level DESC, created_at ASC`
        );
    return res.rows;
  }

  /**
   * Scores all vehicles at the origin depot, selects the highest-scoring eligible vehicle,
   * reserves capacity with optimistic concurrency control, and emits a dispatch outbox event.
   */
  async assignOptimalVehicle(
    shipmentId: string,
    now: Date = new Date()
  ): Promise<DispatchAssignmentResult> {
    const shipment = await this.getShipment(shipmentId);
    if (shipment.status !== 'PENDING' && shipment.status !== 'DIVERTED') {
      throw new Error(`SHIPMENT_NOT_DISPATCHABLE_${shipment.status}`);
    }

    const candidates = await this.listVehicles(shipment.origin_depot_id);
    const evaluations = candidates
      .map((v) => ({
        vehicle: v,
        evaluation: GeoRoutingEngine.evaluateVehicleCandidate(v, shipment, now),
      }))
      .filter((item) => item.evaluation.eligible)
      .sort((a, b) => b.evaluation.score - a.evaluation.score);

    if (evaluations.length === 0) {
      throw new Error('NO_ELIGIBLE_COLD_CHAIN_VEHICLE');
    }

    const winner = evaluations[0];
    const updateVehicleRes = await this.db.query<VehicleRecord>(
      `UPDATE vehicles
       SET current_load_kg = current_load_kg + $2,
           current_volume_liters = current_volume_liters + $3,
           status = 'DISPATCHED',
           version = version + 1,
           updated_at = NOW()
       WHERE id = $1 AND version = $4
       RETURNING *`,
      [
        winner.vehicle.id,
        shipment.weight_kg,
        shipment.volume_liters,
        winner.vehicle.version,
      ]
    );

    if (updateVehicleRes.rows.length === 0) {
      throw new Error('CONCURRENT_VEHICLE_RESERVATION_CONFLICT');
    }

    const updatedShipmentRes = await this.db.query<ShipmentRecord>(
      `UPDATE shipments
       SET assigned_vehicle_id = $2,
           status = 'ASSIGNED',
           estimated_distance_meters = $3,
           estimated_duration_minutes = $4
       WHERE id = $1
       RETURNING *`,
      [
        shipment.id,
        winner.vehicle.id,
        winner.evaluation.totalMissionDistanceMeters,
        winner.evaluation.estimatedTotalMinutes,
      ]
    );

    await this.db.query(
      `INSERT INTO outbox_events (id, event_type, aggregate_type, aggregate_id, payload)
       VALUES ($1, 'SHIPMENT_DISPATCHED', 'shipment', $2, $3)`,
      [
        `evt_${uuidv4()}`,
        shipment.id,
        JSON.stringify({
          shipmentId: shipment.id,
          trackingCode: shipment.tracking_code,
          vehicleId: winner.vehicle.id,
          plateNumber: winner.vehicle.plate_number,
          totalMissionDistanceMeters: winner.evaluation.totalMissionDistanceMeters,
          estimatedTotalMinutes: winner.evaluation.estimatedTotalMinutes,
          projectedArrivalIso: winner.evaluation.projectedArrivalIso,
        }),
      ]
    );

    return {
      shipment: updatedShipmentRes.rows[0],
      assignedVehicle: updateVehicleRes.rows[0],
      evaluation: winner.evaluation,
    };
  }

  /**
   * Reallocates active shipments from a thermally quarantined vehicle to healthy rescue vehicles.
   */
  async emergencyRedispatchFailedVehicle(
    quarantinedVehicleId: string,
    now: Date = new Date()
  ): Promise<DispatchAssignmentResult[]> {
    const failedVehicle = await this.getVehicle(quarantinedVehicleId);
    if (failedVehicle.status !== 'QUARANTINED_THERMAL' && failedVehicle.status !== 'MAINTENANCE') {
      throw new Error('VEHICLE_NOT_IN_FAILURE_STATE');
    }

    const affectedRes = await this.db.query<ShipmentRecord>(
      `SELECT * FROM shipments
       WHERE assigned_vehicle_id = $1 AND status IN ('ASSIGNED', 'IN_TRANSIT')
       ORDER BY priority_level DESC, created_at ASC`,
      [quarantinedVehicleId]
    );

    const results: DispatchAssignmentResult[] = [];

    for (const shp of affectedRes.rows) {
      await this.db.query(
        `UPDATE vehicles
         SET current_load_kg = GREATEST(0, current_load_kg - $2),
             current_volume_liters = GREATEST(0, current_volume_liters - $3),
             version = version + 1
         WHERE id = $1`,
        [quarantinedVehicleId, shp.weight_kg, shp.volume_liters]
      );

      await this.db.query(
        `UPDATE shipments
         SET status = 'DIVERTED', assigned_vehicle_id = NULL
         WHERE id = $1`,
        [shp.id]
      );

      const reassigned = await this.assignOptimalVehicle(shp.id, now);
      results.push(reassigned);
    }

    return results;
  }

  async listOutboxEvents(): Promise<OutboxEventRecord[]> {
    const res = await this.db.query<OutboxEventRecord>(
      `SELECT * FROM outbox_events ORDER BY created_at ASC`
    );
    return res.rows;
  }
}
