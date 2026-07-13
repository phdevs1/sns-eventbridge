import { Context, EventBridgeEvent } from 'aws-lambda';
import { Logger } from '@aws-lambda-powertools/logger';
import { Tracer } from '@aws-lambda-powertools/tracer';
import { Metrics, MetricUnit } from '@aws-lambda-powertools/metrics';
import { makeIdempotent, IdempotencyConfig } from '@aws-lambda-powertools/idempotency';
import { DynamoDBPersistenceLayer } from '@aws-lambda-powertools/idempotency/dynamodb';

import { BaseEventDetail } from '../../../lib/events/base';
import { requireEnv } from './env';

/**
 * Factory de consumidor para Lambdas invocadas por EventBridge (rule target).
 *
 * DIFERENCIA con el consumidor de SQS (ver `consumer.ts`):
 *  - EventBridge invoca la Lambda de forma ASÍNCRONA con UN evento por invocación
 *    (no hay lote), así que NO usamos BatchProcessor ni partial batch failures. El
 *    manejo de reintentos/fallos lo da la invocación async de Lambda + la DLQ a nivel
 *    de REGLA (configurada en el stack).
 *  - Igualmente aplicamos IDEMPOTENCIA (EventBridge también entrega at-least-once) y
 *    propagamos el `correlationId` para trazar el flujo.
 */
export interface CreateEventConsumerOptions<T extends BaseEventDetail> {
  readonly serviceName: string;
  readonly handleEvent: (
    detail: T,
    ctx: { event: EventBridgeEvent<string, T>; logger: Logger; metrics: Metrics; tracer: Tracer },
  ) => Promise<void>;
}

export function createEventBridgeConsumer<T extends BaseEventDetail>(
  options: CreateEventConsumerOptions<T>,
): (event: EventBridgeEvent<string, T>, context: Context) => Promise<void> {
  const { serviceName } = options;
  const logger = new Logger({ serviceName });
  const tracer = new Tracer({ serviceName });
  const metrics = new Metrics({ serviceName });

  const persistenceStore = new DynamoDBPersistenceLayer({
    tableName: requireEnv('IDEMPOTENCY_TABLE_NAME'),
  });
  const idempotencyConfig = new IdempotencyConfig({
    eventKeyJmesPath: 'idempotencyKey',
    throwOnNoIdempotencyKey: true,
    useLocalCache: true,
  });

  const idempotentHandle = makeIdempotent(
    (detail: T, ctx: Parameters<typeof options.handleEvent>[1]) => options.handleEvent(detail, ctx),
    { persistenceStore, config: idempotencyConfig },
  );

  return async (event: EventBridgeEvent<string, T>, context: Context): Promise<void> => {
    idempotencyConfig.registerLambdaContext(context);
    const detail = event.detail;

    logger.appendKeys({
      correlationId: detail.correlationId,
      idempotencyKey: detail.idempotencyKey,
      detailType: event['detail-type'],
      eventSource: event.source,
    });
    tracer.putAnnotation('correlationId', detail.correlationId);

    try {
      await idempotentHandle(detail, { event, logger, metrics, tracer });
      metrics.addMetric('EventsProcessed', MetricUnit.Count, 1);
    } catch (error) {
      metrics.addMetric('EventFailures', MetricUnit.Count, 1);
      logger.error('Fallo procesando evento', {
        error: error instanceof Error ? error.message : String(error),
      });
      // Relanzar: la invocación async de Lambda reintenta y, agotados los intentos,
      // el evento va a la DLQ de la REGLA de EventBridge.
      throw error;
    } finally {
      logger.removeKeys(['correlationId', 'idempotencyKey', 'detailType', 'eventSource']);
      metrics.publishStoredMetrics();
    }
  };
}
