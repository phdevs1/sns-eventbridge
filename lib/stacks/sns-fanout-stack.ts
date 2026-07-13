import * as path from 'path';
import { Stack, StackProps, RemovalPolicy, CfnOutput, Tags } from 'aws-cdk-lib';
import { Construct } from 'constructs';
import * as sns from 'aws-cdk-lib/aws-sns';
import { SqsSubscription } from 'aws-cdk-lib/aws-sns-subscriptions';
import * as iam from 'aws-cdk-lib/aws-iam';
import * as kms from 'aws-cdk-lib/aws-kms';
import * as dynamodb from 'aws-cdk-lib/aws-dynamodb';
import type * as sqs from 'aws-cdk-lib/aws-sqs';
import type * as lambda from 'aws-cdk-lib/aws-lambda';

import {
  OrderFlowEnv,
  resourceName,
  resolveRemovalPolicy,
  METRICS_NAMESPACE,
} from '../../config/environment';
import {
  MessageAttribute,
  OrderTier,
  HIGH_VALUE_ORDER_THRESHOLD,
} from '../../lib/events/order-events';
import { ConsumerQueue } from '../constructs/messaging/consumer-queue';
import { ConsumerFunction } from '../constructs/messaging/consumer-function';

export interface SnsFanoutStackProps extends StackProps {
  readonly orderflowEnv: OrderFlowEnv;
  /** CMK compartida de la FoundationStack (referencia directa, mismo App). */
  readonly encryptionKey: kms.IKey;
  /** Tabla de idempotencia compartida. */
  readonly idempotencyTable: dynamodb.ITable;
}

/**
 * SnsFanoutStack: pipeline SNS aislado (Fase 1).
 *
 * Demuestra la fortaleza de SNS: FAN-OUT push de un evento a muchos consumidores a la
 * vez, con filtrado en el broker. Un topic Standard `OrderPlaced` abre en abanico a 4
 * colas SQS y un topic FIFO `OrderStatusChanged` alimenta un consumidor ordenado.
 */
export class SnsFanoutStack extends Stack {
  public readonly orderTopic: sns.Topic;
  public readonly orderStatusTopic: sns.Topic;
  /** DLQs de todos los consumidores (para alarmas en la ObservabilityStack). */
  public readonly deadLetterQueues: sqs.IQueue[] = [];
  /** Lambdas consumidoras (para alarmas de errores/throttles). */
  public readonly consumerFunctions: lambda.IFunction[] = [];

