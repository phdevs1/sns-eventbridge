import { App } from 'aws-cdk-lib';
import { Template, Match } from 'aws-cdk-lib/assertions';

import { FoundationStack } from '../lib/stacks/foundation-stack';
import { SnsFanoutStack } from '../lib/stacks/sns-fanout-stack';
import { EventBridgeStack } from '../lib/stacks/eventbridge-stack';
import { IntegrationStack } from '../lib/stacks/integration-stack';
import { ObservabilityStack } from '../lib/stacks/observability-stack';
import { OrderFlowEnv } from '../config/environment';

const testEnv: OrderFlowEnv = { envName: 'dev', account: '111111111111', region: 'us-east-1' };

function synth(): Template {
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
  return Template.fromStack(observability);
}

describe('ObservabilityStack', () => {
  const template = synth();

  test('topic de alarmas cifrado con KMS', () => {
    template.hasResourceProperties('AWS::SNS::Topic', {
      TopicName: 'orderflow-dev-alarms',
      KmsMasterKeyId: Match.anyValue(),
    });
  });

  test('alarma de edad de mensajes en DLQ (SQS)', () => {
    template.hasResourceProperties('AWS::CloudWatch::Alarm', {
      MetricName: 'ApproximateAgeOfOldestMessage',
      Namespace: 'AWS/SQS',
      ComparisonOperator: 'GreaterThanThreshold',
      AlarmActions: Match.anyValue(),
    });
  });

  test('alarmas de errores y throttles de Lambda', () => {
    template.hasResourceProperties('AWS::CloudWatch::Alarm', {
      MetricName: 'Errors',
      Namespace: 'AWS/Lambda',
    });
    template.hasResourceProperties('AWS::CloudWatch::Alarm', {
      MetricName: 'Throttles',
      Namespace: 'AWS/Lambda',
    });
  });

  test('un dashboard definido en CDK', () => {
    template.resourceCountIs('AWS::CloudWatch::Dashboard', 1);
  });

  test('cobertura: 7 DLQ + 9 Lambdas (errores+throttles) = 25 alarmas', () => {
    template.resourceCountIs('AWS::CloudWatch::Alarm', 25);
  });
});
