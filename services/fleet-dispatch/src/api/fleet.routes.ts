import { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { ColdChainMonitorService } from '../services/ColdChainMonitorService';
import { DispatchService } from '../services/DispatchService';

const telemetrySchema = z.object({
  sensorId: z.string().min(1),
  tempMilliC: z.number().int(),
  humidityBps: z.number().int().min(0).max(10000).optional(),
  doorOpen: z.boolean().optional(),
  latitude: z.number().min(-90).max(90),
  longitude: z.number().min(-180).max(180),
  recordedAt: z.string().optional(),
});

export function registerFleetRoutes(
  app: FastifyInstance,
  dispatchService: DispatchService,
  coldChainService: ColdChainMonitorService
): void {
  app.get('/api/v1/vehicles', async (request) => {
    const query = request.query as { depotId?: string };
    const vehicles = await dispatchService.listVehicles(query.depotId);
    return { vehicles };
  });

  app.get<{ Params: { id: string } }>('/api/v1/vehicles/:id', async (request, reply) => {
    try {
      const vehicle = await dispatchService.getVehicle(request.params.id);
      return vehicle;
    } catch (err) {
      return reply.code(404).send({ error: (err as Error).message });
    }
  });

  app.post<{ Params: { id: string } }>(
    '/api/v1/vehicles/:id/telemetry',
    async (request, reply) => {
      const parsed = telemetrySchema.safeParse(request.body);
      if (!parsed.success) {
        return reply.code(400).send({ error: 'VALIDATION_ERROR', details: parsed.error.issues });
      }

      try {
        const result = await coldChainService.ingestTelemetry({
          vehicleId: request.params.id,
          ...parsed.data,
        });
        return reply.code(201).send(result);
      } catch (err) {
        return reply.code(404).send({ error: (err as Error).message });
      }
    }
  );

  app.get<{ Params: { id: string } }>(
    '/api/v1/vehicles/:id/excursions',
    async (request) => {
      const excursions = await coldChainService.getVehicleExcursions(request.params.id);
      return { excursions };
    }
  );

  app.get<{ Params: { id: string } }>(
    '/api/v1/vehicles/:id/mkt-report',
    async (request, reply) => {
      try {
        const report = await coldChainService.getVehicleMktReport(request.params.id);
        return report;
      } catch (err) {
        return reply.code(404).send({ error: (err as Error).message });
      }
    }
  );
}
