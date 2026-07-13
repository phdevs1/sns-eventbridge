/**
 * Clientes del AWS SDK v3 como SINGLETONS a nivel de módulo.
 *
 * POR QUÉ a nivel de módulo (fuera del handler):
 *  - En Lambda, el módulo se evalúa UNA vez por contenedor (durante el cold start)
 *    y se reutiliza en invocaciones "warm". Instanciar el cliente aquí amortiza el
 *    coste de crear el pool de conexiones HTTP y resolver credenciales entre miles
 *    de invocaciones. Es el patrón oficial de reutilización de recursos en Lambda.
 *    Doc: AWS Lambda Developer Guide → "Best practices" (reuse execution context)
 *    https://docs.aws.amazon.com/lambda/latest/dg/best-practices.html [verificar]
 *
 * REGLA CRÍTICA: los `.send(command)` van SIEMPRE dentro del handler, nunca aquí.
 *  - La firma SigV4 de cada request se calcula en el momento del `.send()`. Si
 *    "prepararas" o firmaras una request en la carga del módulo y la reusaras en
 *    invocaciones posteriores, la marca temporal quedaría desfasada respecto al
 *    reloj del servicio (signing time skew) y AWS la rechazaría. Reusar el CLIENTE
 *    es correcto; reusar una REQUEST firmada no lo es.
 *
 * Imports MODULARES por servicio (@aws-sdk/client-xxx) en vez del paquete
 * monolítico: minimizan el bundle y por tanto el cold start.
 */
import { EventBridgeClient } from '@aws-sdk/client-eventbridge';
import { SNSClient } from '@aws-sdk/client-sns';
import { SQSClient } from '@aws-sdk/client-sqs';
import { DynamoDBClient } from '@aws-sdk/client-dynamodb';
import { DynamoDBDocumentClient } from '@aws-sdk/lib-dynamodb';

import { baseClientConfig } from './config';

export const eventBridgeClient = new EventBridgeClient({ ...baseClientConfig });

export const snsClient = new SNSClient({ ...baseClientConfig });

export const sqsClient = new SQSClient({ ...baseClientConfig });

/**
 * DynamoDB: exponemos el DocumentClient (marshalling automático JS <-> DynamoDB).
 * Es el store de idempotencia de Powertools y de cualquier lookup de consumidores.
 */
const dynamoDbClient = new DynamoDBClient({ ...baseClientConfig });
export const dynamoDbDocumentClient = DynamoDBDocumentClient.from(dynamoDbClient);
