import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import type amqplib from 'amqplib';
import { FastifyInstance } from 'fastify';
import { resetDatabaseAndSeed } from '../src/db';
import { buildApp } from '../src/server';
import { RedisCoordinator, resetRedisClient } from '../src/locking/redisCoordinator';
import {
  assertLogisticsTopology,
  createAmqpConnection,
  LOGISTICS_TOPOLOGY,
} from '../src/messaging/amqpClient';
import { canonicalJson, hmacSha256Hex, sha256Hex } from '../src/utils/canonicalJson';

describe('Infrastructure Primitives — Redis Coordinator, AMQP Topology, Canonical Crypto & Depots API', () => {
  let app: FastifyInstance;

  beforeEach(async () => {
    await resetDatabaseAndSeed();
    await resetRedisClient();
    const ctx = await buildApp();
    app = ctx.app;
  });

  afterEach(async () => {
    await app.close();
  });

  it('produces identical canonical JSON and SHA-256 digests regardless of object key insertion order', () => {
    const objA = { b: 2, a: 1, nested: { z: 'last', m: 'first' } };
    const objB = { nested: { m: 'first', z: 'last' }, a: 1, b: 2 };

    expect(canonicalJson(objA)).toBe(canonicalJson(objB));
    expect(sha256Hex(canonicalJson(objA))).toBe(sha256Hex(canonicalJson(objB)));
    expect(hmacSha256Hex('signing-key-01', canonicalJson(objA))).toHaveLength(64);
  });

  it('enforces exclusive dispatch lock acquisition, owner-verified release, and message deduplication in Redis', async () => {
    const coordinator = new RedisCoordinator();

    const firstAcquire = await coordinator.acquireDispatchLock('veh_cryo_01', 'worker_a', 5000);
    const secondAcquire = await coordinator.acquireDispatchLock('veh_cryo_01', 'worker_b', 5000);
    expect(firstAcquire).toBe(true);
    expect(secondAcquire).toBe(false);

    const wrongOwnerRelease = await coordinator.releaseDispatchLock('veh_cryo_01', 'worker_b');
    expect(wrongOwnerRelease).toBe(false);

    const validRelease = await coordinator.releaseDispatchLock('veh_cryo_01', 'worker_a');
    expect(validRelease).toBe(true);

    expect(await coordinator.markMessageProcessedOnce('evt_1001')).toBe(true);
    expect(await coordinator.markMessageProcessedOnce('evt_1001')).toBe(false);
  });

  it('tracks vehicle heartbeats and per-depot metrics in Redis', async () => {
    const coordinator = new RedisCoordinator();
    const ts = '2026-11-15T12:00:00.000Z';

    await coordinator.recordVehicleHeartbeat('veh_chilled_01', ts);
    expect(await coordinator.getVehicleHeartbeat('veh_chilled_01')).toBe(ts);

    await coordinator.incrementDepotMetric('depot_riyadh_hub', 'dispatched_count', 2);
    await coordinator.incrementDepotMetric('depot_riyadh_hub', 'dispatched_count', 1);
    expect(await coordinator.getDepotMetric('depot_riyadh_hub', 'dispatched_count')).toBe(3);
  });

  it('asserts logistics AMQP topic exchange, queues, and dead-letter bindings and routes messages', async () => {
    const conn = await createAmqpConnection();
    const channel = await conn.createChannel();
    await assertLogisticsTopology(channel);

    const payload = Buffer.from(JSON.stringify({ shipmentId: 'shp_1', event: 'DISPATCHED' }));
    channel.publish(LOGISTICS_TOPOLOGY.eventsExchange, 'shipment.dispatched', payload, {
      messageId: 'msg_01',
    });

    const msg = await new Promise<amqplib.ConsumeMessage>((resolve) => {
      void channel.consume(
        LOGISTICS_TOPOLOGY.dispatchQueue,
        (m: amqplib.ConsumeMessage | null) => {
          if (m) {
            channel.ack(m);
            resolve(m);
          }
        }
      );
    });

    expect(JSON.parse(msg.content.toString()).shipmentId).toBe('shp_1');
    await channel.close();
    await conn.close();
  });

  it('serves depot fleet summaries and geofence containment checks via Fastify endpoints', async () => {
    const depotsRes = await app.inject({
      method: 'GET',
      url: '/api/v1/depots',
    });
    expect(depotsRes.statusCode).toBe(200);
    const depotsBody = JSON.parse(depotsRes.body) as { depots: Array<{ id: string }> };
    expect(depotsBody.depots).toHaveLength(3);

    const summaryRes = await app.inject({
      method: 'GET',
      url: '/api/v1/depots/depot_riyadh_hub/fleet-summary',
    });
    expect(summaryRes.statusCode).toBe(200);
    const summaryBody = JSON.parse(summaryRes.body) as {
      vehicleCount: number;
      capacitySummary: { totalMaxPayloadKg: number };
    };
    expect(summaryBody.vehicleCount).toBe(3);
    expect(summaryBody.capacitySummary.totalMaxPayloadKg).toBe(7800);

    const geoInsideRes = await app.inject({
      method: 'POST',
      url: '/api/v1/depots/depot_riyadh_hub/geofence-check',
      payload: { latitude: 24.7150, longitude: 46.6760 },
    });
    expect(geoInsideRes.statusCode).toBe(200);
    expect(JSON.parse(geoInsideRes.body).insideGeofence).toBe(true);
  });
});
