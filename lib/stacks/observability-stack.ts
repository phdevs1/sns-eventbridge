import { Stack, StackProps, Duration, CfnOutput, Tags } from 'aws-cdk-lib';
import { Construct } from 'constructs';
import * as cloudwatch from 'aws-cdk-lib/aws-cloudwatch';
import { SnsAction } from 'aws-cdk-lib/aws-cloudwatch-actions';
import * as sns from 'aws-cdk-lib/aws-sns';
import { EmailSubscription } from 'aws-cdk-lib/aws-sns-subscriptions';
import * as iam from 'aws-cdk-lib/aws-iam';
import * as kms from 'aws-cdk-lib/aws-kms';
import type * as sqs from 'aws-cdk-lib/aws-sqs';
import type * as lambda from 'aws-cdk-lib/aws-lambda';

import { OrderFlowEnv, resourceName } from '../../config/environment';

export interface ObservabilityStackProps extends StackProps {
  readonly orderflowEnv: OrderFlowEnv;
  readonly encryptionKey: kms.IKey;
  /** Todas las DLQ del sistema (SNS + reglas EventBridge/integración). */
  readonly deadLetterQueues: sqs.IQueue[];
  /** Todas las Lambdas consumidoras. */
  readonly consumerFunctions: lambda.IFunction[];
  /** Email opcional para notificaciones de alarma. */
  readonly alarmEmail?: string;
}

/**
 * ObservabilityStack (Fase 4): un único panel de observabilidad para todo el sistema.
 *
 * POR QUÉ un stack aparte: las alarmas y el dashboard evolucionan a un ritmo distinto
 * que los dominios (SNS/EventBridge) y no deben forzar re-despliegues de estos. Aquí se
 * centralizan las 3 señales que de verdad importan en un sistema event-driven:
 *   1) DLQ con mensajes atascados (algo falló y quedó en poison → hay que hacer redrive).
 *   2) Errores de invocación de Lambda (bug o dependencia caída).
 *   3) Throttles de Lambda (falta de concurrencia / picos).
 */
export class ObservabilityStack extends Stack {
  public readonly alarmTopic: sns.Topic;

  constructor(scope: Construct, id: string, props: ObservabilityStackProps) {
    super(scope, id, props);
    const { orderflowEnv, encryptionKey, deadLetterQueues, consumerFunctions } = props;
    Tags.of(this).add('Component', 'observability');

    // Topic de alarmas (cifrado). CloudWatch publica aquí cuando una alarma dispara.
    this.alarmTopic = new sns.Topic(this, 'AlarmTopic', {
      topicName: resourceName(orderflowEnv, 'alarms'),
      masterKey: encryptionKey,
      enforceSSL: true,
    });
    // GOTCHA: para publicar en un topic cifrado con CMK, el principal de CloudWatch
    // necesita usar la clave (si no, la notificación de alarma falla en silencio).
    encryptionKey.grant(
      new iam.ServicePrincipal('cloudwatch.amazonaws.com'),
      'kms:Decrypt',
      'kms:GenerateDataKey*',
    );
    if (props.alarmEmail) {
      this.alarmTopic.addSubscription(new EmailSubscription(props.alarmEmail));
    }
    const alarmAction = new SnsAction(this.alarmTopic);

    const dlqAgeMetrics: cloudwatch.IMetric[] = [];
    const errorMetrics: cloudwatch.IMetric[] = [];
    const throttleMetrics: cloudwatch.IMetric[] = [];

    // ── Alarmas de DLQ: edad del mensaje más antiguo > 60s ⇒ hay poison pendiente ──
    deadLetterQueues.forEach((dlq, i) => {
      // El método augmentado usa el estadístico correcto por defecto (Maximum).
      const metric = dlq.metricApproximateAgeOfOldestMessage({ period: Duration.minutes(1) });
      dlqAgeMetrics.push(metric);
      new cloudwatch.Alarm(this, `DlqAgeAlarm${i}`, {
        metric,
        threshold: 60,
        evaluationPeriods: 1,
        comparisonOperator: cloudwatch.ComparisonOperator.GREATER_THAN_THRESHOLD,
        // DLQ vacía → sin datos → NO es alarma (evita falsos positivos).
        treatMissingData: cloudwatch.TreatMissingData.NOT_BREACHING,
        alarmDescription: 'Mensaje atascado >60s en una DLQ: revisar y hacer redrive.',
      }).addAlarmAction(alarmAction);
    });

    // ── Alarmas de Lambda: errores > 0 y throttles > 0 ──
    consumerFunctions.forEach((fn, i) => {
      const errors = fn.metricErrors({ period: Duration.minutes(5) });
      const throttles = fn.metricThrottles({ period: Duration.minutes(5) });
      errorMetrics.push(errors);
      throttleMetrics.push(throttles);
      new cloudwatch.Alarm(this, `ErrorsAlarm${i}`, {
        metric: errors,
        threshold: 0,
        evaluationPeriods: 1,
        comparisonOperator: cloudwatch.ComparisonOperator.GREATER_THAN_THRESHOLD,
        treatMissingData: cloudwatch.TreatMissingData.NOT_BREACHING,
        alarmDescription: 'Errores de invocación en un consumidor.',
      }).addAlarmAction(alarmAction);
      new cloudwatch.Alarm(this, `ThrottlesAlarm${i}`, {
        metric: throttles,
        threshold: 0,
        evaluationPeriods: 1,
        comparisonOperator: cloudwatch.ComparisonOperator.GREATER_THAN_THRESHOLD,
        treatMissingData: cloudwatch.TreatMissingData.NOT_BREACHING,
        alarmDescription: 'Throttles en un consumidor (falta de concurrencia).',
      }).addAlarmAction(alarmAction);
    });

    // ── Dashboard: un vistazo a las 3 señales ──
    const dashboard = new cloudwatch.Dashboard(this, 'Dashboard', {
      dashboardName: resourceName(orderflowEnv, 'dashboard'),
    });
    dashboard.addWidgets(
      new cloudwatch.TextWidget({
        markdown:
          '# OrderFlow — Observabilidad\nDLQ (poison messages), errores y throttles de los consumidores.',
        width: 24,
        height: 2,
      }),
    );
    dashboard.addWidgets(
      new cloudwatch.GraphWidget({
        title: 'DLQ: edad del mensaje más antiguo (s)',
        left: dlqAgeMetrics,
        width: 24,
        height: 6,
      }),
    );
    dashboard.addWidgets(
      new cloudwatch.GraphWidget({
        title: 'Lambda: errores (Sum/5m)',
        left: errorMetrics,
        width: 12,
        height: 6,
      }),
      new cloudwatch.GraphWidget({
        title: 'Lambda: throttles (Sum/5m)',
        left: throttleMetrics,
        width: 12,
        height: 6,
      }),
    );

    new CfnOutput(this, 'AlarmTopicArn', {
      value: this.alarmTopic.topicArn,
      exportName: `${id}-AlarmTopicArn`,
    });
  }
}
