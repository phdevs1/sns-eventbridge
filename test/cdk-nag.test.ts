import { App } from 'aws-cdk-lib';

import { FoundationStack } from '../lib/stacks/foundation-stack';
import { OrderFlowEnv } from '../config/environment';
import { getNagFindings } from './support/nag';

/**
 * Auditoría de seguridad con cdk-nag (ruleset AWS Solutions) como test.
 * Cualquier violación NO reconocida rompe la build → la seguridad queda en el
 * pipeline (npm test → CI). Las excepciones justificadas se harán con
 * `Validations.of(scope).acknowledge({ id, reason })` y quedarán documentadas.
 */
const testEnv: OrderFlowEnv = { envName: 'dev', account: '111111111111', region: 'us-east-1' };

describe('cdk-nag AwsSolutions', () => {
  test('FoundationStack no tiene violaciones', () => {
    const app = new App();
    const stack = new FoundationStack(app, 'OrderFlow-Foundation', {
      env: { account: testEnv.account, region: testEnv.region },
      orderflowEnv: testEnv,
    });

    const findings = getNagFindings(stack);
    // Mensaje explícito para que un fallo diga QUÉ regla y QUÉ recurso.
    expect(findings).toEqual([]);
  });
});
