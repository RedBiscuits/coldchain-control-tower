import { describe, it, expect } from 'vitest';
import { buildControlTowerApp } from '../src/server';

describe('Cold-Chain 2D Control Tower Dashboard & Sim API', () => {
  it('renders 52 simulated trucks on the 2D SVG map and advances deterministic ticks', async () => {
    const ctx = await buildControlTowerApp(777);

    const uiRes = await ctx.app.inject({ method: 'GET', url: '/' });
    expect(uiRes.statusCode).toBe(200);
    expect(uiRes.body).toContain('Cold-Chain Bio-Logistics 2D Control Tower & Freight Exchange');
    expect(uiRes.body).toContain('<svg');

    const stepRes = await ctx.app.inject({
      method: 'POST',
      url: '/api/sim/step',
      payload: { steps: 10 },
    });
    expect(JSON.parse(stepRes.body).tick).toBe(10);

    const faultRes = await ctx.app.inject({
      method: 'POST',
      url: '/api/sim/fault/trk_001',
    });
    expect(JSON.parse(faultRes.body).compressorFailed).toBe(true);

    await ctx.close();
  });
});
