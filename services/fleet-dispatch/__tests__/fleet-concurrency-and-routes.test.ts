import { describe, it, expect, beforeEach } from 'vitest';
import { resetDatabaseAndSeed } from '../src/db';
import { DispatchService } from '../src/services/DispatchService';
import { ColdChainMonitorService } from '../src/services/ColdChainMonitorService';

describe('Fleet Capacity Reservations, Optimistic Locking & Multi-Depot Routing', () => {
  let dispatchService: DispatchService;
  let coldChainService: ColdChainMonitorService;

  beforeEach(async () => {
    const db = await resetDatabaseAndSeed();
    dispatchService = new DispatchService(db);
    coldChainService = new ColdChainMonitorService(db);
  });

  it('filters vehicles by depot and retrieves individual vehicle state', async () => {
    const riyadhVehicles = await dispatchService.listVehicles('depot_riyadh_hub');
    expect(riyadhVehicles).toHaveLength(3);

    const jeddahVehicles = await dispatchService.listVehicles('depot_jeddah_port');
    expect(jeddahVehicles).toHaveLength(1);
    expect(jeddahVehicles[0].id).toBe('veh_ambient_01');
  });

  it('throws VEHICLE_NOT_FOUND for unknown vehicle IDs', async () => {
    await expect(dispatchService.getVehicle('veh_non_existent')).rejects.toThrow(
      'VEHICLE_NOT_FOUND'
    );
  });

  it('rejects dispatch when no vehicle at the depot supports the required cold-chain zone', async () => {
    const deadline = new Date(Date.now() + 4 * 3600 * 1000).toISOString();
    const shipment = await dispatchService.createShipment({
      originDepotId: 'depot_jeddah_port', // only has AMBIENT_15_TO_25C vehicle
      cargoType: 'MRNA_VACCINE_BATCH',
      requiredZone: 'FROZEN_MINUS_20C',
      weightKg: 300,
      volumeLiters: 1200,
      pickupLat: 21.4880,
      pickupLon: 39.1940,
      dropoffLat: 21.5200,
      dropoffLon: 39.2100,
      slaDeadlineAt: deadline,
    });

    await expect(dispatchService.assignOptimalVehicle(shipment.id)).rejects.toThrow(
      'NO_ELIGIBLE_COLD_CHAIN_VEHICLE'
    );
  });

  it('accumulates vehicle load across multiple sequential dispatches and overflows to secondary vehicle when full', async () => {
    const deadline = new Date(Date.now() + 5 * 3600 * 1000).toISOString();

    const shp1 = await dispatchService.createShipment({
      originDepotId: 'depot_riyadh_hub',
      cargoType: 'PLASMA_PACKS_A',
      requiredZone: 'CHILLED_2_TO_8C',
      weightKg: 2400, // veh_chilled_01 max is 3500kg, veh_chilled_02 max is 1800kg
      volumeLiters: 8000,
      pickupLat: 24.7200,
      pickupLon: 46.6850,
      dropoffLat: 24.7500,
      dropoffLon: 46.7100,
      slaDeadlineAt: deadline,
    });

    const res1 = await dispatchService.assignOptimalVehicle(shp1.id);
    expect(res1.assignedVehicle.id).toBe('veh_chilled_01');
    expect(res1.assignedVehicle.current_load_kg).toBe(2400);

    // Second 1500kg chilled shipment exceeds remaining 1100kg on veh_chilled_01 -> must route to veh_chilled_02
    const shp2 = await dispatchService.createShipment({
      originDepotId: 'depot_riyadh_hub',
      cargoType: 'PLASMA_PACKS_B',
      requiredZone: 'CHILLED_2_TO_8C',
      weightKg: 1500,
      volumeLiters: 5000,
      pickupLat: 24.7250,
      pickupLon: 46.6900,
      dropoffLat: 24.7600,
      dropoffLon: 46.7200,
      slaDeadlineAt: deadline,
    });

    const res2 = await dispatchService.assignOptimalVehicle(shp2.id);
    expect(res2.assignedVehicle.id).toBe('veh_chilled_02');
    expect(res2.assignedVehicle.current_load_kg).toBe(1500);
  });

  it('prevents dispatching a shipment that is already ASSIGNED', async () => {
    const deadline = new Date(Date.now() + 4 * 3600 * 1000).toISOString();
    const shp = await dispatchService.createShipment({
      originDepotId: 'depot_riyadh_hub',
      cargoType: 'CRYOGENIC_CELL_LINES',
      requiredZone: 'FROZEN_MINUS_20C',
      weightKg: 400,
      volumeLiters: 1500,
      pickupLat: 24.7160,
      pickupLon: 46.6780,
      dropoffLat: 24.7500,
      dropoffLon: 46.7100,
      slaDeadlineAt: deadline,
    });

    await dispatchService.assignOptimalVehicle(shp.id);
    await expect(dispatchService.assignOptimalVehicle(shp.id)).rejects.toThrow(
      'SHIPMENT_NOT_DISPATCHABLE_ASSIGNED'
    );
  });

  it('rejects emergency redispatch on a healthy AVAILABLE vehicle', async () => {
    await expect(
      dispatchService.emergencyRedispatchFailedVehicle('veh_chilled_01')
    ).rejects.toThrow('VEHICLE_NOT_IN_FAILURE_STATE');
  });

  it('tracks multi-point telemetry history and computes min, max, and MKT accurately', async () => {
    const samples = [-21500, -20800, -19500, -20200, -21000];
    for (let i = 0; i < samples.length; i++) {
      await coldChainService.ingestTelemetry({
        vehicleId: 'veh_cryo_01',
        sensorId: 'sens_cryo_01',
        tempMilliC: samples[i],
        latitude: 24.7150 + i * 0.005,
        longitude: 46.6760 + i * 0.005,
      });
    }

    const report = await coldChainService.getVehicleMktReport('veh_cryo_01');
    expect(report.sampleCount).toBe(5);
    expect(report.minTempMilliC).toBe(-21500);
    expect(report.maxTempMilliC).toBe(-19500);
    expect(report.mktMilliC).toBeGreaterThan(-21500);
    expect(report.mktMilliC).toBeLessThan(-19500);
  });

  it('lists shipments filtered by status and ordered by priority level descending', async () => {
    const deadline = new Date(Date.now() + 4 * 3600 * 1000).toISOString();
    await dispatchService.createShipment({
      originDepotId: 'depot_riyadh_hub',
      cargoType: 'STANDARD_REAGENTS',
      requiredZone: 'CHILLED_2_TO_8C',
      weightKg: 100,
      volumeLiters: 400,
      pickupLat: 24.72,
      pickupLon: 46.68,
      dropoffLat: 24.74,
      dropoffLon: 46.7,
      slaDeadlineAt: deadline,
      priorityLevel: 2,
    });
    await dispatchService.createShipment({
      originDepotId: 'depot_riyadh_hub',
      cargoType: 'URGENT_ANTIVENOM',
      requiredZone: 'CHILLED_2_TO_8C',
      weightKg: 50,
      volumeLiters: 200,
      pickupLat: 24.72,
      pickupLon: 46.68,
      dropoffLat: 24.74,
      dropoffLon: 46.7,
      slaDeadlineAt: deadline,
      priorityLevel: 9,
    });

    const pending = await dispatchService.listShipments('PENDING');
    expect(pending).toHaveLength(2);
    expect(pending[0].cargo_type).toBe('URGENT_ANTIVENOM');
    expect(pending[1].cargo_type).toBe('STANDARD_REAGENTS');
  });
});
