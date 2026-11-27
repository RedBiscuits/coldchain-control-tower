import crypto from 'node:crypto';
import type {
  CarrierFreightBid,
  RoadEdge,
  RoadNode,
  SimThermalZone,
  SimulatedTruckAgent,
} from './types';

/**
 * Mulberry32 deterministic 32-bit PRNG for reproducible multi-agent simulation replays.
 */
export function createDeterministicPrng(seed: number): () => number {
  let state = seed >>> 0;
  return (): number => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = Math.imul(state ^ (state >>> 15), 1 | state);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export class CityColdChainSimulator {
  private readonly rand: () => number;
  private tickCount = 0;
  private readonly nodes: RoadNode[] = [];
  private readonly edges: RoadEdge[] = [];
  private readonly trucks = new Map<string, SimulatedTruckAgent>();

  constructor(
    public readonly seed: number = 20261127,
    truckCount = 52
  ) {
    this.rand = createDeterministicPrng(seed);
    this.initRoadGraph();
    this.initFleet(truckCount);
  }

  private initRoadGraph(): void {
    const grid = 5;
    for (let gx = 0; gx < grid; gx++) {
      for (let gy = 0; gy < grid; gy++) {
        const idx = gx * grid + gy;
        this.nodes.push({
          id: `hub_${idx}`,
          name: `Sector-${gx}-${gy}`,
          xKm: gx * 8,
          yKm: gy * 8,
        });
      }
    }

    for (let i = 0; i < this.nodes.length; i++) {
      const next = (i + 1) % this.nodes.length;
      const a = this.nodes[i];
      const b = this.nodes[next];
      const dist = Math.hypot(b.xKm - a.xKm, b.yKm - a.yKm);
      this.edges.push({
        id: `edge_${i}_${next}`,
        fromNodeId: a.id,
        toNodeId: b.id,
        baseDistanceKm: Math.max(1, Math.round(dist * 100) / 100),
        congestionFactor: 1.0,
      });
    }
  }

  private initFleet(truckCount: number): void {
    const zones: SimThermalZone[] = [
      'FROZEN_MINUS_20C',
      'CHILLED_2_TO_8C',
      'AMBIENT_15_TO_25C',
    ];
    const baseTemps: Record<SimThermalZone, number> = {
      FROZEN_MINUS_20C: -21000,
      CHILLED_2_TO_8C: 4500,
      AMBIENT_15_TO_25C: 19500,
    };

    for (let i = 0; i < truckCount; i++) {
      const truckId = `trk_${String(i + 1).padStart(3, '0')}`;
      const startNode = this.nodes[i % this.nodes.length];
      const targetNode = this.nodes[(i + 3) % this.nodes.length];
      const zone = zones[i % zones.length];
      this.trucks.set(truckId, {
        truckId,
        carrierId: `carrier_${(i % 6) + 1}`,
        zone,
        currentNodeId: startNode.id,
        targetNodeId: targetNode.id,
        xKm: startNode.xKm,
        yKm: startNode.yKm,
        speedKmh: 55 + Math.floor(this.rand() * 20),
        cabinTempMilliC: baseTemps[zone],
        compressorFailed: false,
      });
    }
  }

  injectCompressorFault(truckId: string): SimulatedTruckAgent {
    const truck = this.trucks.get(truckId);
    if (!truck) throw new Error('SIM_TRUCK_NOT_FOUND');
    truck.compressorFailed = true;
    return { ...truck };
  }

  stepTicks(steps = 1, ambientTempMilliC = 38000): {
    tick: number;
    stateChecksum: string;
  } {
    for (let s = 0; s < steps; s++) {
      this.tickCount += 1;

      for (const edge of this.edges) {
        const wave = 1 + 0.4 * Math.abs(Math.sin((this.tickCount + edge.baseDistanceKm) * 0.1));
        edge.congestionFactor = Math.round(wave * 1000) / 1000;
      }

      for (const truck of this.trucks.values()) {
        const target =
          this.nodes.find((n) => n.id === truck.targetNodeId) ?? this.nodes[0];
        const dx = target.xKm - truck.xKm;
        const dy = target.yKm - truck.yKm;
        const dist = Math.hypot(dx, dy);
        const stepKm = (truck.speedKmh / 60) / (1 + (this.tickCount % 3) * 0.15);

        if (dist <= stepKm || dist === 0) {
          truck.xKm = target.xKm;
          truck.yKm = target.yKm;
          truck.currentNodeId = target.id;
          const nextIdx = Math.floor(this.rand() * this.nodes.length);
          truck.targetNodeId = this.nodes[nextIdx].id;
        } else {
          truck.xKm = Math.round((truck.xKm + (dx / dist) * stepKm) * 1000) / 1000;
          truck.yKm = Math.round((truck.yKm + (dy / dist) * stepKm) * 1000) / 1000;
        }

        if (truck.compressorFailed) {
          // Newton warming drift per 1-minute tick toward ambient 38C
          const gradient = ambientTempMilliC - truck.cabinTempMilliC;
          truck.cabinTempMilliC += Math.round(gradient * 0.035);
        } else {
          const jitter = Math.round((this.rand() - 0.5) * 120);
          truck.cabinTempMilliC += jitter;
        }
      }
    }

    return {
      tick: this.tickCount,
      stateChecksum: this.computeStateChecksum(),
    };
  }

  computeStateChecksum(): string {
    const canonical = Array.from(this.trucks.values())
      .map(
        (t) =>
          `${t.truckId}:${t.xKm.toFixed(3)}:${t.yKm.toFixed(3)}:${t.cabinTempMilliC}:${t.compressorFailed ? 1 : 0}`
      )
      .join('|');
    return crypto
      .createHash('sha256')
      .update(`tick=${this.tickCount}|${canonical}`, 'utf8')
      .digest('hex');
  }

  selectWinningCarrierBid(bids: CarrierFreightBid[], maxEtaMinutes: number): CarrierFreightBid {
    const eligible = bids.filter((b) => b.estimatedArrivalMinutes <= maxEtaMinutes);
    if (eligible.length === 0) {
      throw new Error('NO_ELIGIBLE_CARRIER_BID_WITHIN_SLA');
    }
    return eligible.sort((a, b) => {
      const scoreA = a.priceHalalas - a.reliabilityBps * 0.5;
      const scoreB = b.priceHalalas - b.reliabilityBps * 0.5;
      return scoreA - scoreB;
    })[0];
  }

  getSnapshot(): {
    tick: number;
    truckCount: number;
    trucks: SimulatedTruckAgent[];
    nodes: RoadNode[];
    stateChecksum: string;
  } {
    return {
      tick: this.tickCount,
      truckCount: this.trucks.size,
      trucks: Array.from(this.trucks.values()).map((t) => ({ ...t })),
      nodes: [...this.nodes],
      stateChecksum: this.computeStateChecksum(),
    };
  }
}
