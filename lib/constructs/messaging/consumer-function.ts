import { Construct } from 'constructs';
import { RemovalPolicy } from 'aws-cdk-lib';
import { NodejsFunction } from 'aws-cdk-lib/aws-lambda-nodejs';
import { SqsEventSource } from 'aws-cdk-lib/aws-lambda-event-sources';
import * as sqs from 'aws-cdk-lib/aws-sqs';
import * as kms from 'aws-cdk-lib/aws-kms';
import * as dynamodb from 'aws-cdk-lib/aws-dynamodb';
import * as logs from 'aws-cdk-lib/aws-logs';

import { LAMBDA_DEFAULTS } from '../compute/lambda-defaults';

/**
 * ConsumerFunction: una Lambda consumidora de SQS con TODAS las convenciones del
 * proyecto, para no repetirlas en cada consumidor (DRY + coherencia). El runtime y el
 * bundling salen de `LAMBDA_DEFAULTS` (compartidos con EventLambda).
 *
 * Específico de este construct:
 *  - Event source con `reportBatchItemFailures: true` → partial batch failures.
 *  - LogGroup explícito con retención (evita el custom resource de `logRetention`, que
 *    mete IAM extra que cdk-nag marcaría).
 *  - Grants de MÍNIMO PRIVILEGIO: sólo consumir de SU cola, leer/escribir la tabla de
 *    idempotencia y usar la CMK (para descifrar mensajes SQS y la tabla).
 */
export interface ConsumerFunctionProps {
  /** Ruta al archivo del handler (p.ej. src/consumers/inventory.ts). */
  readonly entry: string;
  readonly serviceName: string;
  readonly metricsNamespace: string;
  readonly queue: sqs.IQueue;
  readonly encryptionKey: kms.IKey;
  readonly idempotencyTable: dynamodb.ITable;
  readonly removalPolicy: RemovalPolicy;
  /** Tamaño de lote. Por defecto 10. */
  readonly batchSize?: number;
  /** Concurrencia máxima del event source (útil para proteger dependencias aguas abajo). */
  readonly maxConcurrency?: number;
}

export class ConsumerFunction extends Construct {
  public readonly function: NodejsFunction;

  constructor(scope: Construct, id: string, props: ConsumerFunctionProps) {
    super(scope, id);

    const logGroup = new logs.LogGroup(this, 'Logs', {
      retention: logs.RetentionDays.TWO_WEEKS,
      removalPolicy: props.removalPolicy,
    });

    this.function = new NodejsFunction(this, 'Fn', {
      ...LAMBDA_DEFAULTS,
      entry: props.entry,
      logGroup,
      environment: {
        IDEMPOTENCY_TABLE_NAME: props.idempotencyTable.tableName,
        POWERTOOLS_SERVICE_NAME: props.serviceName,
        POWERTOOLS_METRICS_NAMESPACE: props.metricsNamespace,
        POWERTOOLS_LOGGER_LOG_LEVEL: 'INFO',
        // Muestra el 10% de invocaciones con logs de DEBUG para diagnóstico sin ruido.
        POWERTOOLS_LOGGER_SAMPLE_RATE: '0.1',
      },
    });

    this.function.addEventSource(
      new SqsEventSource(props.queue, {
        batchSize: props.batchSize ?? 10,
        // Imprescindible para el patrón de fallos parciales del factory de consumidor.
        reportBatchItemFailures: true,
        ...(props.maxConcurrency ? { maxConcurrency: props.maxConcurrency } : {}),
      }),
    );

    // Mínimo privilegio (evitamos los helpers "gordos" que meten comodines):
    // - Consumo de SU cola (grantConsumeMessages añade también kms:Decrypt del queue).
    props.queue.grantConsumeMessages(this.function);
    // - DynamoDB: SÓLO las 4 acciones que usa Powertools Idempotency. NO usamos
    //   grantReadWriteData porque, al ser la tabla CMK-cifrada, añade además
    //   kms:ReEncrypt*/GenerateDataKey* (comodines de acción) que no necesitamos.
    props.idempotencyTable.grant(
      this.function,
      'dynamodb:GetItem',
      'dynamodb:PutItem',
      'dynamodb:UpdateItem',
      'dynamodb:DeleteItem',
    );
    // - KMS explícito y sin comodines: Decrypt (leer SQS/DDB) + GenerateDataKey exacto
    //   (escribir en la tabla cifrada).
    props.encryptionKey.grantDecrypt(this.function);
    props.encryptionKey.grant(this.function, 'kms:GenerateDataKey');
  }
}
