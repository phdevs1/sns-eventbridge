import { App } from 'aws-cdk-lib';

import { FoundationStack } from '../lib/stacks/foundation-stack';
import { SnsFanoutStack } from '../lib/stacks/sns-fanout-stack';
import { EventBridgeStack } from '../lib/stacks/eventbridge-stack';
import { IntegrationStack } from '../lib/stacks/integration-stack';
import { ObservabilityStack } from '../lib/stacks/observability-stack';
import { OrderFlowEnv } from '../config/environment';
import { getNagFindings } from './support/nag';

/**
 * Auditoría de seguridad con cdk-nag (ruleset AWS Solutions) como test.
 *
 * EXCEPCIONES JUSTIFICADAS (acknowledgements): abajo se documentan las reglas que
 * aceptamos conscientemente, con su porqué. Cualquier hallazgo cuyo ruleName NO esté
 * en esta lista rompe la build → nadie introduce una regresión de seguridad sin
 * pasar por aquí y dejar constancia del motivo.
 */
const testEnv: OrderFlowEnv = { envName: 'dev', account: '111111111111', region: 'us-east-1' };

/** ruleName exacto → motivo por el que se acepta. */
const ACKNOWLEDGED: Record<string, string> = {
  'AwsSolutions-IAM4[Policy::arn:<AWS::Partition>:iam::aws:policy/service-role/AWSLambdaBasicExecutionRole]':
    'Política gestionada por AWS que sólo concede escritura de logs a CloudWatch (baseline recomendado para Lambda). Alternativa (rol propio con logs scoped) añade complejidad sin ganancia real.',
  'AwsSolutions-IAM5[Resource::*]':
    'El wildcard proviene de los permisos de X-Ray (xray:PutTraceSegments/PutTelemetryRecords), que NO admiten permisos a nivel de recurso por diseño de la API de X-Ray.',
  'AwsSolutions-L1':
    'Usamos nodejs22.x, el runtime Node.js LTS más reciente. La lista interna de L1 en cdk-nag 3.0.1 puede ir por detrás; la elección de runtime es deliberada. Aplica también a las Lambdas de custom resources que gestiona CDK.',
  'AwsSolutions-SQS3':
    'La cola marcada es la DLQ a nivel de regla de EventBridge (recibe los eventos no entregables). Una DLQ no lleva a su vez otra DLQ; es su función.',
};

function findUnacknowledged(findings: string[]): string[] {
  return findings.filter((finding) => {
    const ruleName = finding.split(' :: ')[0];
    return !(ruleName in ACKNOWLEDGED);
  });
}

describe('cdk-nag AwsSolutions', () => {
  function buildStacks() {
    const app = new App();
    const env = { account: testEnv.account, region: testEnv.region };
    const foundation = new FoundationStack(app, 'OrderFlow-Foundation', {
      env,
      orderflowEnv: testEnv,
    });
    const sns = new SnsFanoutStack(app, 'OrderFlow-SnsFanout', {
      env,
      orderflowEnv: testEnv,
      encryptionKey: foundation.encryptionKey,
      idempotencyTable: foundation.idempotencyTable,
    });
    const eventBridge = new EventBridgeStack(app, 'OrderFlow-EventBridge', {
      env,
      orderflowEnv: testEnv,
      encryptionKey: foundation.encryptionKey,
      idempotencyTable: foundation.idempotencyTable,
    });
    const integration = new IntegrationStack(app, 'OrderFlow-Integration', {
      env,
      orderflowEnv: testEnv,
      bus: eventBridge.bus,
      orderTopic: sns.orderTopic,
      encryptionKey: foundation.encryptionKey,
    });
    const observability = new ObservabilityStack(app, 'OrderFlow-Observability', {
      env,
      orderflowEnv: testEnv,
      encryptionKey: foundation.encryptionKey,
      deadLetterQueues: [...sns.deadLetterQueues, eventBridge.ruleDlq, integration.ruleDlq],
      consumerFunctions: [...sns.consumerFunctions, ...eventBridge.consumerFunctions],
    });
    return { foundation, sns, eventBridge, integration, observability };
  }

  test('FoundationStack no tiene violaciones', () => {
    const { foundation } = buildStacks();
    expect(getNagFindings(foundation)).toEqual([]);
  });

  test('SnsFanoutStack: sólo hallazgos justificados', () => {
    const { sns } = buildStacks();
    const findings = getNagFindings(sns);
    expect(findUnacknowledged(findings)).toEqual([]);
  });

  test('EventBridgeStack: sólo hallazgos justificados', () => {
    const { eventBridge } = buildStacks();
    const findings = getNagFindings(eventBridge);
    expect(findUnacknowledged(findings)).toEqual([]);
  });

  test('IntegrationStack: sólo hallazgos justificados', () => {
    const { integration } = buildStacks();
    const findings = getNagFindings(integration);
    expect(findUnacknowledged(findings)).toEqual([]);
  });

  test('ObservabilityStack: sin violaciones', () => {
    const { observability } = buildStacks();
    expect(getNagFindings(observability)).toEqual([]);
  });
});
