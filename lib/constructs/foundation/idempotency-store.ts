import { Construct } from 'constructs';
import { RemovalPolicy } from 'aws-cdk-lib';
import * as dynamodb from 'aws-cdk-lib/aws-dynamodb';
import * as kms from 'aws-cdk-lib/aws-kms';

/**
 * IdempotencyStore: tabla DynamoDB usada por AWS Lambda Powertools (Idempotency)
 * como store de deduplicación en los consumidores.
 *
 * POR QUÉ existe: SNS y EventBridge entregan AT-LEAST-ONCE, así que un consumidor
 * puede recibir el mismo evento >1 vez. Powertools guarda aquí la idempotencyKey ya
 * procesada (con su resultado) para cortar los duplicados. La usan TODOS los
 * consumidores → es fundacional y transversal, por eso vive fuera de los stacks de
 * SNS/EventBridge.
 * Doc: Powertools for AWS Lambda (TypeScript) → Idempotency (persistence layer).
 * https://docs.powertools.aws.dev/lambda/typescript/latest/utilities/idempotency/ [verificar]
 *
 * Esquema exigido por Powertools (DynamoDBPersistenceLayer):
 *  - Partition key `id` (String)  → la idempotencyKey (hash del payload/clave).
 *  - Atributo TTL `expiration` (Number, epoch seg) → auto-purga de registros viejos,
 *    para no acumular estado indefinidamente ni pagar por él.
 */
export interface IdempotencyStoreProps {
  /** Nombre físico de la tabla (naming centralizado en config/environment). */
  readonly tableName: string;
  /** CMK compartida del proyecto para SSE-KMS (cifrado en reposo con clave propia). */
  readonly encryptionKey: kms.IKey;
  /**
   * Política de borrado. En prod se RETIENE para no perder estado de idempotencia
   * ante un `cdk destroy` accidental; en dev se DESTRUYE para iterar sin residuos.
   */
  readonly removalPolicy: RemovalPolicy;
}

export class IdempotencyStore extends Construct {
  public readonly table: dynamodb.Table;

  constructor(scope: Construct, id: string, props: IdempotencyStoreProps) {
    super(scope, id);

    this.table = new dynamodb.Table(this, 'Table', {
      tableName: props.tableName,
      partitionKey: { name: 'id', type: dynamodb.AttributeType.STRING },
      // Atributo TTL de Powertools: DynamoDB borra el item cuando `expiration` vence.
      timeToLiveAttribute: 'expiration',
      // On-demand: el tráfico de idempotencia es espinoso e impredecible; evita
      // aprovisionar capacidad y pagar por picos. Se paga por request.
      billingMode: dynamodb.BillingMode.PAY_PER_REQUEST,
      // SSE con CMK propia (no la clave gestionada por AWS): control de rotación y
      // de permisos por key policy. Impacto: quien lea/escriba necesita kms:Decrypt.
      encryption: dynamodb.TableEncryption.CUSTOMER_MANAGED,
      encryptionKey: props.encryptionKey,
      // PITR: recuperación punto-en-el-tiempo. Requerido por cdk-nag AwsSolutions-DDB3
      // y barato como red de seguridad ante corrupción de estado.
      pointInTimeRecoverySpecification: { pointInTimeRecoveryEnabled: true },
      removalPolicy: props.removalPolicy,
    });
  }
}
