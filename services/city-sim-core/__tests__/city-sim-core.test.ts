import { describe, it, expect } from 'vitest';
import { CityColdChainSimulator } from '../src';

describe('city-sim-core — Deterministic 50+ Truck City Cold-Chain Simulator', () => {
  it('replays to identical SHA-256 state checksums across independent runs with the same seed', () => {
    const simA = new CityColdChainSimulator(9001, 52);
    const simB = new CityColdChainSimulator(9001, 52);

    simA.injectCompressorFault('trk_005');
    simB.injectCompressorFault('trk_005');

    const resA = simA.stepTicks(60);
    const resB = simB.stepTicks(60);

    expect(resA.tick).toBe(60);
    expect(resA.stateChecksum).toBe(resB.stateChecksum);

    const faultedTruck = simA.getSnapshot().trucks.find((t) => t.truckId === 'trk_005')!;
    expect(faultedTruck.cabinTempMilliC).toBeGreaterThan(15000);
  });

  it('clears carrier freight bids within SLA window by reliability-weighted price', () => {
    const sim = new CityColdChainSimulator(42, 50);
    const winner = sim.selectWinningCarrierBid(
      [
        {
          bidId: 'bid_slow',
          carrierId: 'carrier_1',
          truckId: 'trk_001',
          priceHalalas: 40000,
          estimatedArrivalMinutes: 180,
          reliabilityBps: 9900,
        },
        {
          bidId: 'bid_fast_reliable',
          carrierId: 'carrier_2',
          truckId: 'trk_002',
          priceHalalas: 52000,
          estimatedArrivalMinutes: 45,
          reliabilityBps: 9800,
        },
      ],
      90
    );
    expect(winner.bidId).toBe('bid_fast_reliable');
  });
});
