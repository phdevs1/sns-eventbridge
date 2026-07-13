/**
 * REDRIVE de una DLQ: reprocesa los mensajes de vuelta a su cola de origen.
 *   npm run redrive -- <dlq-arn> [<destino-arn>] [maxPorSegundo]
 *
 * Sin destino, SQS los devuelve a la cola de ORIGEN que designó esta DLQ (según el
 * origen de cada mensaje). Con destino, los mueve a esa cola concreta.
 *
 * QUÉ HACER CON UN POISON MESSAGE (mensaje que siempre falla):
 *   1) Inspecciónalo en la DLQ (aws sqs receive-message) y mira el log del consumidor
 *      por su `correlationId` para entender POR QUÉ falla.
 *   2) Si es un fallo TRANSITORIO ya resuelto (dependencia caída) → redrive (este script).
 *   3) Si es un fallo PERMANENTE (payload inválido, bug) → NO hagas redrive a ciegas:
 *      corrige el productor/consumidor y sólo entonces reprocesa; o descarta el mensaje
 *      (purge) si ya no aplica. Reprocesar un poison sin arreglar la causa lo devuelve
 *      a la DLQ (bucle).
 *
 * Doc: SQS Developer Guide → "Amazon SQS dead-letter queue redrive".
 * https://docs.aws.amazon.com/AWSSimpleQueueService/latest/SQSDeveloperGuide/sqs-dead-letter-queues-redrive.html [verificar]
 */
import { StartMessageMoveTaskCommand, ListMessageMoveTasksCommand } from '@aws-sdk/client-sqs';
import { sqsClient } from '../lib/aws';

async function main(): Promise<void> {
  const [sourceArn, destinationArn, maxPerSecond] = process.argv.slice(2);
  if (!sourceArn) {
    throw new Error('Uso: npm run redrive -- <dlq-arn> [<destino-arn>] [maxPorSegundo]');
  }

  const result = await sqsClient.send(
    new StartMessageMoveTaskCommand({
      SourceArn: sourceArn,
      ...(destinationArn ? { DestinationArn: destinationArn } : {}),
      ...(maxPerSecond ? { MaxNumberOfMessagesPerSecond: Number(maxPerSecond) } : {}),
    }),
  );
  // eslint-disable-next-line no-console
  console.log(`Redrive iniciado. TaskHandle: ${result.TaskHandle}`);

  // Estado de las tareas de redrive de esta DLQ.
  const tasks = await sqsClient.send(
    new ListMessageMoveTasksCommand({ SourceArn: sourceArn, MaxResults: 1 }),
  );
  // eslint-disable-next-line no-console
  console.log('Última tarea:', JSON.stringify(tasks.Results?.[0] ?? {}, null, 2));
}

main().catch((err) => {
  // eslint-disable-next-line no-console
  console.error(err);
  process.exit(1);
});
