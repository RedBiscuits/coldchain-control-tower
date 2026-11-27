import { FastifyInstance } from 'fastify';
import { z } from 'zod';
import type { PGlite } from '@electric-sql/pglite';
import { DepotRecord } from '../types/domain';
import { GeoRoutingEngine } from '../services/GeoRoutingEngine';
import { DispatchService } from '../services/DispatchService';

const geofenceCheckSchema = z.object({
  latitude: z.number().min(-90).max(90),
  longitude: z.number().min(-180).max(180),
});

export function registerDepotRoutes(
  app: FastifyInstance,
  db: PGlite,
  dispatchService: DispatchService
): void {
  app.get('/api/v1/depots', async () => {
    const res = await db.query<DepotRecord>(`SELECT * FROM depots ORDER BY id ASC`);
    return { depots: res.rows };
  });

  app.get<{ Params: { id: string } }>('/api/v1/depots/:id/fleet-summary', async (request, reply) => {
    const depotRes = await db.query<DepotRecord>(`SELECT * FROM depots WHERE id = $1`, [
      request.params.id,
    ]);
    if (depotRes.rows.length === 0) {
      return reply.code(404).send({ error: 'DEPOT_NOT_FOUND' });
    }
    const depot = depotRes.rows[0];
    const vehicles = await dispatchService.listVehicles(depot.id);

    const byStatus: Record<string, number> = {
      AVAILABLE: 0,
      DISPATCHED: 0,
      MAINTENANCE: 0,
      QUARANTINED_THERMAL: 0,
    };
    let totalMaxPayloadKg = 0;
    let totalAllocatedKg = 0;

    for (const v of vehicles) {
      byStatus[v.status] = (byStatus[v.status] || 0) + 1;
      totalMaxPayloadKg += v.max_payload_kg;
      totalAllocatedKg += v.current_load_kg;
    }

    return {
      depot,
      vehicleCount: vehicles.length,
      countsByStatus: byStatus,
      capacitySummary: {
        totalMaxPayloadKg,
        totalAllocatedKg,
        availablePayloadKg: totalMaxPayloadKg - totalAllocatedKg,
      },
    };
  });

  app.post<{ Params: { id: string } }>(
    '/api/v1/depots/:id/geofence-check',
    async (request, reply) => {
      const parsed = geofenceCheckSchema.safeParse(request.body);
      if (!parsed.success) {
        return reply.code(400).send({ error: 'VALIDATION_ERROR', details: parsed.error.issues });
      }

      const depotRes = await db.query<DepotRecord>(`SELECT * FROM depots WHERE id = $1`, [
        request.params.id,
      ]);
      if (depotRes.rows.length === 0) {
        return reply.code(404).send({ error: 'DEPOT_NOT_FOUND' });
      }
      const depot = depotRes.rows[0];
      const center = { latitude: depot.latitude, longitude: depot.longitude };
      const distanceMeters = GeoRoutingEngine.haversineDistanceMeters(parsed.data, center);
      const insideGeofence = GeoRoutingEngine.isWithinGeofence(
        parsed.data,
        center,
        depot.geofence_radius_meters
      );

      return {
        depotId: depot.id,
        distanceMeters,
        geofenceRadiusMeters: depot.geofence_radius_meters,
        insideGeofence,
      };
    }
  );
}
