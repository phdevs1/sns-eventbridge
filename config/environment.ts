/**
 * Configuración central de entorno y convenciones de nombres/tags.
 *
 * POR QUÉ existe este módulo: en un repo multi-stack, el naming y el tagging NO
 * pueden decidirse ad-hoc en cada stack (deriva de nombres, tags de cost-allocation
 * inconsistentes). Centralizarlo aquí lo convierte en un contrato único y testeable.
 */
import { RemovalPolicy } from 'aws-cdk-lib';

export type EnvName = 'dev' | 'staging' | 'prod';

/** Namespace único de métricas custom (Powertools Metrics) en todo el sistema. */
export const METRICS_NAMESPACE = 'OrderFlow';

export interface OrderFlowEnv {
  /** Nombre lógico del entorno; entra en el nombre de cada recurso. */
  readonly envName: EnvName;
  /** Cuenta AWS (la inyecta el CLI de CDK vía CDK_DEFAULT_ACCOUNT). */
  readonly account: string | undefined;
  /** Región AWS. Por decisión del proyecto: us-east-1 (features + costo). */
  readonly region: string;
}

/** Prefijo raíz de todos los recursos con nombre explícito. */
export const RESOURCE_PREFIX = 'orderflow';

/**
 * Deriva el entorno desde variables del proceso. Usamos ORDERFLOW_ENV en vez de
 * NODE_ENV para no colisionar con la semántica de build de Node.
 */
export function getEnv(): OrderFlowEnv {
  const envName = (process.env.ORDERFLOW_ENV as EnvName | undefined) ?? 'dev';
  return {
    envName,
    account: process.env.CDK_DEFAULT_ACCOUNT,
    region: process.env.CDK_DEFAULT_REGION ?? process.env.AWS_REGION ?? 'us-east-1',
  };
}

/**
 * Nombre canónico de un recurso: `orderflow-<env>-<nombre>` (kebab-case).
 * Mantiene < 256 chars y sólo caracteres seguros para SNS/SQS/EventBridge.
 * OJO: las colas/topics FIFO deben terminar en `.fifo`; ese sufijo lo añade el
 * construct correspondiente, no esta función.
 */
export function resourceName(env: OrderFlowEnv, name: string): string {
  return `${RESOURCE_PREFIX}-${env.envName}-${name}`;
}

/**
 * Tags comunes para cost allocation y gobernanza. Se aplican a nivel de App
 * (heredan todos los stacks). El tag `Component` se añade por-stack para poder
 * desglosar costos por dominio (sns / eventbridge / observability).
 *
 * Recordatorio: para que estos tags aparezcan en Cost Explorer hay que activarlos
 * como "cost allocation tags" en Billing (acción de cuenta, no de CDK).
 */
export function commonTags(env: OrderFlowEnv): Record<string, string> {
  return {
    Project: 'OrderFlow',
    Environment: env.envName,
    ManagedBy: 'CDK',
  };
}

/**
 * Política de borrado por entorno: en prod se RETIENE el estado (evita perder datos
 * ante un `cdk destroy` accidental); en dev/staging se DESTRUYE para iterar sin
 * residuos. Centralizado para no repetir el ternario en cada stack.
 */
export function resolveRemovalPolicy(env: OrderFlowEnv): RemovalPolicy {
  return env.envName === 'prod' ? RemovalPolicy.RETAIN : RemovalPolicy.DESTROY;
}
