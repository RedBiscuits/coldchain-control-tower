export type SimThermalZone = 'FROZEN_MINUS_20C' | 'CHILLED_2_TO_8C' | 'AMBIENT_15_TO_25C';

export interface RoadNode {
  readonly id: string;
  readonly name: string;
  readonly xKm: number;
  readonly yKm: number;
}

export interface RoadEdge {
  readonly id: string;
  readonly fromNodeId: string;
  readonly toNodeId: string;
  readonly baseDistanceKm: number;
  congestionFactor: number;
}

export interface SimulatedTruckAgent {
  readonly truckId: string;
  readonly carrierId: string;
  readonly zone: SimThermalZone;
  currentNodeId: string;
  targetNodeId: string;
  xKm: number;
  yKm: number;
  speedKmh: number;
  cabinTempMilliC: number;
  compressorFailed: boolean;
}

export interface CarrierFreightBid {
  readonly bidId: string;
  readonly carrierId: string;
  readonly truckId: string;
  readonly priceHalalas: number;
  readonly estimatedArrivalMinutes: number;
  readonly reliabilityBps: number;
}
