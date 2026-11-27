import Fastify, { FastifyInstance } from 'fastify';
import { getDb } from './db';
import { config } from './config/env';
import { registerErrorHandler } from './middleware/errorHandler';
import { ColdChainMonitorService } from './services/ColdChainMonitorService';
import { DispatchService } from './services/DispatchService';
import { registerDepotRoutes } from './api/depots.routes';
import { registerFleetRoutes } from './api/fleet.routes';
import { registerDispatchRoutes } from './api/dispatch.routes';

export interface AppContext {
  app: FastifyInstance;
  dispatchService: DispatchService;
  coldChainService: ColdChainMonitorService;
}

export async function buildApp(): Promise<AppContext> {
  const app = Fastify({ logger: false });
  const db = await getDb();

  const dispatchService = new DispatchService(db);
  const coldChainService = new ColdChainMonitorService(db);

  app.setErrorHandler(registerErrorHandler);

  app.get('/health', async () => ({
    status: 'ok',
    service: 'fleet-telemetry-dispatch-engine',
  }));

  registerDepotRoutes(app, db, dispatchService);
  registerFleetRoutes(app, dispatchService, coldChainService);
  registerDispatchRoutes(app, dispatchService);

  return { app, dispatchService, coldChainService };
}

if (require.main === module) {
  buildApp()
    .then(async ({ app }) => {
      await app.listen({ port: config.port, host: '0.0.0.0' });
      console.log(`Fleet Telemetry & Dispatch Engine listening on port ${config.port}`);
    })
    .catch((err) => {
      console.error('Failed to boot server:', err);
      process.exit(1);
    });
}
