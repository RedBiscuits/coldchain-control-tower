import Fastify, { type FastifyInstance } from 'fastify';
import { CityColdChainSimulator } from '../../../services/city-sim-core/src';
import { buildApp as buildFleetApp, type AppContext as FleetContext } from '../../../services/fleet-dispatch/src/server';
import { buildApp as buildZatcaApp, type AppContext as ZatcaContext } from '../../../services/zatca-tax/src/server';
import { buildApp as buildWalletApp } from '../../../services/wallet-ledger/src/server';

export interface ControlTowerContext {
  app: FastifyInstance;
  simulator: CityColdChainSimulator;
  fleetContext: FleetContext;
  zatcaContext: ZatcaContext;
  walletApp: FastifyInstance;
  close: () => Promise<void>;
}

export async function buildControlTowerApp(seed = 20261127): Promise<ControlTowerContext> {
  const simulator = new CityColdChainSimulator(seed, 52);
  const fleetContext = await buildFleetApp();
  const zatcaContext = await buildZatcaApp();
  const walletApp = buildWalletApp();
  const app = Fastify({ logger: false });

  app.get('/health', async () => ({
    status: 'ok',
    service: 'coldchain-control-tower',
    simulatedTrucks: simulator.getSnapshot().truckCount,
  }));

  app.get('/api/sim/state', async () => simulator.getSnapshot());

  app.post<{ Body?: { steps?: number } }>('/api/sim/step', async (req) => {
    const steps = req.body?.steps ?? 5;
    return simulator.stepTicks(steps);
  });

  app.post<{ Params: { truckId: string } }>('/api/sim/fault/:truckId', async (req) => {
    return simulator.injectCompressorFault(req.params.truckId);
  });

  app.get('/', async (_req, reply) => {
    const snap = simulator.getSnapshot();
    const svgDots = snap.trucks
      .map((t) => {
        const cx = 40 + t.xKm * 14;
        const cy = 40 + t.yKm * 14;
        const fill = t.compressorFailed ? '#ef4444' : '#38bdf8';
        return `<circle cx="${cx}" cy="${cy}" r="5" fill="${fill}"><title>${t.truckId} (${(t.cabinTempMilliC / 1000).toFixed(1)}°C)</title></circle>`;
      })
      .join('');

    const html = `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="utf-8" />
  <title>Cold-Chain Bio-Logistics 2D Control Tower</title>
  <style>
    body { font-family: system-ui, sans-serif; background: #090d16; color: #e2e8f0; margin: 2rem; }
    svg { background: #111827; border: 1px solid #334155; border-radius: 8px; }
  </style>
</head>
<body>
  <h1>Cold-Chain Bio-Logistics 2D Control Tower & Freight Exchange</h1>
  <p>Tick: ${snap.tick} | Active Trucks: ${snap.truckCount} | Checksum: <code>${snap.stateChecksum.slice(0, 16)}</code></p>
  <svg width="560" height="560" viewBox="0 0 560 560">${svgDots}</svg>
</body>
</html>`;
    return reply.type('text/html').send(html);
  });

  return {
    app,
    simulator,
    fleetContext,
    zatcaContext,
    walletApp,
    close: async () => {
      await app.close();
      await fleetContext.app.close();
      await zatcaContext.app.close();
      await walletApp.close();
    },
  };
}
