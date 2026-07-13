import { Stack, StackProps, Duration, CfnOutput, Tags, Aws } from 'aws-cdk-lib';
import { Construct } from 'constructs';
import * as events from 'aws-cdk-lib/aws-events';
import * as targets from 'aws-cdk-lib/aws-events-targets';
import * as sns from 'aws-cdk-lib/aws-sns';
import * as sqs from 'aws-cdk-lib/aws-sqs';
import * as iam from 'aws-cdk-lib/aws-iam';
import * as kms from 'aws-cdk-lib/aws-kms';

import { OrderFlowEnv, resourceName, resolveRemovalPolicy } from '../../config/environment';
import { EventSource } from '../../lib/events/base';
import { OrderDetailType } from '../../lib/events/order-events';

export interface IntegrationStackProps extends StackProps {
  readonly orderflowEnv: OrderFlowEnv;
  /** Custom bus de la Fase 2 (tipo concreto para poder añadir resource policy). */
  readonly bus: events.EventBus;
  /** Topic de fan-out de la Fase 1 (referencia directa). */
  readonly orderTopic: sns.ITopic;
  readonly encryptionKey: kms.IKey;
  /**
   * Cuenta AWS de confianza a la que se le permite PutEvents en el bus vía RESOURCE
   * POLICY (ejemplo de habilitación cross-account). Por defecto, la propia cuenta
   * (ejemplo benigno). En real: el ID de la OTRA cuenta.
   */
  readonly trustedAccountId?: string;
}

/**
 * IntegrationStack (Fase 3): CONECTA EventBridge → SNS.
 *
 * Patrón canónico: EventBridge enruta por CONTENIDO y, cuando un evento debe abrir en
 * abanico a muchos consumidores, publica en un TOPIC SNS (que ya hace fan-out a las
 * colas SQS de la Fase 1). Así cada servicio hace lo que mejor sabe. Ver ADR-0005.
 */
export class IntegrationStack extends Stack {
  /** DLQ de la regla de integración (para alarma en la ObservabilityStack). */
  public readonly ruleDlq: sqs.IQueue;

  constructor(scope: Construct, id: string, props: IntegrationStackProps) {
    super(scope, id, props);
    const { orderflowEnv, bus, orderTopic, encryptionKey } = props;
    const removalPolicy = resolveRemovalPolicy(orderflowEnv);
    Tags.of(this).add('Component', 'integration');

    // DLQ de la regla de integración (por si EventBridge no logra publicar en SNS).
    const dlq = new sqs.Queue(this, 'FanoutRuleDlq', {
      queueName: resourceName(orderflowEnv, 'eb-sns-rule-dlq'),
      encryption: sqs.QueueEncryption.KMS,
      encryptionMasterKey: encryptionKey,
      enforceSSL: true,
      retentionPeriod: Duration.days(14),
      removalPolicy,
    });
    this.ruleDlq = dlq;

    // ───────────────── Regla: OrderPlaced → SNS (fan-out) ─────────────────
    // INPUT TRANSFORMATION `$.detail`: el mensaje que llega a SNS es SÓLO el `detail`
    // (el OrderPlacedDetail), no la envoltura EventBridge. Así los consumidores SQS de
    // la Fase 1 lo parsean EXACTAMENTE igual que cuando se publicaba directo a SNS, y
    // el `correlationId` (que vive en el detail) viaja intacto por todo el recorrido.
    //
    // GOTCHA documentado (ADR-0005): EventBridge→SNS NO propaga message attributes, así
    // que el filtro POR ATRIBUTO de la Fase 1 (fulfillment tier=premium) NO se activa
    // por esta vía; el filtro POR PAYLOAD (audit amount>=500) sí, porque mira el body.
    new events.Rule(this, 'OrderFanoutRule', {
      eventBus: bus,
      ruleName: resourceName(orderflowEnv, 'order-fanout-to-sns'),
      description: 'Enruta OrderPlaced hacia el topic SNS para el fan-out (Fase 3)',
      eventPattern: {
        source: [EventSource.Orders],
        detailType: [OrderDetailType.OrderPlaced],
      },
    }).addTarget(
      // grantPublish(events principal) se añade solo; sobre un topic cifrado también
      // concede el KMS necesario (misma CMK que cubre la DLQ).
      new targets.SnsTopic(orderTopic, {
        message: events.RuleTargetInput.fromEventPath('$.detail'),
        deadLetterQueue: dlq,
        retryAttempts: 2,
        maxEventAge: Duration.hours(2),
      }),
    );

    // ───────────────── Resource policy del bus (cross-account) ─────────────────
    // Ejemplo de habilitación CROSS-ACCOUNT vía RESOURCE POLICY (no identity policy):
    // el bus DECIDE quién puede publicarle. En real, `trustedAccountId` sería otra
    // cuenta. Ver ADR-0006 (resource vs identity policies).
    const trustedAccountId = props.trustedAccountId ?? Aws.ACCOUNT_ID;
    bus.addToResourcePolicy(
      new iam.PolicyStatement({
        sid: 'AllowTrustedAccountPutEvents',
        effect: iam.Effect.ALLOW,
        principals: [new iam.AccountPrincipal(trustedAccountId)],
        actions: ['events:PutEvents'],
        resources: [bus.eventBusArn],
      }),
    );

    new CfnOutput(this, 'FanoutRuleDlqUrl', {
      value: dlq.queueUrl,
      exportName: `${id}-FanoutRuleDlqUrl`,
    });
  }
}
