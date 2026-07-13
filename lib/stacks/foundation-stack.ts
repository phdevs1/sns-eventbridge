import { Stack, StackProps, RemovalPolicy, Duration, CfnOutput, Tags } from 'aws-cdk-lib';
import { Construct } from 'constructs';
import * as kms from 'aws-cdk-lib/aws-kms';
import * as dynamodb from 'aws-cdk-lib/aws-dynamodb';

import { OrderFlowEnv, resourceName } from '../../config/environment';
import { IdempotencyStore } from '../constructs/foundation/idempotency-store';

export interface FoundationStackProps extends StackProps {
  readonly orderflowEnv: OrderFlowEnv;
}

/**
 * FoundationStack: recursos TRANSVERSALES que todos los demás stacks consumen.
 *
 * POR QUÉ separarlos: cifrado e idempotencia no pertenecen a "SNS" ni a
 * "EventBridge" — los usan ambos. Aislarlos evita dependencias circulares entre
 * stacks de dominio y da un único punto de rotación/gobernanza. Los stacks de
 * Fases 1–3 recibirán `encryptionKey` e `idempotencyTable` por referencia.
 *
 * Contenido:
 *  1) CMK de KMS compartida (SSE para SNS, SQS y el archive de EventBridge).
 *  2) Tabla de idempotencia (Powertools), vía construct reutilizable.
 */
export class FoundationStack extends Stack {
  public readonly encryptionKey: kms.Key;
  public readonly idempotencyTable: dynamodb.ITable;

  constructor(scope: Construct, id: string, props: FoundationStackProps) {
    super(scope, id, props);

    const { orderflowEnv } = props;
    // En dev iteramos rápido (DESTROY); en prod protegemos el estado (RETAIN).
    const removalPolicy =
      orderflowEnv.envName === 'prod' ? RemovalPolicy.RETAIN : RemovalPolicy.DESTROY;

    // Tag de componente para desglosar costos por dominio en Cost Explorer.
    Tags.of(this).add('Component', 'foundation');

    /**
     * CMK propia (customer-managed) en lugar de la clave gestionada por AWS.
     * DIFERENCIA CLAVE:
     *  - Clave gestionada por AWS (aws/sns, aws/sqs): cero gestión, pero NO permite
     *    política de clave propia → no puedes conceder acceso cross-account ni a
     *    principals de servicio arbitrarios. Suficiente para cifrado "de casilla".
     *  - CMK propia: controlas rotación y, sobre todo, la KEY POLICY. Es lo que
     *    habilita que EventBridge/SNS (service principals) y otras cuentas puedan
     *    usar la clave para cifrar/descifrar los mensajes. Coste: ~1 USD/mes/clave +
     *    llamadas KMS. Elegida por gobernanza y por el requisito cross-account.
     * Doc: AWS KMS Developer Guide → "Customer managed keys" y "Key policies".
     * https://docs.aws.amazon.com/kms/latest/developerguide/concepts.html [verificar]
     */
    this.encryptionKey = new kms.Key(this, 'SharedKey', {
      alias: resourceName(orderflowEnv, 'shared'),
      description: 'OrderFlow shared CMK for SNS/SQS/EventBridge encryption at rest',
      // Rotación anual automática: higiene criptográfica sin intervención.
      enableKeyRotation: true,
      rotationPeriod: Duration.days(365),
      removalPolicy,
    });

    /**
     * Store de idempotencia (construct L3 reutilizable). El nombre físico se deriva
     * del naming centralizado para consistencia y cost-allocation.
     */
    const idempotency = new IdempotencyStore(this, 'IdempotencyStore', {
      tableName: resourceName(orderflowEnv, 'idempotency'),
      encryptionKey: this.encryptionKey,
      removalPolicy,
    });
    this.idempotencyTable = idempotency.table;

    // Outputs para inspección y para wiring manual/CLI durante las pruebas.
    new CfnOutput(this, 'SharedKeyArn', {
      value: this.encryptionKey.keyArn,
      description: 'ARN de la CMK compartida de OrderFlow',
      exportName: `${id}-SharedKeyArn`,
    });
    new CfnOutput(this, 'IdempotencyTableName', {
      value: this.idempotencyTable.tableName,
      description: 'Nombre de la tabla de idempotencia (Powertools)',
      exportName: `${id}-IdempotencyTableName`,
    });
  }
}
