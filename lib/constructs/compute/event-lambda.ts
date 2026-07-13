import { Construct } from 'constructs';
import { Duration, RemovalPolicy } from 'aws-cdk-lib';
import { NodejsFunction } from 'aws-cdk-lib/aws-lambda-nodejs';
import * as kms from 'aws-cdk-lib/aws-kms';
import * as dynamodb from 'aws-cdk-lib/aws-dynamodb';
import * as logs from 'aws-cdk-lib/aws-logs';

import { LAMBDA_DEFAULTS } from './lambda-defaults';

/**
 * EventLambda: Lambda pensada para ser TARGET de una regla de EventBridge o de una
 * schedule (invocación asíncrona/push), a diferencia de `ConsumerFunction` que se
 * engancha a una cola SQS. Comparte `LAMBDA_DEFAULTS` (node22/arm64/esbuild/tracing) y
 * mínimo privilegio; la idempotencia es opcional (una schedule no la necesita).
 */
export interface EventLambdaProps {
  readonly entry: string;
  readonly serviceName: string;
  readonly metricsNamespace: string;
  readonly removalPolicy: RemovalPolicy;
  readonly encryptionKey: kms.IKey;
  /** Si se pasa, se inyecta IDEMPOTENCY_TABLE_NAME y se conceden permisos mínimos. */
  readonly idempotencyTable?: dynamodb.ITable;
  readonly timeout?: Duration;
  readonly memorySize?: number;
}

export class EventLambda extends Construct {
  public readonly function: NodejsFunction;

  constructor(scope: Construct, id: string, props: EventLambdaProps) {
    super(scope, id);

    const logGroup = new logs.LogGroup(this, 'Logs', {
      retention: logs.RetentionDays.TWO_WEEKS,
      removalPolicy: props.removalPolicy,
    });

    this.function = new NodejsFunction(this, 'Fn', {
      ...LAMBDA_DEFAULTS,
      entry: props.entry,
      logGroup,
      // Override opcional de memoria/timeout (p.ej. el reporte diario podría necesitar más).
      ...(props.memorySize ? { memorySize: props.memorySize } : {}),
      ...(props.timeout ? { timeout: props.timeout } : {}),
      environment: {
        POWERTOOLS_SERVICE_NAME: props.serviceName,
        POWERTOOLS_METRICS_NAMESPACE: props.metricsNamespace,
        POWERTOOLS_LOGGER_LOG_LEVEL: 'INFO',
        POWERTOOLS_LOGGER_SAMPLE_RATE: '0.1',
        ...(props.idempotencyTable
          ? { IDEMPOTENCY_TABLE_NAME: props.idempotencyTable.tableName }
          : {}),
      },
    });

    if (props.idempotencyTable) {
      // Sólo las 4 acciones que usa Powertools Idempotency (sin comodines).
      props.idempotencyTable.grant(
        this.function,
        'dynamodb:GetItem',
        'dynamodb:PutItem',
        'dynamodb:UpdateItem',
        'dynamodb:DeleteItem',
      );
      // KMS mínimo para leer/escribir la tabla cifrada.
      props.encryptionKey.grantDecrypt(this.function);
      props.encryptionKey.grant(this.function, 'kms:GenerateDataKey');
    }
  }
}
