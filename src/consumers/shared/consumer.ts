import { Context, SQSEvent, SQSRecord, SQSBatchResponse } from 'aws-lambda';
import { Logger } from '@aws-lambda-powertools/logger';
import { Tracer } from '@aws-lambda-powertools/tracer';
import { Metrics, MetricUnit } from '@aws-lambda-powertools/metrics';
import {
  BatchProcessor,
  SqsFifoPartialProcessorAsync,
  EventType,
  processPartialResponse,
} from '@aws-lambda-powertools/batch';
import { makeIdempotent, IdempotencyConfig } from '@aws-lambda-powertools/idempotency';
import { DynamoDBPersistenceLayer } from '@aws-lambda-powertools/idempotency/dynamodb';

import { BaseEventDetail } from '../../../lib/events/base';
import { parseSnsSqsRecord } from './sns-message';
import { isTransientError } from '../../../lib/aws/errors';
import { requireEnv } from './env';

/**
 * Metadatos que el factory entrega a la lógica de negocio de cada consumidor.
 */
export interface ConsumerMeta {
  readonly attributes: Record<string, string>;
  readonly wasRawDelivery: boolean;
  readonly logger: Logger;
  readonly metrics: Metrics;
  readonly tracer: Tracer;
}

export interface CreateConsumerOptions<T extends BaseEventDetail> {
  /** Nombre de servicio para logs/tracing/métricas. */
  readonly serviceName: string;
  /** Lógica de negocio idempotente por-mensaje. Lanzar = fallo de ese registro. */
  readonly handleMessage: (payload: T, meta: ConsumerMeta) => Promise<void>;
  /** true para consumidores de colas FIFO (preserva el orden ante fallos parciales). */
  readonly fifo?: boolean;
}

/**
 * Crea un handler de Lambda para SQS con TODAS las prácticas senior enganchadas:
 *
 *  - BATCH PROCESSING con "partial batch failures": si un mensaje del lote falla,
 *    sólo ESE vuelve a la cola (los demás se borran). Requiere
 *    `reportBatchItemFailures: true` en el event source. Sin esto, un fallo
 *    reintenta TODO el lote (duplica trabajo y puede envenenar mensajes sanos).
 *    Doc: Powertools → Batch processing. https://docs.powertools.aws.dev/lambda/typescript/latest/utilities/batch/ [verificar]
 *
 *  - IDEMPOTENCIA (Powertools + DynamoDB): SNS entrega AT-LEAST-ONCE, así que un
 *    mensaje puede llegar >1 vez. La clave es `idempotencyKey` del payload; el
 *    resultado se cachea en DynamoDB con TTL. Duplicados = no-op.
 *    Doc: Powertools → Idempotency. https://docs.powertools.aws.dev/lambda/typescript/latest/utilities/idempotency/ [verificar]
 *
 *  - CORRELACIÓN: se propaga `correlationId` a los logs (appendKeys) y como anotación
 *    de X-Ray, para seguir una orden de punta a punta a través de los saltos async.
 *
 *  - FIFO: usa `SqsFifoPartialProcessorAsync`, que ante un fallo detiene el resto del
 *    grupo de mensajes para NO romper el orden (a diferencia del procesador estándar).
 */
export function createSqsConsumer<T extends BaseEventDetail>(
  options: CreateConsumerOptions<T>,
): (event: SQSEvent, context: Context) => Promise<SQSBatchResponse> {
  const { serviceName } = options;

  // Singletons a nivel de módulo (se crean en el cold start y se reutilizan).
  const logger = new Logger({ serviceName });
  const tracer = new Tracer({ serviceName });
  const metrics = new Metrics({ serviceName });

  const persistenceStore = new DynamoDBPersistenceLayer({
    tableName: requireEnv('IDEMPOTENCY_TABLE_NAME'),
  });
  const idempotencyConfig = new IdempotencyConfig({
    // La clave de idempotencia sale del propio payload de negocio.
    eventKeyJmesPath: 'idempotencyKey',
    // Sin clave no podemos deduplicar de forma segura → fallar (irá a DLQ).
    throwOnNoIdempotencyKey: true,
    // Caché local para cortar duplicados dentro del mismo contenedor sin ir a DDB.
    useLocalCache: true,
  });

  // Envolvemos la lógica de negocio UNA vez. La clave se deriva del 1er argumento.
  const idempotentHandle = makeIdempotent(
    (payload: T, _meta: ConsumerMeta) => options.handleMessage(payload, _meta),
    { persistenceStore, config: idempotencyConfig },
  );

  const processor = options.fifo
    ? new SqsFifoPartialProcessorAsync()
    : new BatchProcessor(EventType.SQS);

  const recordHandler = async (record: SQSRecord): Promise<void> => {
    const { payload, attributes, wasRawDelivery } = parseSnsSqsRecord<T>(record);

    // Correlación en TODOS los logs de este registro.
    logger.appendKeys({
      correlationId: payload.correlationId,
      idempotencyKey: payload.idempotencyKey,
    });
    tracer.putAnnotation('correlationId', payload.correlationId);

    try {
      await idempotentHandle(payload, { attributes, wasRawDelivery, logger, metrics, tracer });
      metrics.addMetric('MessagesProcessed', MetricUnit.Count, 1);
    } catch (error) {
      // Clasificamos para observabilidad; en ambos casos el registro FALLA y SQS lo
      // reintenta hasta maxReceiveCount y luego lo manda a la DLQ (poison message).
      const transient = isTransientError(error);
      metrics.addMetric(transient ? 'TransientFailures' : 'PermanentFailures', MetricUnit.Count, 1);
      logger.error('Fallo procesando mensaje', {
        transient,
        error: error instanceof Error ? error.message : String(error),
      });
      throw error;
    } finally {
      logger.removeKeys(['correlationId', 'idempotencyKey']);
    }
  };

  return async (event: SQSEvent, context: Context): Promise<SQSBatchResponse> => {
    // Deja que la idempotencia respete el tiempo restante de la invocación.
    idempotencyConfig.registerLambdaContext(context);
    try {
      return await processPartialResponse(event, recordHandler, processor);
    } finally {
      // Publica las métricas EMF acumuladas al cerrar la invocación.
      metrics.publishStoredMetrics();
    }
  };
}
