import { Construct } from 'constructs';
import { Duration, RemovalPolicy } from 'aws-cdk-lib';
import * as sqs from 'aws-cdk-lib/aws-sqs';
import * as kms from 'aws-cdk-lib/aws-kms';

/**
 * ConsumerQueue: una cola SQS de trabajo + su DLQ dedicada, con redrive policy.
 *
 * POR QUÉ una DLQ POR CONSUMIDOR (y no una compartida): aísla los "poison messages"
 * de cada consumidor, permite alarmar y reprocesar por dominio, y evita que el
 * mensaje venenoso de un consumidor tape la señal de otro.
 *
 * La "redrive policy" es justamente el bloque `deadLetterQueue` de la cola de trabajo
 * (maxReceiveCount): tras N recepciones fallidas, SQS mueve el mensaje a la DLQ.
 *
 * Seguridad aplicada (satisface cdk-nag AwsSolutions-SQS2/3/4):
 *  - SSE-KMS con la CMK compartida (cifrado en reposo con clave propia).
 *  - enforceSSL: deniega el acceso no-TLS (cifrado en tránsito).
 * Doc: SQS Developer Guide → "dead-letter queues" y "redrive policy".
 * https://docs.aws.amazon.com/AWSSimpleQueueService/latest/SQSDeveloperGuide/sqs-dead-letter-queues.html [verificar]
 */
export interface ConsumerQueueProps {
  /** Nombre base (sin sufijo `.fifo`, que se añade solo si `fifo`). */
  readonly queueName: string;
  readonly encryptionKey: kms.IKey;
  readonly removalPolicy: RemovalPolicy;
  /** Nº de recepciones fallidas antes de mandar a la DLQ. Por defecto 3. */
  readonly maxReceiveCount?: number;
  /**
   * Visibility timeout. Regla práctica: ≥ 6× el timeout de la Lambda, para no
   * re-entregar un mensaje que aún se está procesando. Por defecto 180s (Lambda 30s).
   */
  readonly visibilityTimeout?: Duration;
  readonly fifo?: boolean;
  readonly contentBasedDeduplication?: boolean;
}

export class ConsumerQueue extends Construct {
  public readonly queue: sqs.Queue;
  public readonly deadLetterQueue: sqs.Queue;

  constructor(scope: Construct, id: string, props: ConsumerQueueProps) {
    super(scope, id);

    const suffix = props.fifo ? '.fifo' : '';
    const commonProps = {
      encryption: sqs.QueueEncryption.KMS,
      // OJO: en SQS la prop es `encryptionMasterKey` (en DynamoDB es `encryptionKey`).
      encryptionMasterKey: props.encryptionKey,
      enforceSSL: true,
      fifo: props.fifo,
      // contentBasedDeduplication sólo es válido en colas FIFO.
      contentBasedDeduplication: props.fifo ? props.contentBasedDeduplication : undefined,
      removalPolicy: props.removalPolicy,
    } satisfies Partial<sqs.QueueProps>;

    this.deadLetterQueue = new sqs.Queue(this, 'Dlq', {
      ...commonProps,
      queueName: `${props.queueName}-dlq${suffix}`,
      // Los poison messages se retienen el máximo (14 días) para dar tiempo a
      // diagnosticarlos y hacer redrive.
      retentionPeriod: Duration.days(14),
    });

    this.queue = new sqs.Queue(this, 'Queue', {
      ...commonProps,
      queueName: `${props.queueName}${suffix}`,
      visibilityTimeout: props.visibilityTimeout ?? Duration.seconds(180),
      deadLetterQueue: {
        queue: this.deadLetterQueue,
        maxReceiveCount: props.maxReceiveCount ?? 3,
      },
    });
  }
}
