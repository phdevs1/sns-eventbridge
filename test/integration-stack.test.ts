import { App } from 'aws-cdk-lib';
import { Template, Match } from 'aws-cdk-lib/assertions';

import { FoundationStack } from '../lib/stacks/foundation-stack';
import { SnsFanoutStack } from '../lib/stacks/sns-fanout-stack';
import { EventBridgeStack } from '../lib/stacks/eventbridge-stack';
import { IntegrationStack } from '../lib/stacks/integration-stack';
import { OrderFlowEnv } from '../config/environment';

const testEnv: OrderFlowEnv = { envName: 'dev', account: '111111111111', region: 'us-east-1' };

function build() {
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
  return {
    integration: Template.fromStack(integration),
    eventBridge: Template.fromStack(eventBridge),
    sns: Template.fromStack(sns),
  };
}

describe('IntegrationStack (EventBridge → SNS)', () => {
  const { integration, eventBridge, sns } = build();

  test('regla que casa OrderPlaced y publica en SNS con input transform $.detail', () => {
    integration.hasResourceProperties('AWS::Events::Rule', {
      EventPattern: {
        source: ['com.orderflow.orders'],
        'detail-type': ['OrderPlaced'],
      },
      Targets: Match.arrayWith([Match.objectLike({ InputPath: '$.detail' })]),
    });
  });

  test('el target tiene DLQ a nivel de regla', () => {
    integration.hasResourceProperties('AWS::Events::Rule', {
      Targets: Match.arrayWith([Match.objectLike({ DeadLetterConfig: Match.anyValue() })]),
    });
  });

  test('la DLQ de la regla está cifrada con KMS', () => {
    integration.resourceCountIs('AWS::SQS::Queue', 1);
    integration.hasResourceProperties('AWS::SQS::Queue', {
      KmsMasterKeyId: Match.anyValue(),
    });
  });

  test('la topic policy permite a EventBridge publicar (events.amazonaws.com)', () => {
    sns.hasResourceProperties('AWS::SNS::TopicPolicy', {
      PolicyDocument: {
        Statement: Match.arrayWith([
          Match.objectLike({
            Action: 'sns:Publish',
            Principal: { Service: 'events.amazonaws.com' },
          }),
        ]),
      },
    });
  });

  test('el bus tiene una RESOURCE POLICY (cross-account PutEvents)', () => {
    eventBridge.hasResourceProperties('AWS::Events::EventBusPolicy', {
      Statement: Match.objectLike({ Action: 'events:PutEvents' }),
    });
  });
});
