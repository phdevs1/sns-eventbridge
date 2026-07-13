# OrderFlow — Amazon SNS + Amazon EventBridge (AWS CDK / TypeScript)

Plataforma de procesamiento de órdenes de e-commerce construida **como código** (AWS
CDK v2 en TypeScript, consumidores/productores en TypeScript con AWS SDK v3) cuyo
objetivo es dominar a nivel senior **Amazon SNS** (fan-out) y **Amazon EventBridge**
(enrutamiento por contenido).

> Estado del proyecto: **Fases 0–5 completadas** ✅. Sistema event-driven completo (SNS
> fan-out + EventBridge content-routing + integración + observabilidad), auditado con
> cdk-nag, con CI y documentación de estudio. Las fases 6–7 (API Gateway→EventBridge,
> Pipes, Global Endpoints) quedan como siguientes pasos opcionales. Ver
> [checklist senior](#checklist-senior) y [mapa de fases](#mapa-de-fases).

## Modelo mental (el porqué del dominio)

- **EventBridge = switchboard de entrada.** Ingesta eventos de la app y de un "SaaS de
  pagos" simulado y los **enruta por CONTENIDO** (event patterns sobre el `detail`)
  hacia distintos destinos.
- **SNS = megáfono / fan-out.** Cuando un evento debe disparar **muchos** consumidores a
  la vez (p.ej. `OrderPlaced` → inventario + facturación + email + analytics), una
  regla de EventBridge publica en un **topic SNS** que abre en abanico hacia varias
  colas **SQS**.
- **SQS = buffering + reintentos + DLQ** por consumidor. **Lambda = los consumidores.**

## Arquitectura (evoluciona por fase)

```mermaid
flowchart TB
  subgraph P[Productores]
    APP[App OrderFlow]
    PAY[SaaS de pagos simulado]
  end

  subgraph EB["EventBridge — enrutamiento por CONTENIDO"]
    BUS[(Custom bus)]
    RR{{6 reglas por contenido<br/>numeric anything-but prefix<br/>suffix wildcard exists}}
    RF{{Regla order-fanout-to-sns<br/>input transform $.detail}}
    ARC[[Archive + Replay]]
    SCH[Scheduler: reporte diario]
    REG[Schema Registry]
  end

  subgraph SNS["SNS — FAN-OUT"]
    TOP((Topic OrderPlaced))
    FIF((Topic OrderStatus .fifo))
  end

  subgraph SQS["SQS + Lambda"]
    QI[inventory] --> LI[Lambda]
    QAN[analytics] --> LAN[Lambda]
    QF[fulfillment] --> LF[Lambda]
    QAU[audit] --> LAU[Lambda]
    QS[order-status .fifo] --> LS[Lambda]
    DLQ[(DLQs por consumidor)]
  end

  subgraph OBS["Observabilidad"]
    DASH[Dashboard + alarmas]
  end

  APP -->|PutEvents| BUS
  PAY -->|PutEvents| BUS
  BUS --> RR
  BUS --> RF --> TOP
  BUS -.-> ARC
  SCH --> SR[Lambda daily-report]
  TOP --> QI & QAN & QF & QAU
  FIF --> QS
  QI & QAN & QF & QAU & QS -. reintentos .-> DLQ
  DLQ --> DASH

  %% Tramos: App/PAY→Bus→Reglas = EVENTBRIDGE; Topic→Colas = SNS; Colas→Lambda = SQS.
```

> El diagrama está **conectado y observado**: `FoundationStack` (CMK e idempotencia),
> `SnsFanoutStack` (fan-out), `EventBridgeStack` (custom bus con reglas, archive, schema
> y scheduler), `IntegrationStack` (la flecha **`Regla → Topic`**: una regla del bus
> publica `OrderPlaced` en el topic SNS con input transformation `$.detail`) y
> `ObservabilityStack` (alarmas + dashboard). Sistema completo y auditado (Fases 0–5).

## Estructura del repo

```
bin/                 entrypoint de la App CDK (tags globales + cdk-nag)
config/              naming y tags centralizados (environment.ts)
lib/
  aws/               capa SDK v3 reutilizable: clientes singleton, retries, errores
  events/            contrato de tipos de eventos (productor <-> consumidor)
  constructs/        constructs L2/L3 reutilizables (IdempotencyStore, ConsumerQueue, ConsumerFunction)
  stacks/            un stack por dominio (Foundation, SnsFanout, EventBridge, Integration, Observability)
src/consumers/       handlers Lambda (SQS y EventBridge; factories con idempotencia + Powertools)
test/                CDK assertions + unit tests (no despliegan)
events/              fixtures JSON para publicar a mano
scripts/             productores con el SDK (npm run publish:*)
docs/adr/            Architecture Decision Records
```

## Requisitos previos

- Node.js 22 (`.nvmrc`); el build local funciona también en Node ≥ 20.
- AWS CLI v2 configurado (`aws sts get-caller-identity` debe responder) para desplegar.
- Docker (para bundling de Lambdas con esbuild y para LocalStack, en fases siguientes).

## Uso

```bash
npm install                # instala dependencias (versiones fijadas)
npm run build              # type-check (tsc --noEmit)
npm test                   # CDK assertions + unit tests + auditoría cdk-nag, SIN tocar AWS
npm run synth              # sintetiza CloudFormation a cdk.out/
npm run lint               # eslint (flat config) + prettier

# Despliegue real (acción deliberada; genera costos mínimos):
npx cdk bootstrap          # una vez por cuenta/región (us-east-1)
npm run deploy             # cdk deploy --all
npm run destroy            # limpieza
```

Región por defecto: **us-east-1** (configurable con `CDK_DEFAULT_REGION`). Entorno
lógico con `ORDERFLOW_ENV` (`dev` por defecto).

## Mapa de fases

| Fase | Contenido                                                                                          | Estado |
| ---- | -------------------------------------------------------------------------------------------------- | ------ |
| 0    | Estructura, tooling, `lib/aws`, `FoundationStack`, cdk-nag, ADRs 0001/0002                         | ✅     |
| 1    | Pipeline SNS aislado (fan-out, filtros, raw delivery, FIFO, DLQ, PublishBatch, KMS) + ADR-0003     | ✅     |
| 2    | Pipeline EventBridge aislado (bus, reglas ricas, transform, schema, archive, scheduler) + ADR-0004 | ✅     |
| 3    | Integración EB→SNS + correlation IDs + ADRs 0005/0006/0007 (frontera, policies, trazabilidad)      | ✅     |
| 4    | Observabilidad (alarmas, dashboard), redrive de DLQ, CI (GitHub Actions con cdk-nag)               | ✅     |
| 5    | Guía de estudio completa, ADR-0008 (versionado), costos, diagrama final, checklist senior          | ✅     |
| 6–7  | (Opcional) API Gateway→EventBridge; Pipes y Global Endpoints                                       | ⏳     |

## Cómo probar la Fase 1 (SNS)

```bash
# 1) Desplegar (genera costos mínimos). Requiere cuenta bootstrapeada.
npx cdk bootstrap
npm run deploy

# 2) Exportar los ARNs de los topics desde los Outputs del stack.
aws cloudformation describe-stacks --stack-name OrderFlow-SnsFanout \
  --query "Stacks[0].Outputs" --output table
export ORDER_TOPIC_ARN=arn:aws:sns:us-east-1:<acct>:orderflow-dev-order-placed
export ORDER_STATUS_TOPIC_ARN=arn:aws:sns:us-east-1:<acct>:orderflow-dev-order-status.fifo

# 3) Publicar con los scripts del SDK.
npm run publish:order-placed             # orden estándar (amount 120)
npm run publish:order-placed -- premium  # premium + alto valor (999)
npm run publish:order-batch              # PublishBatch (6 en 1 llamada)
npm run publish:order-status             # secuencia FIFO PLACED→PAID→PACKED→SHIPPED

# 4) Ver el recorrido en los logs estructurados (busca por correlationId).
aws logs tail /aws/lambda/<fn> --follow --format short
```

**Qué observar (verificación del recorrido):**

- La orden **premium de alto valor** llega a _inventory_, _analytics_, _fulfillment_
  (filtro atributo `tier=premium`) y _audit_ (filtro payload `amount>=500`).
- La orden **estándar** llega sólo a _inventory_ y _analytics_ (no pasa los filtros).
- En _inventory_ verás `wasRawDelivery=false` (sobre SNS); en el resto `true` (raw).
- Reenvía la misma `idempotencyKey` (edita el script) y verás que el consumidor
  **no reprocesa** (idempotencia Powertools).

Equivalente con AWS CLI (para ver el formato crudo):

```bash
aws sns publish --topic-arn "$ORDER_TOPIC_ARN" \
  --message file://events/order-placed-premium.json \
  --message-attributes '{"tier":{"DataType":"String","StringValue":"premium"},
    "eventType":{"DataType":"String","StringValue":"OrderPlaced"}}'
```

## Cómo probar la Fase 2 (EventBridge)

```bash
# 1) Desplegar y exportar el nombre del bus (Output de OrderFlow-EventBridge).
npm run deploy
export ORDER_EVENT_BUS_NAME=orderflow-dev-bus

# 2) Ingesta con PutEvents (SDK).
npm run put:order          # VIP + internacional + alto valor + gift → dispara 4 reglas
npm run put:payment        # pago FALLIDO → regla exists
npm run put:payment -- test  # pago -TEST → regla suffix (sink de logs)
npm run put:batch          # lote mixto (órdenes + pagos) en una llamada

# 3) Ver el enrutamiento: la debug rule captura TODO el namespace a un log group.
aws logs tail /aws/lambda/<order-handler-fn> --follow --format short

# 4) Reprocesar (replay) desde el archive:
aws events start-replay --replay-name replay-1 \
  --event-source-arn <archive-arn> \
  --destination '{"Arn":"<bus-arn>"}' \
  --event-start-time <ISO> --event-end-time <ISO>
```

**Qué observar:**

- La orden VIP de `put:order` llega a `order-handler` por VARIAS reglas (numeric,
  anything-but, wildcard) y a `vip-notify` con el payload **transformado** (no el evento
  completo).
- El pago fallido llega a `payment-handler` (regla `exists`); el `-TEST` va sólo al
  **sink de logs** (regla `suffix`), no al handler.
- La **debug rule** muestra todo lo que entra al bus (verificación del recorrido).

Equivalente con AWS CLI:

```bash
aws events put-events --entries '[{"EventBusName":"orderflow-dev-bus",
  "Source":"com.orderflow.payments","DetailType":"PaymentFailed",
  "Detail":"'"$(cat events/payment-failed.json | tr -d '\n' | sed 's/"/\\"/g')"'"}]'
```

## Cómo probar la Fase 3 (integración end-to-end)

Tras `npm run deploy`, un SOLO `PutEvents` recorre **todo** el sistema:

```
put:order (PutEvents)
   → EventBridge custom bus
   → regla "order-fanout-to-sns" (input transform $.detail)
   → topic SNS OrderPlaced
   → fan-out a colas SQS
   → Lambdas consumidoras (inventory, analytics, audit…)
```

```bash
export ORDER_EVENT_BUS_NAME=orderflow-dev-bus
npm run put:order    # VIP + alto valor + gift, ahora fluye por EB→SNS→SQS→Lambda

# Seguir la MISMA orden por su correlationId en TODOS los consumidores:
aws logs start-query --log-group-names \
  /aws/lambda/<inventory-fn> /aws/lambda/<analytics-fn> /aws/lambda/<audit-fn> \
  --start-time $(date -d '-15 min' +%s) --end-time $(date +%s) \
  --query-string 'fields @timestamp, service, @message | filter correlationId = "ord-XXXX" | sort @timestamp'
```

**Qué observar:**

- La orden llega a _inventory_/_analytics_/_audit_ (payload `amount>=500`) vía EB→SNS.
- **Gotcha en acción (ADR-0005):** _fulfillment_ (filtro por ATRIBUTO `tier=premium`)
  **no** recibe por esta vía, porque EventBridge→SNS **no propaga message attributes**.
  Si publicas DIRECTO a SNS (`npm run publish:order-placed -- premium`) sí llega.
- El mismo `correlationId` aparece en los logs de todos los consumidores → trazabilidad
  end-to-end (ver ADR-0007: por qué X-Ray solo no basta en fan-out asíncrono).

## Observabilidad y operación (Fase 4)

La `ObservabilityStack` centraliza el "single pane of glass": un **dashboard** en CDK y
**alarmas** sobre las 3 señales que importan en event-driven, que notifican a un **topic
SNS de alarmas** (cifrado):

- **DLQ**: edad del mensaje más antiguo > 60s ⇒ hay un poison message pendiente de
  redrive (7 DLQs: 5 de consumidores SNS + 2 de reglas EventBridge/integración).
- **Lambda errores**: `Errors > 0` (bug o dependencia caída).
- **Lambda throttles**: `Throttles > 0` (falta de concurrencia / picos).

```bash
# Suscribir un email a las alarmas (opcional, vía context):
npm run deploy -- -c orderflow:alarmEmail=ops@example.com
# Dashboard: CloudWatch → Dashboards → orderflow-dev-dashboard
```

### Redrive de una DLQ (reprocesar poison messages)

```bash
# Devuelve los mensajes de una DLQ a su cola de origen:
npm run redrive -- arn:aws:sqs:us-east-1:<acct>:orderflow-dev-inventory-dlq
# (equivalente CLI: aws sqs start-message-move-task --source-arn <dlq-arn>)
```

**Qué hacer con un poison message** (mensaje que siempre falla):

1. Inspecciónalo en la DLQ y busca su `correlationId` en los logs del consumidor para
   entender **por qué** falla.
2. Fallo **transitorio** ya resuelto (dependencia caída) → **redrive**.
3. Fallo **permanente** (payload inválido, bug) → **NO** hagas redrive a ciegas: corrige
   productor/consumidor y sólo entonces reprocesa; o descarta (purge). Reprocesar sin
   arreglar la causa devuelve el mensaje a la DLQ (bucle).

### CI (GitHub Actions)

`.github/workflows/ci.yml` corre en cada push/PR: `lint` + `format:check` + `build` +
`test` (**incluye la auditoría cdk-nag**) + `synth`. No requiere credenciales AWS: todo
se valida en memoria.

---

## Guía de referencia: Amazon SNS y Amazon EventBridge (para estudiar)

> Guía de estudio basada en la documentación oficial de AWS. Los enlaces no
> verificados desde esta máquina se marcan `[verificar]` con su ubicación (servicio +
> sección). La parte de **EventBridge** se completa en la Fase 2 y el repaso final en
> la Fase 5.

### Amazon SNS

#### 1. Qué es y qué problema resuelve — modelo mental

SNS es un servicio de mensajería **pub/sub push**. Modelo mental: **un megáfono**. Un
_publisher_ publica UN mensaje en un **topic** y SNS lo **empuja** (push) a TODAS las
_subscriptions_ de ese topic a la vez → **fan-out**. El publisher no sabe quién
escucha (desacople total). Resuelve el problema de "cuando pasa X, avisar a N sistemas
sin que el productor conozca a los consumidores ni los llame uno a uno".

Contraste clave: SNS **empuja**; SQS es _pull_ (el consumidor sondea). Por eso el
patrón canónico es **SNS → varias colas SQS** (fan-out + buffering por consumidor).
Doc: SNS Developer Guide → "What is Amazon SNS?".
https://docs.aws.amazon.com/sns/latest/dg/welcome.html [verificar]

#### 2. Conceptos core

- **Topic**: canal lógico de publicación. Dos tipos: **Standard** (throughput alto,
  at-least-once, sin orden) y **FIFO** (orden por `MessageGroupId`, dedup, sólo entrega
  a SQS FIFO). Ver [ADR-0003](docs/adr/0003-fifo-vs-standard-order-status.md).
- **Subscription**: un endpoint suscrito a un topic. Protocolos: SQS, Lambda, HTTP/S,
  email, SMS, mobile push, Kinesis Data Firehose. En este proyecto: **SQS**.
- **Fan-out**: 1 publish → N entregas. Es la fortaleza distintiva de SNS.
- **Filter policies (filtrado en el broker)**: cada suscripción puede llevar una
  política que decide si el mensaje se le entrega. Dos ámbitos (`FilterPolicyScope`):
  - **Por ATRIBUTO** (`MessageAttributes`): filtra sobre los atributos del mensaje sin
    tocar el body. En el repo: `tier=premium` para _fulfillment_.
  - **Por PAYLOAD** (`MessageBody`): filtra sobre el CONTENIDO del JSON del mensaje. En
    el repo: `amount>=500` para _audit_. Operadores: igualdad, `anything-but`, prefix,
    numeric (rangos), `exists`, AND/OR.
    Ventaja: el consumidor que no aplica ni se invoca → ahorras costo e invocaciones.
    Doc: SNS Developer Guide → "Message filtering" y "filter policy scope".
    https://docs.aws.amazon.com/sns/latest/dg/sns-message-filtering.html [verificar]
- **Raw message delivery**: por defecto, SNS→SQS envuelve el mensaje en un **sobre
  JSON** (`{ "Type":"Notification", "Message":"<tu-payload>", ... }`) — ¡el payload va
  como STRING dentro de `.Message`! Con **raw delivery activado**, SNS entrega el
  payload TAL CUAL y mapea los atributos SNS a atributos SQS. Impacto en el consumidor:
  cambia el parsing (con sobre hay doble `JSON.parse`) y de dónde salen los atributos.
  En el repo lo demostramos en AMBOS modos (`inventory` con sobre, el resto raw) y el
  parser único está en `src/consumers/shared/sns-message.ts`.
  Doc: SNS Developer Guide → "Raw message delivery".
  https://docs.aws.amazon.com/sns/latest/dg/sns-large-payload-raw-message-delivery.html [verificar]
- **DLQ (redrive policy)**: en el patrón SNS→SQS, la DLQ suele ser de la **cola SQS**
  (tras `maxReceiveCount` recepciones fallidas). También existe DLQ a nivel de
  **suscripción SNS** (para mensajes que SNS no puede entregar). En el repo, cada cola
  tiene su DLQ dedicada.
- **PublishBatch**: publica hasta **10 mensajes** en una llamada (payload total 256 KB).
  Reduce llamadas y coste bajo carga, pero el resultado es **parcial** (`Failed[]`), a
  diferencia de `Publish`. Ver `scripts/shared/publish.ts`.

#### 3. Modelo de entrega — at-least-once ⇒ idempotencia

SNS Standard entrega **at-least-once**: un consumidor puede recibir el MISMO mensaje
más de una vez (y sin orden). Consecuencia de diseño **no negociable**: los
consumidores deben ser **idempotentes**. En el repo usamos **Powertools Idempotency**
con DynamoDB (clave = `idempotencyKey` del evento, TTL para no acumular estado). FIFO
da dedup _exactly-once_ pero sólo dentro de una ventana de 5 min → no sustituye la
idempotencia de negocio.

#### 4. Seguridad

- **Cifrado en reposo (SSE)**: topic con `masterKey` (KMS). **Gotcha crítico**: si la
  cola destino está cifrada con **CMK propia**, la _key policy_ debe permitir al
  _service principal_ `sns.amazonaws.com` usar la clave (`kms:GenerateDataKey`,
  `kms:Decrypt`), o la entrega falla. En el repo se concede explícitamente en
  `SnsFanoutStack`. Clave gestionada por AWS vs CMK propia: la CMK permite _key policy_
  (cross-account, service principals); la gestionada no. Ver más en el ADR de seguridad
  (Fase 3).
- **Cifrado en tránsito**: `enforceSSL: true` añade una policy que **deniega** publicar
  sin TLS.
- **Topic policy (resource policy)**: quién puede publicar/suscribir se controla en la
  policy del RECURSO (topic), no sólo en IAM de identidad — esto habilita cross-account.
  Detalle en el ADR de resource vs identity policies (Fase 3).

#### 5. Evolución de esquemas sin romper consumidores

Estrategia: cambios **aditivos** (añadir campos opcionales, nunca renombrar/quitar), un
campo `schemaVersion` en el `detail`, y consumidores tolerantes (ignorar campos
desconocidos). Se formaliza en el ADR de versionado (Fase 5) y se liga al Schema
Registry de EventBridge (Fase 2).

#### 6. Límites que importan en el diseño

- Fan-out por número de **subscriptions** por topic: muy alto (escala a decenas de
  miles) → SNS es ideal cuando el abanico es grande.
- PublishBatch: 10 mensajes/llamada; payload 256 KB (Publish y PublishBatch).
- TPS de `Publish`/`PublishBatch`: hay cuotas por región/tipo de topic; FIFO tiene
  límites más bajos que Standard. [verificar cifras en SNS → "Quotas"].
  Doc: SNS Developer Guide → "Amazon SNS quotas".
  https://docs.aws.amazon.com/general/latest/gr/sns.html [verificar]

#### 7. Mejores prácticas y errores comunes

- ✅ Consumidores idempotentes (at-least-once).
- ✅ DLQ por consumidor + alarmas de antigüedad (Fase 4).
- ✅ Filtrar en el broker (filter policy) en vez de recibir todo y descartar en la Lambda.
- ❌ **Usar SNS como si fuera una cola**: SNS no almacena; si no hay suscripción (o
  falla la entrega sin DLQ), el mensaje se pierde. Para buffering, SNS→SQS.
- ❌ **Olvidar el sobre JSON** al no usar raw delivery: leer `record.body` como si
  fuera el payload cuando en realidad es `{ "Message": "..." }`.
- ❌ Cifrar la cola con CMK y olvidar el permiso KMS al principal de SNS (entrega falla
  en silencio).

#### 8. Cuándo elegir SNS (y cuándo combinarlo)

- **SNS** cuando necesitas **fan-out push masivo y de baja latencia** a muchos
  suscriptores, con filtrado simple por atributo/payload.
- **EventBridge** cuando necesitas **enrutamiento por CONTENIDO** con patrones ricos,
  múltiples fuentes (incl. SaaS), archive/replay, scheduler, transformación de input.
- **Combinados** (este proyecto, Fase 3): EventBridge enruta por contenido y, cuando un
  evento debe abrir en abanico a muchos consumidores, **publica en un topic SNS**.

#### 9. Preguntas de repaso (SNS)

1. ¿Por qué un consumidor de SNS debe ser idempotente y cómo lo garantizas aquí?
2. Diferencia exacta en el `record.body` de SQS con y sin raw message delivery.
3. ¿Cuándo usarías filter policy por atributo vs por payload? Da un caso de cada uno.
4. ¿Qué se rompe si cifras la cola con una CMK pero no tocas la key policy?
5. ¿Qué garantiza un topic FIFO que uno Standard no, y qué sacrificas a cambio?
6. Límite de mensajes por `PublishBatch` y por qué su manejo de errores difiere de `Publish`.
7. ¿Por qué "usar SNS como cola" es un antipatrón?

### Amazon EventBridge

#### 1. Qué es y qué problema resuelve — modelo mental

EventBridge es un **bus de eventos serverless** con **enrutamiento por contenido**.
Modelo mental: **un switchboard / centralita**. Los productores publican eventos en un
**bus**; las **reglas** inspeccionan el CONTENIDO de cada evento (su `detail`) y deciden
a qué **targets** enviarlo, opcionalmente transformando el payload. Resuelve el
problema de "según lo que DICE el evento, mándalo a un sitio u otro", con múltiples
fuentes (tu app, SaaS de terceros, servicios de AWS) desacopladas de los destinos.

Contraste con SNS: SNS hace fan-out ciego a TODAS las suscripciones (con filtros
simples); EventBridge **decide el destino por reglas ricas** y añade archive/replay,
scheduler, schema registry y transformación de input — es un _router_, no un megáfono.
Doc: EventBridge User Guide → "What is Amazon EventBridge?".
https://docs.aws.amazon.com/eventbridge/latest/userguide/eb-what-is.html [verificar]

#### 2. Conceptos core

- **Event bus**: canal que recibe eventos. **Default** (recibe eventos de AWS) vs
  **custom** (el nuestro) vs **partner** (SaaS). Ver
  [ADR-0004](docs/adr/0004-custom-event-bus-vs-default.md).
- **Evento**: JSON con envoltura estándar (`source`, `detail-type`, `detail`, `time`,
  `region`, `account`…). El **`detail`** es tu cuerpo de negocio; las reglas casan sobre él.
- **Rule + event pattern**: la regla define un **patrón** que se compara con el evento.
  Casa por estructura y por operadores de contenido. Operadores (los del repo):
  - **numeric** (`greaterThanOrEqual`, `interval`…): rangos numéricos → alto valor.
  - **anything-but**: todo MENOS unos valores → envíos internacionales (≠ US).
  - **prefix** / **suffix**: comienza/termina por → clientes `vip-`, referencias `-TEST`.
  - **wildcard**: `*` dentro del string → SKUs `*-GIFT-*`.
  - **exists**: el campo está presente → sólo pagos con `failureReason`.
    Doc: EventBridge User Guide → "Content-based filtering with event patterns".
    https://docs.aws.amazon.com/eventbridge/latest/userguide/eb-event-patterns-content-based-filtering.html [verificar]
- **Target**: destino de una regla (Lambda, SQS, SNS, Step Functions, Logs, otro bus…).
  Una regla puede tener hasta **5 targets**. En el repo: Lambda y CloudWatch Logs.
- **Input transformation**: reescribe el payload que recibe el target (con `InputPathsMap`
  - `InputTemplate`). En el repo, la regla VIP transforma el evento a un objeto compacto
    → el target recibe OTRA forma (¡su contrato de entrada cambia!).
- **DLQ a nivel de regla**: si EventBridge no logra entregar a un target (tras los
  reintentos), el evento va a una cola DLQ configurada en el target. En el repo, la regla
  de alto valor tiene DLQ.
- **Archive + Replay**: el archive guarda los eventos que casan un patrón; luego puedes
  **reproducirlos** (replay) a las reglas del bus — clave para reprocesar tras un bug o
  un consumidor caído.
- **Schema Registry**: cataloga los esquemas de tus eventos (JSONSchema/OpenAPI), permite
  descubrirlos y generar bindings. Contrato versionable.
- **EventBridge Scheduler**: servicio de scheduling (cron/rate) desacoplado de las reglas,
  con targets universales. En el repo: reporte diario a las 06:00 UTC.

#### 3. Modelo de entrega — at-least-once ⇒ idempotencia

EventBridge entrega **at-least-once**: un target puede recibir el mismo evento más de una
vez. Igual que en SNS, los consumidores deben ser **idempotentes** (aquí, Powertools
Idempotency con la key del evento). El orden NO está garantizado (si necesitas orden, es
un caso de SNS/SQS FIFO — ver ADR-0003).

#### 4. Seguridad

- **Resource policy del bus**: quién puede `PutEvents` o crear reglas se controla en la
  policy del RECURSO (el bus), habilitando **cross-account** (otra cuenta publica en tu
  bus). Detalle en el ADR de resource vs identity (Fase 3).
- **Cifrado**: EventBridge cifra en reposo; los buses admiten CMK propia. El archive
  también puede cifrarse. Los targets (SQS/DLQ) usan su propio cifrado (nuestra CMK).
- **IAM de targets**: EventBridge asume permisos para invocar cada target (p.ej. permiso
  de invocación de Lambda que CDK añade automáticamente); el Scheduler usa un rol dedicado
  (mínimo privilegio: sólo InvokeFunction sobre la función del reporte).

#### 5. Evolución de esquemas sin romper consumidores

Cambios **aditivos** (campos opcionales nuevos), `schemaVersion` en el `detail`, y
opcionalmente versión en el `detail-type` (`OrderPlaced` → `OrderPlaced.v2`) para cambios
incompatibles, manteniendo ambas reglas un tiempo. El Schema Registry documenta cada
versión. En el repo, `sku` se añadió como campo OPCIONAL (aditivo) en la Fase 2 sin romper
la Fase 1. Estrategia formal en el ADR de versionado (Fase 5).

#### 6. Límites que importan en el diseño

- **Reglas por bus** y **targets por regla (5)**: si necesitas más de 5 destinos para un
  mismo patrón, el patrón canónico es **regla → SNS → fan-out** (¡justo la Fase 3!).
- **Tamaño de evento**: 256 KB máximo (como SNS/SQS).
- **PutEvents**: hasta **10 entradas** por llamada; hay **cuota de TPS** por región/cuenta
  (ampliable por Service Quotas). [verificar cifras en EventBridge → "Quotas"].
  Doc: EventBridge User Guide → "Amazon EventBridge quotas".
  https://docs.aws.amazon.com/eventbridge/latest/userguide/eb-quota.html [verificar]

#### 7. Mejores prácticas y errores comunes

- ✅ Custom bus por dominio; reglas específicas por `source` + `detail-type` + contenido.
- ✅ Filtrar en el patrón lo máximo posible (no invocar un target para descartar dentro).
- ✅ DLQ a nivel de regla + archive para no perder eventos y poder reprocesar.
- ❌ **Casar sobre la envoltura en vez del `detail`**: recuerda que tus datos van en
  `detail.*`, no en la raíz.
- ❌ **Esperar orden** en EventBridge (no lo garantiza).
- ❌ **Olvidar que input transformation cambia el payload del target**: el consumidor
  transformado NO recibe el evento estándar.
- ❌ Meterlo todo en el default bus (ruido, límites y permisos compartidos).

#### 8. Cuándo elegir EventBridge (y cuándo combinarlo)

- **EventBridge** cuando el ENRUTAMIENTO depende del contenido, hay múltiples fuentes
  (incl. SaaS/AWS), o necesitas archive/replay, scheduler o schema registry.
- **SNS** cuando necesitas **fan-out masivo push** a muchos suscriptores con filtros simples.
- **Combinados** (Fase 3): una regla de EventBridge enruta por contenido y publica en un
  **topic SNS** cuando el evento debe abrir en abanico a muchos consumidores (supera el
  límite de 5 targets y aprovecha el fan-out de SNS).

#### 9. Preguntas de repaso (EventBridge)

1. ¿Sobre qué parte del evento casan las reglas y por qué no sobre la raíz?
2. Da un caso de negocio para cada operador: numeric, anything-but, prefix, suffix,
   wildcard, exists.
3. ¿Qué le pasa al contrato de entrada del target cuando aplicas input transformation?
4. ¿Cómo reprocesas eventos tras un bug de un consumidor? ¿Qué necesitas configurado?
5. ¿Cuándo pasarías de "EventBridge → Lambdas" a "EventBridge → SNS → colas"? (límite y patrón)
6. ¿Por qué un custom bus y no el default?
7. Límite de entradas por `PutEvents` y por qué su manejo de errores es parcial.

## Decisiones (ADRs)

- [ADR-0001](docs/adr/0001-usar-adrs.md) — Registrar decisiones con ADRs.
- [ADR-0002](docs/adr/0002-estructura-cdk-multistack-y-tooling.md) — Estructura
  multi-stack, capa SDK y versiones fijadas.
- [ADR-0003](docs/adr/0003-fifo-vs-standard-order-status.md) — FIFO vs Standard para
  los eventos de estado de una orden.
- [ADR-0004](docs/adr/0004-custom-event-bus-vs-default.md) — Custom event bus vs
  default bus en EventBridge.
- [ADR-0005](docs/adr/0005-frontera-eventbridge-vs-sns.md) — Frontera EventBridge vs
  SNS (¿por qué cada uno dónde está?).
- [ADR-0006](docs/adr/0006-resource-vs-identity-policies.md) — Resource policies vs
  identity policies (y cross-account).
- [ADR-0007](docs/adr/0007-correlation-ids-y-trazabilidad.md) — Correlation IDs y
  trazabilidad distribuida en fan-out asíncrono.
- [ADR-0008](docs/adr/0008-versionado-y-evolucion-de-esquemas.md) — Versionado y
  evolución de esquemas de eventos.

## Conciencia de costos

Regla mental: en serverless de eventos **pagas por USO** (requests/eventos), no por
capacidad. Lo que importa a nivel de diseño es **dónde** paga cada servicio:

| Servicio                 | Dónde se paga                                                                                                                                                                                                                             | Nota de diseño                                                        |
| ------------------------ | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------- |
| **EventBridge**          | Por **evento INGERIDO** en el custom bus (por millón). El _matching_ de reglas y el nº de targets **no** se cobran aparte. Archive/replay y schema discovery tienen coste propio. Eventos de servicios AWS al **default bus** son gratis. | Añadir más targets a una regla **no multiplica** el coste por evento. |
| **SNS**                  | Por **publicación** (request) **y por ENTREGA** según endpoint. Fan-out a N colas = N entregas. **FIFO** se cobra distinto (por mensaje + payload). Entregas a SQS suelen ser sin coste extra; email/HTTP/SMS sí cuestan.                 | El coste **escala con el abanico** (nº de entregas).                  |
| **SQS**                  | Por **request** (cada API: send, receive, delete). Recibir en vacío (long polling) también cuenta. FIFO es más caro que Standard.                                                                                                         | El batching (recibir 10/llamada) reduce requests.                     |
| **Lambda**               | Por **invocación** + **duración×memoria** (GB-s). ARM64 (Graviton) ~20% más barato.                                                                                                                                                       | Filtrar en el broker evita invocaciones inútiles.                     |
| **KMS (CMK)**            | ~**$1/mes por clave** + por request de cifrado/descifrado.                                                                                                                                                                                | Una CMK compartida vs una por servicio.                               |
| **DynamoDB** (on-demand) | Por **request** (lectura/escritura). TTL borra sin coste.                                                                                                                                                                                 | Idempotencia: lecturas/escrituras por mensaje.                        |
| **CloudWatch**           | **Alarmas** (~$0.10/alarma/mes), **dashboards** (~$3/mes c/u tras los gratis), **logs** (ingesta+almacenamiento), métricas custom.                                                                                                        | 25 alarmas + 1 dashboard = coste fijo pequeño.                        |

> **La comparación clave del proyecto (EventBridge vs SNS en costo):** con EventBridge
> pagas UNA vez por ingerir el evento y el fan-out a targets es "gratis" — pero topas en
> **5 targets/regla**. Con SNS pagas por cada ENTREGA, pero escalas a miles de
> suscriptores. Por eso la combinación (EventBridge enruta → SNS reparte) equilibra:
> ingesta barata + fan-out amplio.

**Estimación (entorno `dev`, bajo volumen ~10k eventos/mes):** dominado por los costes
FIJOS (CMK ~$1 + alarmas ~$2.5 + dashboard ~$3) más unos céntimos de uso → **orden de
~$6–8/mes**. En producción, el coste variable (eventos, entregas, invocaciones) domina.
_Cifras unitarias exactas: [verificar] en las páginas de "Pricing" de cada servicio._

**Tags para cost allocation:** todos los recursos llevan `Project=OrderFlow`,
`Environment`, `ManagedBy=CDK` (a nivel de App) y `Component=<dominio>` (por stack), lo
que permite desglosar el gasto por dominio en Cost Explorer. Recuerda **activar los tags
como "cost allocation tags"** en Billing (acción de cuenta, no de CDK).

## Checklist senior

Mapa de cada requisito del proyecto a dónde está resuelto (para repaso y auditoría):

**EventBridge**

- ✅ Custom event bus — `EventBridgeStack` ([ADR-0004](docs/adr/0004-custom-event-bus-vs-default.md)).
- ✅ Reglas por contenido sobre el `detail` — 6 reglas en `EventBridgeStack`.
- ✅ Operadores ricos: prefix, suffix, numeric, anything-but, exists, wildcard — una regla c/u, justificadas.
- ✅ Input transformation — regla VIP (`vip-notify`) y regla de fan-out (`$.detail`).
- ✅ Schema Registry — `lib/stacks/schemas/` + `CfnRegistry`/`CfnSchema`.
- ✅ Archive + Replay — `bus.archive(...)` + procedimiento documentado.
- ✅ Scheduler — `CfnSchedule` (reporte diario).
- ✅ DLQ a nivel de regla — `RuleDlq` (EventBridge) y `FanoutRuleDlq` (integración).
- ✅ PutEvents en batch (≤10) + cuota TPS — `scripts/shared/put-events.ts`.

**SNS**

- ✅ Standard topic (fan-out) — `SnsFanoutStack`.
- ✅ Filter policies por atributo y por payload — fulfillment (atributo) / audit (payload).
- ✅ Fan-out a SQS con DLQ + redrive por consumidor — `ConsumerQueue`.
- ✅ Raw message delivery en ambos modos — inventory (sobre) / resto (raw); parser único.
- ✅ PublishBatch — `scripts/shared/publish.ts`.
- ✅ FIFO topic + SQS FIFO (orden) — `OrderStatusTopic` ([ADR-0003](docs/adr/0003-fifo-vs-standard-order-status.md)).

**SDK / consumidores**

- ✅ Clientes singleton a nivel de módulo, `.send()` en el handler — `lib/aws/clients.ts`.
- ✅ Imports modulares, `retryMode: adaptive`, `maxAttempts` — `lib/aws/config.ts`.
- ✅ Errores tipados transitorio/permanente — `lib/aws/errors.ts`.
- ✅ Idempotencia (Powertools + DynamoDB TTL) — factories de consumidor.
- ✅ Logging estructurado + X-Ray + métricas + partial batch failures — factories.
- ✅ Contrato de tipos compartido — `lib/events/`.

**Seguridad y gobernanza**

- ✅ SSE-KMS (CMK propia) en topics y colas — CMK compartida en `FoundationStack`.
- ✅ Resource vs identity policies + cross-account — [ADR-0006](docs/adr/0006-resource-vs-identity-policies.md).
- ✅ Evolución de esquemas sin romper consumidores — [ADR-0008](docs/adr/0008-versionado-y-evolucion-de-esquemas.md).
- ✅ Correlation IDs end-to-end — [ADR-0007](docs/adr/0007-correlation-ids-y-trazabilidad.md).
- ✅ Redrive de DLQ + poison messages — `scripts/redrive-dlq.ts` + docs.

**Nivel senior (infra)**

- ✅ CDK multi-stack + constructs reutilizables — `lib/stacks` + `lib/constructs`.
- ✅ IAM de mínimo privilegio (sin comodines salvo justificado) — grants explícitos.
- ✅ cdk-nag en el pipeline con supresiones documentadas — `test/cdk-nag.test.ts`.
- ✅ Observabilidad: alarmas + dashboard — `ObservabilityStack`.
- ✅ CI (lint + tests + synth + cdk-nag) — `.github/workflows/ci.yml`.
- ✅ Versiones fijadas + tags de cost allocation — `package.json` + `config/environment.ts`.
- ✅ Conciencia de costos — sección anterior.

**Decisión rápida (chuleta):** _¿el destino depende del CONTENIDO, hay multi-fuente, o
necesitas replay/scheduler/schema?_ → **EventBridge**. _¿fan-out masivo push, FIFO con
orden, o filtros simples?_ → **SNS**. _¿ambos?_ → **EventBridge enruta, SNS reparte**.

## Nota sobre fuentes

Las afirmaciones técnicas enlazan a la documentación oficial de AWS. Los enlaces aún
no verificados en esta máquina se marcan con `[verificar]`; describen servicio +
sección para localizarlos. Nada de URLs inventadas.
