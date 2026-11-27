import type { PGlite } from '@electric-sql/pglite';
import { v4 as uuidv4 } from 'uuid';
import { config } from '../config/env';
import {
  THERMAL_ZONE_BOUNDS,
  TelemetryReadingRecord,
  TemperatureExcursionRecord,
  VehicleRecord,
} from '../types/domain';

export interface IngestTelemetryInput {
  vehicleId: string;
  sensorId: string;
  tempMilliC: number;
  humidityBps?: number;
  doorOpen?: boolean;
  latitude: number;
  longitude: number;
  recordedAt?: string;
}

export interface TelemetryIngestionResult {
  reading: TelemetryReadingRecord;
  vehicleStatus: VehicleRecord['status'];
  excursion: TemperatureExcursionRecord | null;
  resolvedExcursionCount: number;
}

export class ColdChainMonitorService {
  constructor(private readonly db: PGlite) {}

  /**
   * Computes Mean Kinetic Temperature (MKT) in integer milli-Celsius using the Arrhenius equation:
   * T_K = (DeltaH / R) / -ln( (1/n) * sum( exp(-DeltaH / (R * T_i)) ) )
   */
  static calculateMeanKineticTemperatureMilliC(readingsMilliC: number[]): number {
    if (readingsMilliC.length === 0) {
      throw new Error('EMPTY_TELEMETRY_SERIES');
    }

    const deltaH = config.telemetry.mktActivationEnergyKjMol * 1000; // J/mol
    const gasConstantR = 8.314462618; // J/(mol*K)
    const ratio = deltaH / gasConstantR;

    let sumExp = 0;
    for (const milliC of readingsMilliC) {
      const kelvin = milliC / 1000 + 273.15;
      if (kelvin <= 0) {
        throw new Error('INVALID_KELVIN_TEMPERATURE');
      }
      sumExp += Math.exp(-ratio / kelvin);
    }

    const meanExp = sumExp / readingsMilliC.length;
    const mktKelvin = ratio / -Math.log(meanExp);
    const mktCelsius = mktKelvin - 273.15;

    return Math.round(mktCelsius * 1000);
  }

