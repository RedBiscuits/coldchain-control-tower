import type amqplib from 'amqplib';
import * as fakeAmqplib from '@onify/fake-amqplib';
import { config } from '../config/env';

export const LOGISTICS_TOPOLOGY = {
  eventsExchange: 'logistics.events',
  dlxExchange: 'logistics.dlx',
  dispatchQueue: 'logistics.dispatch.q',
  coldChainQueue: 'logistics.coldchain.q',
  deadLetterQueue: 'logistics.dlq',
  deadLetterRoutingKey: 'logistics.dead',
} as const;

export async function createAmqpConnection(
  url: string = config.amqpUrl
): Promise<amqplib.ChannelModel> {
  const connectFn = (
    fakeAmqplib as unknown as { connect: (u: string) => Promise<amqplib.ChannelModel> }
  ).connect;
  return connectFn(url);
}

export async function assertLogisticsTopology(
  channel: amqplib.Channel
): Promise<void> {
  await channel.assertExchange(LOGISTICS_TOPOLOGY.dlxExchange, 'direct', { durable: true });
  await channel.assertExchange(LOGISTICS_TOPOLOGY.eventsExchange, 'topic', { durable: true });

  await channel.assertQueue(LOGISTICS_TOPOLOGY.deadLetterQueue, { durable: true });
  await channel.bindQueue(
    LOGISTICS_TOPOLOGY.deadLetterQueue,
    LOGISTICS_TOPOLOGY.dlxExchange,
    LOGISTICS_TOPOLOGY.deadLetterRoutingKey
  );

  await channel.assertQueue(LOGISTICS_TOPOLOGY.dispatchQueue, {
    durable: true,
    arguments: {
      'x-dead-letter-exchange': LOGISTICS_TOPOLOGY.dlxExchange,
      'x-dead-letter-routing-key': LOGISTICS_TOPOLOGY.deadLetterRoutingKey,
    },
  });
  await channel.bindQueue(
    LOGISTICS_TOPOLOGY.dispatchQueue,
    LOGISTICS_TOPOLOGY.eventsExchange,
    'shipment.*'
  );
  await channel.bindQueue(
    LOGISTICS_TOPOLOGY.dispatchQueue,
    LOGISTICS_TOPOLOGY.eventsExchange,
    'tour.*'
  );

  await channel.assertQueue(LOGISTICS_TOPOLOGY.coldChainQueue, {
    durable: true,
    arguments: {
      'x-dead-letter-exchange': LOGISTICS_TOPOLOGY.dlxExchange,
      'x-dead-letter-routing-key': LOGISTICS_TOPOLOGY.deadLetterRoutingKey,
    },
  });
  await channel.bindQueue(
    LOGISTICS_TOPOLOGY.coldChainQueue,
    LOGISTICS_TOPOLOGY.eventsExchange,
    'vehicle.*'
  );
  await channel.bindQueue(
    LOGISTICS_TOPOLOGY.coldChainQueue,
    LOGISTICS_TOPOLOGY.eventsExchange,
    'excursion.*'
  );
}
