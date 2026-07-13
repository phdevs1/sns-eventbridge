import * as path from 'path';
import { Stack, StackProps, Duration, CfnOutput, Tags } from 'aws-cdk-lib';
import { Construct } from 'constructs';
import * as events from 'aws-cdk-lib/aws-events';
import * as targets from 'aws-cdk-lib/aws-events-targets';
import * as scheduler from 'aws-cdk-lib/aws-scheduler';
import * as eventschemas from 'aws-cdk-lib/aws-eventschemas';
import * as iam from 'aws-cdk-lib/aws-iam';
import * as sqs from 'aws-cdk-lib/aws-sqs';
import * as logs from 'aws-cdk-lib/aws-logs';
import * as kms from 'aws-cdk-lib/aws-kms';
import * as dynamodb from 'aws-cdk-lib/aws-dynamodb';
import type * as lambda from 'aws-cdk-lib/aws-lambda';

import {
  OrderFlowEnv,
  resourceName,
  resolveRemovalPolicy,
  METRICS_NAMESPACE,
} from '../../config/environment';
import { EventSource } from '../../lib/events/base';
import { OrderDetailType, HIGH_VALUE_ORDER_THRESHOLD } from '../../lib/events/order-events';
import { PaymentDetailType } from '../../lib/events/payment-events';
import { EventLambda } from '../constructs/compute/event-lambda';
import { ORDER_PLACED_SCHEMA, PAYMENT_EVENT_SCHEMA } from './schemas/event-schemas';

export interface EventBridgeStackProps extends StackProps {
  readonly orderflowEnv: OrderFlowEnv;
  readonly encryptionKey: kms.IKey;
  readonly idempotencyTable: dynamodb.ITable;
}

/**
 * EventBridgeStack: pipeline EventBridge aislado (Fase 2).
 *
 * Demuestra la fortaleza de EventBridge: ENRUTAMIENTO POR CONTENIDO. Un custom bus
 * ingesta eventos de dos fuentes (órdenes y pagos) y 6 reglas con operadores ricos
 * deciden el destino según el `detail`. Targets: Lambda y CloudWatch Logs (la
 * integración EB→SNS es la Fase 3).
 */
export class EventBridgeStack extends Stack {
  public readonly bus: events.EventBus;
  /** Lambdas target (para alarmas de errores/throttles en la ObservabilityStack). */
  public readonly consumerFunctions: lambda.IFunction[] = [];
  /** DLQ a nivel de regla (para alarma de DLQ). */
  public readonly ruleDlq: sqs.IQueue;

