#!/usr/bin/env node
import { App, Tags } from 'aws-cdk-lib';

import { getEnv, commonTags } from '../config/environment';
import { FoundationStack } from '../lib/stacks/foundation-stack';

const app = new App();
const orderflowEnv = getEnv();

// env explícito (account+region) para que los recursos region-specific (KMS, DDB)
// se resuelvan de forma determinista y CDK no use el modo "environment-agnostic".
const env = { account: orderflowEnv.account, region: orderflowEnv.region };

new FoundationStack(app, 'OrderFlow-Foundation', {
  env,
  orderflowEnv,
  description: 'OrderFlow shared foundations: CMK + idempotency store (Fase 0)',
});

// Tags de cost-allocation/gobernanza a nivel de App → heredan todos los stacks.
for (const [key, value] of Object.entries(commonTags(orderflowEnv))) {
  Tags.of(app).add(key, value);
}

/**
 * cdk-nag NO se engancha aquí. cdk-nag v3 se integra vía el mecanismo de "policy
 * validation plugins" de CDK, que requiere que el core popule `appConstruct` en el
 * contexto de validación — algo que aws-cdk-lib 2.261.0 todavía no hace, así que por
 * la ruta del CLI el pack no llega a recorrer el árbol. Hasta que el core lo soporte,
 * auditamos con cdk-nag desde un TEST determinista (`test/cdk-nag.test.ts`) usando
 * `validateScope`, que sí funciona hoy y falla la build ante violaciones. Ver ADR-0002.
 */
