# Cold-Chain Fleet Telemetry & Geo-Spatial Dispatch Engine

A self-contained Node.js 20+ and TypeScript 5.6 backend service for pharmaceutical & bio-logistics cold-chain telemetry monitoring, Arrhenius Mean Kinetic Temperature (MKT) stability evaluation, Haversine geo-spatial vehicle scoring, and automated emergency re-dispatch.

Runs self-contained without Docker using `@electric-sql/pglite`, `@onify/fake-amqplib`, `ioredis-mock`, and `fastify`.

## Repository Structure

- `src/config/env.ts` — Runtime configuration (milli-Celsius excursion thresholds, Arrhenius activation energy `83.144 kJ/mol`, road tortuosity `1.28`, `20%` fuel safety reserve).
- `src/types/domain.ts` — Domain models and thermal regime bounds (`FROZEN_MINUS_20C`, `CHILLED_2_TO_8C`, `AMBIENT_15_TO_25C`).
- `src/db/index.ts` — Embedded PGlite relational schema (`depots`, `vehicles`, `shipments`, `telemetry_readings`, `temperature_excursions`, `outbox_events`) and seed data (`depot_riyadh_hub`, `depot_jeddah_port`, `depot_dammam_east`).
- `src/services/GeoRoutingEngine.ts` — Haversine great-circle distance, road-tortuosity distance, compass bearing, geofence containment, multi-constraint candidate vehicle scoring, and priority-weighted multi-stop sequencing.
- `src/services/ColdChainMonitorService.ts` — Integer milli-Celsius telemetry ingestion, Arrhenius Mean Kinetic Temperature (MKT) computation, `WARNING` vs. `CRITICAL` thermal excursion lifecycle, and automatic `QUARANTINED_THERMAL` lockdown.
- `src/services/DispatchService.ts` — Optimistic-locked (`version`) vehicle payload/volume reservation, automated vehicle dispatch, emergency thermal failure re-dispatch, and transactional outbox event emission.
- `src/locking/redisCoordinator.ts` — Redis (`ioredis-mock`) exclusive dispatch locks, vehicle sensor heartbeats, consumer message deduplication, and per-depot operational counters.
- `src/messaging/amqpClient.ts` — AMQP 0.9.1 topic exchange (`logistics.events`), dead-letter exchange (`logistics.dlx`), and queue bindings (`logistics.dispatch.q`, `logistics.coldchain.q`, `logistics.dlq`).
- `src/utils/canonicalJson.ts` — Deterministic recursive key-sorted JSON serializer and SHA-256 / HMAC-SHA256 helpers.
- `src/api/` — Fastify REST routes (`depots.routes.ts`, `fleet.routes.ts`, `dispatch.routes.ts`).

## Commands

```bash
npm run lint
npm run typecheck
npm run build
npm test
```
