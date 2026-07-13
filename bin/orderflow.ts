#!/usr/bin/env node
import { App, Tags } from 'aws-cdk-lib';

import { getEnv, commonTags } from '../config/environment';
import { FoundationStack } from '../lib/stacks/foundation-stack';
import { SnsFanoutStack } from '../lib/stacks/sns-fanout-stack';
import { EventBridgeStack } from '../lib/stacks/eventbridge-stack';
import { IntegrationStack } from '../lib/stacks/integration-stack';
import { ObservabilityStack } from '../lib/stacks/observability-stack';

const app = new App();
const orderflowEnv = getEnv();

// env explícito (account+region) para que los recursos region-specific (KMS, DDB)
// se resuelvan de forma determinista y CDK no use el modo "environment-agnostic".
const env = { account: orderflowEnv.account, region: orderflowEnv.region };

const foundation = new FoundationStack(app, 'OrderFlow-Foundation', {
  env,
  orderflowEnv,
  description: 'OrderFlow shared foundations: CMK + idempotency store (Fase 0)',
});

// Fase 1: pipeline SNS aislado. Recibe la CMK y la tabla por referencia directa
// (props) → CloudFormation crea las Exports/Imports y la dependencia entre stacks.
const snsFanout = new SnsFanoutStack(app, 'OrderFlow-SnsFanout', {
  env,
  orderflowEnv,
  encryptionKey: foundation.encryptionKey,
  idempotencyTable: foundation.idempotencyTable,
  description: 'OrderFlow SNS fan-out: topic + colas SQS + filtros + FIFO (Fase 1)',
});

// Fase 2: pipeline EventBridge aislado (custom bus, reglas ricas, schema, archive,
// scheduler). Aún NO enruta hacia SNS (eso es la Fase 3).
const eventBridge = new EventBridgeStack(app, 'OrderFlow-EventBridge', {
  env,
  orderflowEnv,
  encryptionKey: foundation.encryptionKey,
  idempotencyTable: foundation.idempotencyTable,
  description: 'OrderFlow EventBridge: custom bus + content routing + schema + scheduler (Fase 2)',
});

// Fase 3: integración. Una regla del bus enruta OrderPlaced hacia el topic SNS para
// el fan-out (conecta los dos tramos) + correlation IDs end-to-end.
const integration = new IntegrationStack(app, 'OrderFlow-Integration', {
  env,
  orderflowEnv,
  bus: eventBridge.bus,
  orderTopic: snsFanout.orderTopic,
  encryptionKey: foundation.encryptionKey,
  description: 'OrderFlow integración EventBridge→SNS + correlation end-to-end (Fase 3)',
});

// Fase 4: observabilidad centralizada. Agrega las DLQs y Lambdas de todos los stacks
// para alarmas + dashboard, sin acoplar la observabilidad a los dominios.
new ObservabilityStack(app, 'OrderFlow-Observability', {
  env,
  orderflowEnv,
  encryptionKey: foundation.encryptionKey,
  deadLetterQueues: [...snsFanout.deadLetterQueues, eventBridge.ruleDlq, integration.ruleDlq],
  consumerFunctions: [...snsFanout.consumerFunctions, ...eventBridge.consumerFunctions],
  // Email opcional de alarmas vía context: -c orderflow:alarmEmail=ops@example.com
  alarmEmail: app.node.tryGetContext('orderflow:alarmEmail'),
  description: 'OrderFlow observabilidad: alarmas + dashboard (Fase 4)',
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
