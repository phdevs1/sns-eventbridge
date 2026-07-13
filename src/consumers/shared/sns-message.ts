import { SQSRecord } from 'aws-lambda';

/**
 * Parsea un registro SQS que llegó desde SNS, soportando LOS DOS modos de entrega.
 *
 * ─────────────────────────────────────────────────────────────────────────────
 * EL PUNTO CLAVE (raw message delivery):
 *
 * 1) SIN raw delivery (por defecto): SNS envuelve el mensaje en un "sobre" JSON.
 *    El `record.body` de SQS es algo como:
 *      { "Type":"Notification", "MessageId":"...", "TopicArn":"...",
 *        "Message":"<TU-PAYLOAD-COMO-STRING>", "MessageAttributes":{...}, ... }
 *    → El payload real está en `.Message` (¡un STRING que hay que volver a parsear!)
 *      y los atributos vienen dentro del sobre, con forma { Type, Value }.
 *    Olvidar este doble parseo es uno de los errores más comunes con SNS→SQS.
 *
 * 2) CON raw delivery activado: SNS entrega el payload TAL CUAL. El `record.body`
 *    ES tu JSON directamente, y los atributos de SNS se mapean a
 *    `record.messageAttributes` de SQS (forma { stringValue, dataType }).
 *
 * IMPLICACIONES:
 *  - El parsing del consumidor cambia según el modo → por eso conviene un parser
 *    único y robusto como este, que detecta el sobre.
 *  - El filtrado por atributos funciona en ambos modos, pero el filtrado por PAYLOAD
 *    (MessageBody) requiere que SNS pueda ver el JSON; con raw delivery el atributo
 *    ya no viaja en el sobre, así que si un consumidor dependía de leer atributos DEL
 *    SOBRE, dejará de encontrarlos.
 * Doc: SNS Developer Guide → "Amazon SNS raw message delivery".
 * https://docs.aws.amazon.com/sns/latest/dg/sns-large-payload-raw-message-delivery.html [verificar]
 * ─────────────────────────────────────────────────────────────────────────────
 */
export interface ParsedSnsSqsRecord<T> {
  /** Payload de negocio ya parseado a objeto. */
  readonly payload: T;
  /** Atributos normalizados a `Record<string,string>` sin importar el modo. */
  readonly attributes: Record<string, string>;
  /** true si el mensaje llegó con raw message delivery (sin sobre SNS). */
  readonly wasRawDelivery: boolean;
}

interface SnsEnvelope {
  Type?: string;
  Message?: string;
  MessageAttributes?: Record<string, { Type: string; Value: string }>;
}

export function parseSnsSqsRecord<T>(record: SQSRecord): ParsedSnsSqsRecord<T> {
  const body: unknown = JSON.parse(record.body);

  if (isSnsEnvelope(body)) {
    return {
      payload: JSON.parse(body.Message) as T,
      attributes: mapEnvelopeAttributes(body.MessageAttributes),
      wasRawDelivery: false,
    };
  }

  // Raw delivery: el body es el payload; los atributos vienen en el registro SQS.
  return {
    payload: body as T,
    attributes: mapSqsAttributes(record.messageAttributes),
    wasRawDelivery: true,
  };
}

/** Un sobre SNS de notificación tiene Type="Notification" y un Message string. */
function isSnsEnvelope(
  body: unknown,
): body is Required<Pick<SnsEnvelope, 'Message'>> & SnsEnvelope {
  return (
    typeof body === 'object' &&
    body !== null &&
    (body as SnsEnvelope).Type === 'Notification' &&
    typeof (body as SnsEnvelope).Message === 'string'
  );
}

function mapEnvelopeAttributes(
  attrs: Record<string, { Type: string; Value: string }> | undefined,
): Record<string, string> {
  const out: Record<string, string> = {};
  for (const [key, value] of Object.entries(attrs ?? {})) {
    out[key] = value.Value;
  }
  return out;
}

function mapSqsAttributes(attrs: SQSRecord['messageAttributes']): Record<string, string> {
  const out: Record<string, string> = {};
  for (const [key, value] of Object.entries(attrs ?? {})) {
    if (value.stringValue !== undefined) {
      out[key] = value.stringValue;
    }
  }
  return out;
}
