import { describe, it, expect, beforeEach } from 'vitest';
import { resetDatabaseAndSeed } from '../src/db';
import { ColdChainMonitorService } from '../src/services/ColdChainMonitorService';

describe('ColdChainMonitorService — Arrhenius MKT & Thermal Excursion Lifecycle', () => {
  let monitor: ColdChainMonitorService;

  beforeEach(async () => {
    const db = await resetDatabaseAndSeed();
    monitor = new ColdChainMonitorService(db);
  });

  it('calculates Arrhenius Mean Kinetic Temperature (MKT) higher than arithmetic mean on thermal spikes', () => {
    const uniformSeries = [4000, 4000, 4000, 4000];
    expect(ColdChainMonitorService.calculateMeanKineticTemperatureMilliC(uniformSeries)).toBe(4000);

    const spikedSeries = [4000, 4000, 4000, 22000];
    const arithmeticMean = (4000 + 4000 + 4000 + 22000) / 4; // 8500
    const mkt = ColdChainMonitorService.calculateMeanKineticTemperatureMilliC(spikedSeries);

    expect(mkt).toBeGreaterThan(arithmeticMean);
  });

  it('opens a WARNING excursion on minor breach and resolves it when temperature normalizes', async () => {
    const breach = await monitor.ingestTelemetry({
      vehicleId: 'veh_chilled_01',
      sensorId: 'sens_chilled_front',
      tempMilliC: 10500, // +10.5C (2.5C above 8.0C upper bound -> WARNING)
      latitude: 24.7250,
      longitude: 46.6900,
    });

    expect(breach.excursion).not.toBeNull();
    expect(breach.excursion?.severity).toBe('WARNING');
    expect(breach.vehicleStatus).toBe('AVAILABLE');

    const recovery = await monitor.ingestTelemetry({
      vehicleId: 'veh_chilled_01',
      sensorId: 'sens_chilled_front',
      tempMilliC: 5000, // +5.0C nominal
      latitude: 24.7300,
      longitude: 46.6950,
    });

    expect(recovery.excursion).toBeNull();
    expect(recovery.resolvedExcursionCount).toBe(1);
  });

  it('quarantines vehicle on CRITICAL thermal excursion (>= 5C outside zone bounds)', async () => {
    const critical = await monitor.ingestTelemetry({
      vehicleId: 'veh_cryo_01',
      sensorId: 'sens_cryo_core',
      tempMilliC: -11500, // -11.5C (6.5C warmer than -18.0C max bound -> CRITICAL)
      latitude: 24.7160,
      longitude: 46.6780,
    });

    expect(critical.excursion).not.toBeNull();
    expect(critical.excursion?.severity).toBe('CRITICAL');
    expect(critical.vehicleStatus).toBe('QUARANTINED_THERMAL');

    const mktReport = await monitor.getVehicleMktReport('veh_cryo_01');
    expect(mktReport.sampleCount).toBe(1);
    expect(mktReport.mktMilliC).toBe(-11500);
  });
});