  constructor(scope: Construct, id: string, props: SnsFanoutStackProps) {
    super(scope, id, props);
    const { orderflowEnv, encryptionKey, idempotencyTable } = props;
    const removalPolicy = resolveRemovalPolicy(orderflowEnv);
    Tags.of(this).add('Component', 'sns-fanout');

    /**
     * GOTCHA de cifrado SNS→SQS: como las colas están cifradas con la CMK compartida,
     * el principal de servicio de SNS necesita poder usar la clave para entregar
     * (GenerateDataKey/Decrypt). Sin esto, la entrega falla silenciosamente. Como la
     * clave vive en FoundationStack, este grant añade un statement a SU key policy.
     * Mínimo privilegio: concedemos SÓLO Decrypt y GenerateDataKey (no todo el CRUD de
     * KMS). Mejora futura posible: acotar aún más con una condición `kms:ViaService`
     * a que la llamada provenga de SNS/SQS en esta región (aquí no se aplica todavía).
     * Doc: SNS Developer Guide → "Enable compatibility between event sources and
     * encrypted topics/queues" (kms key policy para el service principal).
     */
    encryptionKey.grant(
      new iam.ServicePrincipal('sns.amazonaws.com'),
      'kms:Decrypt',
      'kms:GenerateDataKey*',
    );

    // ───────────────────────── Topic Standard (fan-out) ─────────────────────────
    this.orderTopic = new sns.Topic(this, 'OrderTopic', {
      topicName: resourceName(orderflowEnv, 'order-placed'),
      masterKey: encryptionKey, // SSE-KMS en reposo
      enforceSSL: true, // deniega publicaciones no-TLS
    });

    // Cola INVENTARIO: sin filtro, modo SOBRE (rawMessageDelivery=false).
    const inventory = this.addConsumer('Inventory', 'inventory', {
      orderflowEnv,
      encryptionKey,
      idempotencyTable,
      removalPolicy,
      serviceName: 'inventory-consumer',
    });
    this.orderTopic.addSubscription(
      new SqsSubscription(inventory.queue, { rawMessageDelivery: false }),
    );

    // Cola ANALYTICS: sin filtro, RAW delivery (contraste con inventario).
    const analytics = this.addConsumer('Analytics', 'analytics', {
      orderflowEnv,
      encryptionKey,
      idempotencyTable,
      removalPolicy,
      serviceName: 'analytics-consumer',
    });
    this.orderTopic.addSubscription(
      new SqsSubscription(analytics.queue, { rawMessageDelivery: true }),
    );

    // Cola FULFILLMENT: filtro por ATRIBUTO (tier = premium).
    const fulfillment = this.addConsumer('Fulfillment', 'fulfillment', {
      orderflowEnv,
      encryptionKey,
      idempotencyTable,
      removalPolicy,
      serviceName: 'fulfillment-consumer',
    });
    this.orderTopic.addSubscription(
      new SqsSubscription(fulfillment.queue, {
        rawMessageDelivery: true,
        filterPolicy: {
          [MessageAttribute.Tier]: sns.SubscriptionFilter.stringFilter({
            allowlist: [OrderTier.Premium],
          }),
        },
      }),
    );

    // Cola AUDITORÍA: filtro por PAYLOAD/MessageBody (amount >= umbral).
    const audit = this.addConsumer('Audit', 'audit', {
      orderflowEnv,
      encryptionKey,
      idempotencyTable,
      removalPolicy,
      serviceName: 'audit-consumer',
    });
    this.orderTopic.addSubscription(
      new SqsSubscription(audit.queue, {
        rawMessageDelivery: true,
        filterPolicyWithMessageBody: {
          amount: sns.FilterOrPolicy.filter(
            sns.SubscriptionFilter.numericFilter({
              greaterThanOrEqualTo: HIGH_VALUE_ORDER_THRESHOLD,
            }),
          ),
        },
      }),
    );

    // ───────────────────────── Topic FIFO (orden importa) ─────────────────────────
    this.orderStatusTopic = new sns.Topic(this, 'OrderStatusTopic', {
      topicName: `${resourceName(orderflowEnv, 'order-status')}.fifo`,
      fifo: true,
      // Dedup por hash del cuerpo: si se republica el mismo estado, SNS lo ignora
      // dentro de la ventana de 5 min. Alternativa: MessageDeduplicationId explícito.
      contentBasedDeduplication: true,
      masterKey: encryptionKey,
      enforceSSL: true,
    });

    const orderStatus = this.addConsumer('OrderStatus', 'order-status', {
      orderflowEnv,
      encryptionKey,
      idempotencyTable,
      removalPolicy,
      serviceName: 'order-status-consumer',
      fifo: true,
    });
    this.orderStatusTopic.addSubscription(
      new SqsSubscription(orderStatus.queue, { rawMessageDelivery: true }),
    );

    // ───────────────────────── Outputs ─────────────────────────
    new CfnOutput(this, 'OrderTopicArn', {
      value: this.orderTopic.topicArn,
      exportName: `${id}-OrderTopicArn`,
    });
    new CfnOutput(this, 'OrderStatusTopicArn', {
      value: this.orderStatusTopic.topicArn,
      exportName: `${id}-OrderStatusTopicArn`,
    });
  }

  /** Crea cola+DLQ y su Lambda consumidora, y devuelve la cola para suscribirla. */
  private addConsumer(
    id: string,
    baseName: string,
    opts: {
      orderflowEnv: OrderFlowEnv;
      encryptionKey: kms.IKey;
      idempotencyTable: dynamodb.ITable;
      removalPolicy: RemovalPolicy;
      serviceName: string;
      fifo?: boolean;
    },
  ): ConsumerQueue {
    const cq = new ConsumerQueue(this, `${id}Queue`, {
      queueName: resourceName(opts.orderflowEnv, baseName),
      encryptionKey: opts.encryptionKey,
      removalPolicy: opts.removalPolicy,
      fifo: opts.fifo,
      contentBasedDeduplication: opts.fifo,
    });

    const fn = new ConsumerFunction(this, `${id}Fn`, {
      entry: path.join(__dirname, '..', '..', 'src', 'consumers', `${baseName}.ts`),
      serviceName: opts.serviceName,
      metricsNamespace: METRICS_NAMESPACE,
      queue: cq.queue,
      encryptionKey: opts.encryptionKey,
      idempotencyTable: opts.idempotencyTable,
      removalPolicy: opts.removalPolicy,
    });

    // Registrar para la observabilidad centralizada (Fase 4).
    this.deadLetterQueues.push(cq.deadLetterQueue);
    this.consumerFunctions.push(fn.function);

    return cq;
  }
}