  async ingestTelemetry(input: IngestTelemetryInput): Promise<TelemetryIngestionResult> {
    const vehRes = await this.db.query<VehicleRecord>(
      `SELECT * FROM vehicles WHERE id = $1`,
      [input.vehicleId]
    );
    if (vehRes.rows.length === 0) {
      throw new Error('VEHICLE_NOT_FOUND');
    }
    const vehicle = vehRes.rows[0];

    const readingId = `tel_${uuidv4()}`;
    const recordedAt = input.recordedAt || new Date().toISOString();

    const readingRes = await this.db.query<TelemetryReadingRecord>(
      `INSERT INTO telemetry_readings (
        id, vehicle_id, sensor_id, temp_milli_c, humidity_bps, door_open, latitude, longitude, recorded_at
      ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9)
      RETURNING *`,
      [
        readingId,
        input.vehicleId,
        input.sensorId,
        input.tempMilliC,
        input.humidityBps ?? 4500,
        input.doorOpen ?? false,
        input.latitude,
        input.longitude,
        recordedAt,
      ]
    );

    const bounds = THERMAL_ZONE_BOUNDS[vehicle.supported_zone];
    let excursion: TemperatureExcursionRecord | null = null;
    let resolvedExcursionCount = 0;
    let nextVehicleStatus = vehicle.status;

    const isOutOfBounds =
      input.tempMilliC < bounds.minMilliC || input.tempMilliC > bounds.maxMilliC;

    if (isOutOfBounds) {
      const thresholdMilliC =
        input.tempMilliC > bounds.maxMilliC ? bounds.maxMilliC : bounds.minMilliC;
      const deviationMilliC = Math.abs(input.tempMilliC - thresholdMilliC);
      const severity =
        deviationMilliC >= config.telemetry.criticalDeltaMilliCelsius ? 'CRITICAL' : 'WARNING';

      const activeShipRes = await this.db.query<{ id: string }>(
        `SELECT id FROM shipments
         WHERE assigned_vehicle_id = $1 AND status IN ('ASSIGNED', 'IN_TRANSIT')
         ORDER BY priority_level DESC, created_at ASC
         LIMIT 1`,
        [vehicle.id]
      );
      const activeShipmentId = activeShipRes.rows[0]?.id ?? null;

      const excRes = await this.db.query<TemperatureExcursionRecord>(
        `INSERT INTO temperature_excursions (
          id, vehicle_id, shipment_id, zone,
          observed_temp_milli_c, threshold_temp_milli_c, deviation_milli_c,
          severity, status, opened_at
        ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, 'OPEN', $9)
        RETURNING *`,
        [
          `exc_${uuidv4()}`,
          vehicle.id,
          activeShipmentId,
          vehicle.supported_zone,
          input.tempMilliC,
          thresholdMilliC,
          deviationMilliC,
          severity,
          recordedAt,
        ]
      );
      excursion = excRes.rows[0];

      if (severity === 'CRITICAL') {
        nextVehicleStatus = 'QUARANTINED_THERMAL';
      }

      await this.db.query(
        `INSERT INTO outbox_events (id, event_type, aggregate_type, aggregate_id, payload)
         VALUES ($1, $2, 'vehicle', $3, $4)`,
        [
          `evt_${uuidv4()}`,
          severity === 'CRITICAL'
            ? 'VEHICLE_QUARANTINED_THERMAL'
            : 'COLD_CHAIN_EXCURSION_OPENED',
          vehicle.id,
          JSON.stringify({
            excursionId: excursion.id,
            vehicleId: vehicle.id,
            shipmentId: activeShipmentId,
            zone: vehicle.supported_zone,
            observedTempMilliC: input.tempMilliC,
            deviationMilliC,
            severity,
          }),
        ]
      );
    } else {
      const resolveRes = await this.db.query<{ id: string }>(
        `UPDATE temperature_excursions
         SET status = 'RESOLVED', resolved_at = $2
         WHERE vehicle_id = $1 AND status = 'OPEN'
         RETURNING id`,
        [vehicle.id, recordedAt]
      );
      resolvedExcursionCount = resolveRes.rows.length;
    }

    await this.db.query(
      `UPDATE vehicles
       SET current_temp_milli_c = $2,
           latitude = $3,
           longitude = $4,
           status = $5,
           version = version + 1,
           updated_at = NOW()
       WHERE id = $1`,
      [vehicle.id, input.tempMilliC, input.latitude, input.longitude, nextVehicleStatus]
    );

    return {
      reading: readingRes.rows[0],
      vehicleStatus: nextVehicleStatus,
      excursion,
      resolvedExcursionCount,
    };
  }

  async getVehicleExcursions(vehicleId: string): Promise<TemperatureExcursionRecord[]> {
    const res = await this.db.query<TemperatureExcursionRecord>(
      `SELECT * FROM temperature_excursions WHERE vehicle_id = $1 ORDER BY opened_at DESC`,
      [vehicleId]
    );
    return res.rows;
  }

  async getVehicleMktReport(vehicleId: string): Promise<{
    vehicleId: string;
    sampleCount: number;
    mktMilliC: number;
    minTempMilliC: number;
    maxTempMilliC: number;
  }> {
    const res = await this.db.query<{ temp_milli_c: number }>(
      `SELECT temp_milli_c FROM telemetry_readings WHERE vehicle_id = $1 ORDER BY recorded_at ASC`,
      [vehicleId]
    );
    if (res.rows.length === 0) {
      throw new Error('NO_TELEMETRY_READINGS_FOR_VEHICLE');
    }

    const temps = res.rows.map((r) => Number(r.temp_milli_c));
    const mktMilliC = ColdChainMonitorService.calculateMeanKineticTemperatureMilliC(temps);

    return {
      vehicleId,
      sampleCount: temps.length,
      mktMilliC,
      minTempMilliC: Math.min(...temps),
      maxTempMilliC: Math.max(...temps),
    };
  }
}
