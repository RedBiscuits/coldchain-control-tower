import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { FastifyInstance } from 'fastify';
import { resetDatabaseAndSeed } from '../src/db';
import { buildApp } from '../src/server';

describe('Fleet Telemetry & Dispatch Fastify REST API', () => {
  let app: FastifyInstance;

  beforeEach(async () => {
    await resetDatabaseAndSeed();
    const ctx = await buildApp();
    app = ctx.app;
  });

  afterEach(async () => {
    await app.close();
  });

  it('creates a chilled bio-shipment and dispatches it to the optimal Riyadh vehicle', async () => {
    const deadline = new Date(Date.now() + 4 * 3600 * 1000).toISOString();

    const createRes = await app.inject({
      method: 'POST',
      url: '/api/v1/shipments',
      payload: {
        originDepotId: 'depot_riyadh_hub',
        cargoType: 'MONOCLONAL_ANTIBODIES',
        requiredZone: 'CHILLED_2_TO_8C',
        weightKg: 600,
        volumeLiters: 2500,
        pickupLat: 24.7210,
        pickupLon: 46.6880,
        dropoffLat: 24.7740,
        dropoffLon: 46.7380,
        slaDeadlineAt: deadline,
        priorityLevel: 5,
      },
    });

    expect(createRes.statusCode).toBe(201);
    const created = JSON.parse(createRes.body) as { id: string; status: string };
    expect(created.status).toBe('PENDING');

    const dispatchRes = await app.inject({
      method: 'POST',
      url: `/api/v1/shipments/${created.id}/dispatch`,
    });

    expect(dispatchRes.statusCode).toBe(200);
    const dispatched = JSON.parse(dispatchRes.body) as {
      shipment: { status: string; assigned_vehicle_id: string };
      assignedVehicle: { id: string; current_load_kg: number };
    };
    expect(dispatched.shipment.status).toBe('ASSIGNED');
    expect(dispatched.shipment.assigned_vehicle_id).toBe('veh_chilled_01');
    expect(dispatched.assignedVehicle.current_load_kg).toBe(600);
  });

  it('executes emergency re-dispatch to backup chilled vehicle when primary vehicle suffers CRITICAL thermal excursion', async () => {
    const deadline = new Date(Date.now() + 4 * 3600 * 1000).toISOString();

    const createRes = await app.inject({
      method: 'POST',
      url: '/api/v1/shipments',
      payload: {
        originDepotId: 'depot_riyadh_hub',
        cargoType: 'INSULIN_VIALS',
        requiredZone: 'CHILLED_2_TO_8C',
        weightKg: 500,
        volumeLiters: 2000,
        pickupLat: 24.7210,
        pickupLon: 46.6880,
        dropoffLat: 24.7600,
        dropoffLon: 46.7200,
        slaDeadlineAt: deadline,
        priorityLevel: 8,
      },
    });
    const shipment = JSON.parse(createRes.body) as { id: string };

    await app.inject({
      method: 'POST',
      url: `/api/v1/shipments/${shipment.id}/dispatch`,
    });

    // Primary vehicle veh_chilled_01 suffers compressor failure (+16.0C in a 2..8C zone -> CRITICAL)
    const telRes = await app.inject({
      method: 'POST',
      url: '/api/v1/vehicles/veh_chilled_01/telemetry',
      payload: {
        sensorId: 'sens_main_bay',
        tempMilliC: 16000,
        doorOpen: false,
        latitude: 24.7300,
        longitude: 46.6950,
      },
    });
    expect(telRes.statusCode).toBe(201);
    const telBody = JSON.parse(telRes.body) as { vehicleStatus: string };
    expect(telBody.vehicleStatus).toBe('QUARANTINED_THERMAL');

    // Trigger emergency re-dispatch from quarantined veh_chilled_01 -> healthy veh_chilled_02
    const redispatchRes = await app.inject({
      method: 'POST',
      url: '/api/v1/vehicles/veh_chilled_01/emergency-redispatch',
    });
    expect(redispatchRes.statusCode).toBe(200);
    const redispatched = JSON.parse(redispatchRes.body) as {
      reassigned: Array<{ assignedVehicle: { id: string }; shipment: { status: string } }>;
    };

    expect(redispatched.reassigned).toHaveLength(1);
    expect(redispatched.reassigned[0].assignedVehicle.id).toBe('veh_chilled_02');
    expect(redispatched.reassigned[0].shipment.status).toBe('ASSIGNED');

    const outboxRes = await app.inject({
      method: 'GET',
      url: '/api/v1/outbox',
    });
    const outboxBody = JSON.parse(outboxRes.body) as {
      events: Array<{ event_type: string }>;
    };
    const eventTypes = outboxBody.events.map((e) => e.event_type);
    expect(eventTypes).toContain('SHIPMENT_DISPATCHED');
    expect(eventTypes).toContain('VEHICLE_QUARANTINED_THERMAL');
  });
});
