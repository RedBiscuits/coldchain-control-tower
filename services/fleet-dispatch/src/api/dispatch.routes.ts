import { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { DispatchService } from '../services/DispatchService';

const createShipmentSchema = z.object({
  trackingCode: z.string().optional(),
  originDepotId: z.string().min(1),
  cargoType: z.string().min(1),
  requiredZone: z.enum(['FROZEN_MINUS_20C', 'CHILLED_2_TO_8C', 'AMBIENT_15_TO_25C']),
  weightKg: z.number().int().positive(),
  volumeLiters: z.number().int().positive(),
  pickupLat: z.number().min(-90).max(90),
  pickupLon: z.number().min(-180).max(180),
  dropoffLat: z.number().min(-90).max(90),
  dropoffLon: z.number().min(-180).max(180),
  slaDeadlineAt: z.string(),
  priorityLevel: z.number().int().min(1).max(10).optional(),
});

export function registerDispatchRoutes(
  app: FastifyInstance,
  dispatchService: DispatchService
): void {
  app.post('/api/v1/shipments', async (request, reply) => {
    const parsed = createShipmentSchema.safeParse(request.body);
    if (!parsed.success) {
      return reply.code(400).send({ error: 'VALIDATION_ERROR', details: parsed.error.issues });
    }

    const shipment = await dispatchService.createShipment(parsed.data);
    return reply.code(201).send(shipment);
  });

  app.get('/api/v1/shipments', async () => {
    const shipments = await dispatchService.listShipments();
    return { shipments };
  });

  app.post<{ Params: { id: string } }>(
    '/api/v1/shipments/:id/dispatch',
    async (request, reply) => {
      try {
        const result = await dispatchService.assignOptimalVehicle(request.params.id);
        return reply.code(200).send(result);
      } catch (err) {
        const message = (err as Error).message;
        const status = message === 'NO_ELIGIBLE_COLD_CHAIN_VEHICLE' ? 422 : 409;
        return reply.code(status).send({ error: message });
      }
    }
  );

  app.post<{ Params: { vehicleId: string } }>(
    '/api/v1/vehicles/:vehicleId/emergency-redispatch',
    async (request, reply) => {
      try {
        const reassigned = await dispatchService.emergencyRedispatchFailedVehicle(
          request.params.vehicleId
        );
        return reply.code(200).send({ reassigned });
      } catch (err) {
        return reply.code(422).send({ error: (err as Error).message });
      }
    }
  );

  app.get('/api/v1/outbox', async () => {
    const events = await dispatchService.listOutboxEvents();
    return { events };
  });
}
