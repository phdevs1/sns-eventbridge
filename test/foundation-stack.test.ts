import { App } from 'aws-cdk-lib';
import { Template, Match } from 'aws-cdk-lib/assertions';

import { FoundationStack } from '../lib/stacks/foundation-stack';
import { OrderFlowEnv } from '../config/environment';

/**
 * Tests de infraestructura con aws-cdk-lib/assertions: sintetizan el stack en
 * memoria y verifican el CloudFormation resultante SIN tocar AWS. Es la red de
 * seguridad barata que garantiza que las decisiones de seguridad (rotación, TTL,
 * PITR, cifrado con CMK) no se rompan en refactors futuros.
 */
const testEnv: OrderFlowEnv = { envName: 'dev', account: '111111111111', region: 'us-east-1' };

function synth(): Template {
  const app = new App();
  const stack = new FoundationStack(app, 'OrderFlow-Foundation', {
    env: { account: testEnv.account, region: testEnv.region },
    orderflowEnv: testEnv,
  });
  return Template.fromStack(stack);
}

describe('FoundationStack', () => {
  const template = synth();

  test('crea una CMK con rotación de clave habilitada', () => {
    template.hasResourceProperties('AWS::KMS::Key', {
      EnableKeyRotation: true,
    });
  });

  test('la CMK expone un alias con el naming del proyecto', () => {
    template.hasResourceProperties('AWS::KMS::Alias', {
      AliasName: 'alias/orderflow-dev-shared',
    });
  });

  test('la tabla de idempotencia usa partition key `id` y TTL `expiration`', () => {
    template.hasResourceProperties('AWS::DynamoDB::Table', {
      TableName: 'orderflow-dev-idempotency',
      KeySchema: Match.arrayWith([{ AttributeName: 'id', KeyType: 'HASH' }]),
      TimeToLiveSpecification: { AttributeName: 'expiration', Enabled: true },
    });
  });

  test('la tabla de idempotencia es on-demand, con PITR y SSE-KMS', () => {
    template.hasResourceProperties('AWS::DynamoDB::Table', {
      BillingMode: 'PAY_PER_REQUEST',
      PointInTimeRecoverySpecification: { PointInTimeRecoveryEnabled: true },
      SSESpecification: Match.objectLike({ SSEEnabled: true, SSEType: 'KMS' }),
    });
  });

  test('exactamente una CMK y una tabla en las fundaciones', () => {
    template.resourceCountIs('AWS::KMS::Key', 1);
    template.resourceCountIs('AWS::DynamoDB::Table', 1);
  });
});
