import { App } from 'aws-cdk-lib';
import { Template, Match } from 'aws-cdk-lib/assertions';

import { FoundationStack } from '../lib/stacks/foundation-stack';
import { SnsFanoutStack } from '../lib/stacks/sns-fanout-stack';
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
  return Template.fromStack(sns);
}

describe('SnsFanoutStack', () => {
  const template = synth();

  test('hay un topic Standard y uno FIFO, ambos cifrados con KMS', () => {
    template.resourceCountIs('AWS::SNS::Topic', 2);
    // FIFO
    template.hasResourceProperties('AWS::SNS::Topic', {
      FifoTopic: true,
      ContentBasedDeduplication: true,
      KmsMasterKeyId: Match.anyValue(),
    });
    // Standard con SSE-KMS
    template.hasResourceProperties('AWS::SNS::Topic', {
      FifoTopic: Match.absent(),
      KmsMasterKeyId: Match.anyValue(),
    });
  });

  test('fan-out: 5 suscripciones SQS', () => {
    template.resourceCountIs('AWS::SNS::Subscription', 5);
  });

  test('raw message delivery en AMBOS modos (envelope y raw)', () => {
    // Inventario: modo SOBRE (raw = false)
    template.hasResourceProperties('AWS::SNS::Subscription', {
      Protocol: 'sqs',
      RawMessageDelivery: false,
    });
    // Analytics: raw = true
    template.hasResourceProperties('AWS::SNS::Subscription', {
      Protocol: 'sqs',
      RawMessageDelivery: true,
    });
  });

  test('filtro por ATRIBUTO (tier = premium)', () => {
    template.hasResourceProperties('AWS::SNS::Subscription', {
      FilterPolicy: { tier: ['premium'] },
    });
  });

  test('filtro por PAYLOAD/MessageBody (amount >= 500)', () => {
    template.hasResourceProperties('AWS::SNS::Subscription', {
      FilterPolicyScope: 'MessageBody',
      FilterPolicy: { amount: [{ numeric: ['>=', 500] }] },
    });
  });

  test('cada cola de trabajo tiene DLQ (redrive) y hay una cola FIFO', () => {
    // 5 colas de trabajo + 5 DLQ
    template.resourceCountIs('AWS::SQS::Queue', 10);
    // 5 redrive policies (una por cola de trabajo)
    const withRedrive = Object.values(
      template.findResources('AWS::SQS::Queue', {
        Properties: { RedrivePolicy: Match.anyValue() },
      }),
    );
    expect(withRedrive).toHaveLength(5);
    // Al menos una cola FIFO (order-status y su DLQ)
    template.hasResourceProperties('AWS::SQS::Queue', { FifoQueue: true });
  });

  test('todas las colas usan SSE-KMS', () => {
    const queues = template.findResources('AWS::SQS::Queue');
    for (const q of Object.values(queues)) {
      expect(q.Properties.KmsMasterKeyId).toBeDefined();
    }
  });

  test('5 Lambdas nodejs22.x/arm64 con partial batch failures', () => {
    template.resourceCountIs('AWS::Lambda::Function', 5);
    template.hasResourceProperties('AWS::Lambda::Function', {
      Runtime: 'nodejs22.x',
      Architectures: ['arm64'],
    });
    template.resourceCountIs('AWS::Lambda::EventSourceMapping', 5);
    template.hasResourceProperties('AWS::Lambda::EventSourceMapping', {
      FunctionResponseTypes: ['ReportBatchItemFailures'],
    });
  });
});
