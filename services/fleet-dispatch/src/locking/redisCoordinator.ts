import RedisMock from 'ioredis-mock';
import type Redis from 'ioredis';

let redisInstance: Redis | null = null;

export function getRedisClient(): Redis {
  if (!redisInstance) {
    redisInstance = new RedisMock() as unknown as Redis;
  }
  return redisInstance;
}

export async function resetRedisClient(): Promise<void> {
  const client = getRedisClient();
  await client.flushall();
}

export class RedisCoordinator {
  constructor(private readonly redis: Redis = getRedisClient()) {}

  async acquireDispatchLock(resourceKey: string, ownerId: string, ttlMs: number): Promise<boolean> {
    const key = `lock:dispatch:${resourceKey}`;
    const res = await this.redis.set(key, ownerId, 'PX', ttlMs, 'NX');
    return res === 'OK';
  }

  async releaseDispatchLock(resourceKey: string, ownerId: string): Promise<boolean> {
    const key = `lock:dispatch:${resourceKey}`;
    const current = await this.redis.get(key);
    if (current !== ownerId) {
      return false;
    }
    await this.redis.del(key);
    return true;
  }

  async recordVehicleHeartbeat(vehicleId: string, recordedAtIso: string): Promise<void> {
    await this.redis.set(`heartbeat:vehicle:${vehicleId}`, recordedAtIso);
  }

  async getVehicleHeartbeat(vehicleId: string): Promise<string | null> {
    return this.redis.get(`heartbeat:vehicle:${vehicleId}`);
  }

  async markMessageProcessedOnce(messageId: string, ttlSeconds = 86400): Promise<boolean> {
    const res = await this.redis.set(`dedup:msg:${messageId}`, '1', 'EX', ttlSeconds, 'NX');
    return res === 'OK';
  }

  async incrementDepotMetric(depotId: string, metric: string, delta = 1): Promise<number> {
    return this.redis.incrby(`depot:${depotId}:${metric}`, delta);
  }

  async getDepotMetric(depotId: string, metric: string): Promise<number> {
    const val = await this.redis.get(`depot:${depotId}:${metric}`);
    return val ? parseInt(val, 10) : 0;
  }
}