  constructor(scope: Construct, id: string, props: EventBridgeStackProps) {
    super(scope, id, props);
    const { orderflowEnv, encryptionKey, idempotencyTable } = props;
    const removalPolicy = resolveRemovalPolicy(orderflowEnv);
    Tags.of(this).add('Component', 'eventbridge');

    // ───────────────────── Custom event bus (NO el default) ─────────────────────
    // POR QUÉ custom y no default: aísla nuestro dominio, permite políticas de recurso
    // propias (cross-account en Fase 3), archive/replay dedicado y límites propios.
    this.bus = new events.EventBus(this, 'Bus', {
      eventBusName: resourceName(orderflowEnv, 'bus'),
    });

    // ───────────────────── Lambdas target ─────────────────────
    const orderHandler = new EventLambda(this, 'OrderHandler', {
      entry: this.consumerEntry('order-handler'),
      serviceName: 'order-handler',
      metricsNamespace: METRICS_NAMESPACE,
      removalPolicy,
      encryptionKey,
      idempotencyTable,
    });
    const paymentHandler = new EventLambda(this, 'PaymentHandler', {
      entry: this.consumerEntry('payment-handler'),
      serviceName: 'payment-handler',
      metricsNamespace: METRICS_NAMESPACE,
      removalPolicy,
      encryptionKey,
      idempotencyTable,
    });
    const vipNotify = new EventLambda(this, 'VipNotify', {
      entry: this.consumerEntry('vip-notify'),
      serviceName: 'vip-notify',
      metricsNamespace: METRICS_NAMESPACE,
      removalPolicy,
      encryptionKey,
      // Recibe el payload TRANSFORMADO (no el evento completo) → no usa idempotencia.
    });
    const dailyReport = new EventLambda(this, 'DailyReport', {
      entry: this.consumerEntry('daily-report'),
      serviceName: 'daily-report',
      metricsNamespace: METRICS_NAMESPACE,
      removalPolicy,
      encryptionKey,
    });
    this.consumerFunctions.push(
      orderHandler.function,
      paymentHandler.function,
      vipNotify.function,
      dailyReport.function,
    );

    // ───────────────────── DLQ a nivel de REGLA ─────────────────────
    // Si EventBridge no puede entregar a un target (p.ej. la Lambda falla tras los
    // reintentos async), el evento va aquí en vez de perderse.
    const ruleDlq = new sqs.Queue(this, 'RuleDlq', {
      queueName: resourceName(orderflowEnv, 'eb-rule-dlq'),
      encryption: sqs.QueueEncryption.KMS,
      encryptionMasterKey: encryptionKey,
      enforceSSL: true,
      retentionPeriod: Duration.days(14),
      removalPolicy,
    });
    this.ruleDlq = ruleDlq;

    // Logs de "sink" y de debug (targets no-Lambda).
    const testPaymentSink = new logs.LogGroup(this, 'TestPaymentSink', {
      retention: logs.RetentionDays.ONE_WEEK,
      removalPolicy,
    });
    const debugLog = new logs.LogGroup(this, 'DebugLog', {
      retention: logs.RetentionDays.ONE_WEEK,
      removalPolicy,
    });

    // ───────────────────── Reglas (un operador rico por regla) ─────────────────────

    // (1) NUMERIC — órdenes de alto valor (amount >= 500) → handler + DLQ de regla.
    // Caso: escalar/priorizar y auditar montos altos.
    new events.Rule(this, 'HighValueOrderRule', {
      eventBus: this.bus,
      ruleName: resourceName(orderflowEnv, 'high-value-order'),
      description: 'Órdenes con amount >= 500 (operador numeric)',
      eventPattern: {
        source: [EventSource.Orders],
        detailType: [OrderDetailType.OrderPlaced],
        detail: { amount: events.Match.greaterThanOrEqual(HIGH_VALUE_ORDER_THRESHOLD) },
      },
    }).addTarget(
      new targets.LambdaFunction(orderHandler.function, {
        deadLetterQueue: ruleDlq,
        retryAttempts: 2,
        maxEventAge: Duration.hours(2),
      }),
    );

    // (2) ANYTHING-BUT — envíos internacionales (shippingCountry != US).
    // Caso: aduanas/compliance para todo lo que no sea doméstico.
    new events.Rule(this, 'InternationalShippingRule', {
      eventBus: this.bus,
      ruleName: resourceName(orderflowEnv, 'international-shipping'),
      description: 'Órdenes fuera de US (operador anything-but)',
      eventPattern: {
        source: [EventSource.Orders],
        detailType: [OrderDetailType.OrderPlaced],
        detail: { shippingCountry: events.Match.anythingBut('US') },
      },
    }).addTarget(new targets.LambdaFunction(orderHandler.function));

    // (3) PREFIX — clientes VIP (customerId empieza por "vip-") + INPUT TRANSFORMATION.
    // Caso: notificación de concierge con un payload compacto (no el evento entero).
    new events.Rule(this, 'VipCustomerRule', {
      eventBus: this.bus,
      ruleName: resourceName(orderflowEnv, 'vip-customer'),
      description: 'Clientes VIP (operador prefix) con input transformation',
      eventPattern: {
        source: [EventSource.Orders],
        detailType: [OrderDetailType.OrderPlaced],
        detail: { customerId: events.Match.prefix('vip-') },
      },
    }).addTarget(
      new targets.LambdaFunction(vipNotify.function, {
        // El target recibe SÓLO este objeto, no el evento EventBridge completo.
        event: events.RuleTargetInput.fromObject({
          kind: 'vip-order',
          orderId: events.EventField.fromPath('$.detail.orderId'),
          customerId: events.EventField.fromPath('$.detail.customerId'),
          correlationId: events.EventField.fromPath('$.detail.correlationId'),
          message: 'VIP order received',
        }),
      }),
    );

    // (4) WILDCARD — SKUs de regalo (sku como "*-GIFT-*").
    // Caso: activar el flujo de gift-wrapping.
    new events.Rule(this, 'GiftSkuRule', {
      eventBus: this.bus,
      ruleName: resourceName(orderflowEnv, 'gift-sku'),
      description: 'SKUs de regalo (operador wildcard)',
      eventPattern: {
        source: [EventSource.Orders],
        detailType: [OrderDetailType.OrderPlaced],
        detail: { sku: events.Match.wildcard('*-GIFT-*') },
      },
    }).addTarget(new targets.LambdaFunction(orderHandler.function));

    // (5) EXISTS — pagos fallidos (failureReason presente).
    // Caso: los pagos OK no traen failureReason; capturamos sólo los fallidos.
    new events.Rule(this, 'PaymentFailedRule', {
      eventBus: this.bus,
      ruleName: resourceName(orderflowEnv, 'payment-failed'),
      description: 'Pagos con failureReason presente (operador exists)',
      eventPattern: {
        source: [EventSource.Payments],
        detailType: [PaymentDetailType.PaymentFailed],
        detail: { failureReason: events.Match.exists() },
      },
    }).addTarget(new targets.LambdaFunction(paymentHandler.function));

    // (6) SUFFIX — pagos de prueba (processorReference termina en "-TEST") → sink Logs.
    // Caso: desviar transacciones de prueba fuera del procesamiento real.
    new events.Rule(this, 'TestPaymentRule', {
      eventBus: this.bus,
      ruleName: resourceName(orderflowEnv, 'test-payment'),
      description: 'Pagos de prueba (operador suffix) desviados a un sink',
      eventPattern: {
        source: [EventSource.Payments],
        detail: { processorReference: events.Match.suffix('-TEST') },
      },
    }).addTarget(new targets.CloudWatchLogGroup(testPaymentSink));

    // DEBUG RULE — captura TODO el namespace com.orderflow.* a Logs (verificación).
    new events.Rule(this, 'DebugRule', {
      eventBus: this.bus,
      ruleName: resourceName(orderflowEnv, 'debug-all'),
      description: 'Captura todos los eventos de OrderFlow para depurar el recorrido',
      eventPattern: { source: events.Match.prefix('com.orderflow') },
    }).addTarget(new targets.CloudWatchLogGroup(debugLog));

    // ───────────────────── Archive + Replay ─────────────────────
    // Guarda todos los eventos del dominio para poder REPROCESARLOS (replay) tras un
    // bug o un consumidor caído. El replay re-emite al bus respetando el orden.
    this.bus.archive('Archive', {
      archiveName: resourceName(orderflowEnv, 'archive'),
      description: 'Archivo de eventos de OrderFlow para replay',
      eventPattern: { source: events.Match.prefix('com.orderflow') },
      retention: Duration.days(30),
    });

    // ───────────────────── Schema Registry ─────────────────────
    const registry = new eventschemas.CfnRegistry(this, 'SchemaRegistry', {
      registryName: resourceName(orderflowEnv, 'schemas'),
      description: 'Esquemas de los eventos custom de OrderFlow',
    });
    const orderSchema = new eventschemas.CfnSchema(this, 'OrderPlacedSchema', {
      registryName: registry.registryName!,
      schemaName: `${EventSource.Orders}@OrderPlaced`,
      type: 'JSONSchemaDraft4',
      content: JSON.stringify(ORDER_PLACED_SCHEMA),
    });
    orderSchema.addDependency(registry);
    const paymentSchema = new eventschemas.CfnSchema(this, 'PaymentEventSchema', {
      registryName: registry.registryName!,
      schemaName: `${EventSource.Payments}@PaymentEvent`,
      type: 'JSONSchemaDraft4',
      content: JSON.stringify(PAYMENT_EVENT_SCHEMA),
    });
    paymentSchema.addDependency(registry);

    // ───────────────────── EventBridge Scheduler ─────────────────────
    // Tarea recurrente: reporte diario a las 06:00 UTC. Scheduler asume un rol para
    // invocar la Lambda (mínimo privilegio: sólo InvokeFunction sobre ESA función).
    const schedulerRole = new iam.Role(this, 'SchedulerRole', {
      assumedBy: new iam.ServicePrincipal('scheduler.amazonaws.com'),
      description: 'Rol que EventBridge Scheduler asume para invocar el reporte diario',
    });
    // Mínimo privilegio: invocar SÓLO la ARN exacta de la función. No usamos
    // grantInvoke porque añade además `<arn>:*` (alias/versiones) que no necesitamos y
    // dispararía un hallazgo IAM5 de comodín.
    schedulerRole.addToPolicy(
      new iam.PolicyStatement({
        actions: ['lambda:InvokeFunction'],
        resources: [dailyReport.function.functionArn],
      }),
    );

    new scheduler.CfnSchedule(this, 'DailyReportSchedule', {
      name: resourceName(orderflowEnv, 'daily-report'),
      description: 'Reporte diario de órdenes',
      flexibleTimeWindow: { mode: 'OFF' },
      scheduleExpression: 'cron(0 6 * * ? *)',
      scheduleExpressionTimezone: 'UTC',
      state: 'ENABLED',
      target: {
        arn: dailyReport.function.functionArn,
        roleArn: schedulerRole.roleArn,
        input: JSON.stringify({ reportType: 'daily-orders' }),
      },
    });

    // ───────────────────── Outputs ─────────────────────
    new CfnOutput(this, 'EventBusName', {
      value: this.bus.eventBusName,
      exportName: `${id}-EventBusName`,
    });
    new CfnOutput(this, 'EventBusArn', {
      value: this.bus.eventBusArn,
      exportName: `${id}-EventBusArn`,
    });
    new CfnOutput(this, 'SchemaRegistryName', {
      value: registry.registryName!,
      exportName: `${id}-SchemaRegistryName`,
    });
  }

  private consumerEntry(name: string): string {
    return path.join(__dirname, '..', '..', 'src', 'consumers', `${name}.ts`);
  }
}
