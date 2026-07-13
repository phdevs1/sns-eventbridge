import { App } from 'aws-cdk-lib';
import { Template, Match } from 'aws-cdk-lib/assertions';

import { FoundationStack } from '../lib/stacks/foundation-stack';
import { EventBridgeStack } from '../lib/stacks/eventbridge-stack';
import { OrderFlowEnv } from '../config/environment';

const testEnv: OrderFlowEnv = { envName: 'dev', account: '111111111111', region: 'us-east-1' };

function synth(): Template {
  const app = new App();
  const env = { account: testEnv.account, region: testEnv.region };
  const foundation = new FoundationStack(app, 'OrderFlow-Foundation', {
    env,
    orderflowEnv: testEnv,
  });
  const eb = new EventBridgeStack(app, 'OrderFlow-EventBridge', {
    env,
    orderflowEnv: testEnv,
    encryptionKey: foundation.encryptionKey,
    idempotencyTable: foundation.idempotencyTable,
  });
  return Template.fromStack(eb);
}

describe('EventBridgeStack', () => {
  const template = synth();

  test('usa un CUSTOM event bus (no el default)', () => {
    template.resourceCountIs('AWS::Events::EventBus', 1);
    template.hasResourceProperties('AWS::Events::EventBus', {
      Name: 'orderflow-dev-bus',
    });
  });

  test('hay 7 reglas (6 operadores + debug)', () => {
    template.resourceCountIs('AWS::Events::Rule', 7);
  });

  describe('event patterns con operadores ricos', () => {
    test('numeric (amount >= 500)', () => {
      template.hasResourceProperties('AWS::Events::Rule', {
        EventPattern: { detail: { amount: [{ numeric: ['>=', 500] }] } },
      });
    });
    test('anything-but (shippingCountry != US)', () => {
      template.hasResourceProperties('AWS::Events::Rule', {
        EventPattern: { detail: { shippingCountry: [{ 'anything-but': ['US'] }] } },
      });
    });
    test('prefix (customerId vip-)', () => {
      template.hasResourceProperties('AWS::Events::Rule', {
        EventPattern: { detail: { customerId: [{ prefix: 'vip-' }] } },
      });
    });
    test('wildcard (sku *-GIFT-*)', () => {
      template.hasResourceProperties('AWS::Events::Rule', {
        EventPattern: { detail: { sku: [{ wildcard: '*-GIFT-*' }] } },
      });
    });
    test('exists (failureReason)', () => {
      template.hasResourceProperties('AWS::Events::Rule', {
        EventPattern: { detail: { failureReason: [{ exists: true }] } },
      });
    });
    test('suffix (processorReference -TEST)', () => {
      template.hasResourceProperties('AWS::Events::Rule', {
        EventPattern: { detail: { processorReference: [{ suffix: '-TEST' }] } },
      });
    });
  });

  test('input transformation en al menos un target', () => {
    template.hasResourceProperties('AWS::Events::Rule', {
      Targets: Match.arrayWith([Match.objectLike({ InputTransformer: Match.anyValue() })]),
    });
  });

  test('DLQ a nivel de regla en al menos un target', () => {
    template.hasResourceProperties('AWS::Events::Rule', {
      Targets: Match.arrayWith([Match.objectLike({ DeadLetterConfig: Match.anyValue() })]),
    });
  });

  test('archive para replay', () => {
    template.resourceCountIs('AWS::Events::Archive', 1);
    template.hasResourceProperties('AWS::Events::Archive', {
      EventPattern: { source: [{ prefix: 'com.orderflow' }] },
    });
  });

  test('schema registry con los 2 esquemas custom', () => {
    template.resourceCountIs('AWS::EventSchemas::Registry', 1);
    template.resourceCountIs('AWS::EventSchemas::Schema', 2);
    template.hasResourceProperties('AWS::EventSchemas::Schema', {
      Type: 'JSONSchemaDraft4',
    });
  });

  test('EventBridge Scheduler con tarea diaria', () => {
    template.resourceCountIs('AWS::Scheduler::Schedule', 1);
    template.hasResourceProperties('AWS::Scheduler::Schedule', {
      ScheduleExpression: 'cron(0 6 * * ? *)',
      FlexibleTimeWindow: { Mode: 'OFF' },
    });
  });
});
