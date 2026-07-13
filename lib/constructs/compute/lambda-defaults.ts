import { Duration } from 'aws-cdk-lib';
import * as lambda from 'aws-cdk-lib/aws-lambda';
import type { NodejsFunctionProps } from 'aws-cdk-lib/aws-lambda-nodejs';

/**
 * Convenciones de runtime COMPARTIDAS por todas las Lambdas del proyecto (consumidores
 * de SQS y targets de EventBridge). Un ÚNICO sitio donde subir el runtime, cambiar el
 * bundling o la arquitectura, para que no se desincronicen entre constructs.
 *
 * Decisiones:
 *  - nodejs22.x + ARM64 (Graviton): ~20% mejor precio/rendimiento.
 *  - Tracing X-Ray ACTIVE.
 *  - Bundling esbuild con `externalModules: ['@aws-sdk/*']`: el SDK v3 ya viene en el
 *    runtime → no se empaqueta (bundle y cold start menores). Powertools SÍ se empaqueta.
 */
export const LAMBDA_DEFAULTS = {
  runtime: lambda.Runtime.NODEJS_22_X,
  architecture: lambda.Architecture.ARM_64,
  handler: 'handler',
  tracing: lambda.Tracing.ACTIVE,
  memorySize: 256,
  timeout: Duration.seconds(30),
  bundling: {
    minify: true,
    sourceMap: true,
    target: 'node22',
    externalModules: ['@aws-sdk/*'],
  },
} satisfies Partial<NodejsFunctionProps>;
