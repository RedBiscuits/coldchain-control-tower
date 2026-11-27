import dotenv from 'dotenv';

dotenv.config();

export const config = {
  port: parseInt(process.env.PORT || '4100', 10),
  nodeEnv: process.env.NODE_ENV || 'development',
  amqpUrl: process.env.AMQP_URL || 'amqp://localhost:5672',
  telemetry: {
    defaultExcursionGraceMinutes: parseInt(process.env.EXCURSION_GRACE_MINUTES || '15', 10),
    criticalDeltaMilliCelsius: parseInt(process.env.CRITICAL_DELTA_MILLI_C || '5000', 10),
    mktActivationEnergyKjMol: 83.144,
  },
  routing: {
    roadTortuosityFactor: 1.28,
    safetyRangeReserveRatio: 0.2,
    earthRadiusMeters: 6371000,
  },
};
