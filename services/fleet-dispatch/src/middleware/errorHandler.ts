import { FastifyError, FastifyReply, FastifyRequest } from 'fastify';

export function registerErrorHandler(
  error: FastifyError,
  _request: FastifyRequest,
  reply: FastifyReply
): void {
  const msg = error.message || 'INTERNAL_SERVER_ERROR';

  if (msg.includes('NOT_FOUND')) {
    void reply.code(404).send({ error: msg });
    return;
  }

  if (
    msg.startsWith('NO_ELIGIBLE_') ||
    msg.startsWith('INVALID_') ||
    msg.startsWith('VEHICLE_NOT_IN_FAILURE_STATE') ||
    msg.startsWith('EMPTY_TELEMETRY')
  ) {
    void reply.code(422).send({ error: msg });
    return;
  }

  if (
    msg.startsWith('CONCURRENT_') ||
    msg.startsWith('SHIPMENT_NOT_DISPATCHABLE')
  ) {
    void reply.code(409).send({ error: msg });
    return;
  }

  void reply.code(500).send({ error: msg });
}
