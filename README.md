# OrderFlow — Amazon SNS + Amazon EventBridge (AWS CDK / TypeScript)

Plataforma de procesamiento de órdenes de e-commerce construida **como código** (AWS
CDK v2 en TypeScript, consumidores/productores en TypeScript con AWS SDK v3) cuyo
objetivo es dominar a nivel senior **Amazon SNS** (fan-out) y **Amazon EventBridge**
(enrutamiento por contenido).

> Estado del proyecto: **Fase 0 completada** (estructura, tooling, capa `lib/aws`,
> `FoundationStack`, cdk-nag, ADRs). Las fases 1–5 añaden SNS, EventBridge, la
> integración, la observabilidad y la guía de estudio. Ver [mapa de fases](#mapa-de-fases).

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
flowchart LR
  subgraph Productores
    APP[App OrderFlow<br/>SDK PutEvents]
    PAY[SaaS de pagos<br/>simulado]
  end

  subgraph EventBridge["EventBridge (enrutamiento por contenido)"]
    BUS[(Custom Event Bus)]
    R1{{Regla: OrderPlaced}}
    R2{{Regla: PaymentFailed}}
    ARC[[Archive + Replay]]
    SCH[Scheduler:<br/>reporte diario]
  end

  subgraph SNS["SNS (fan-out)"]
    TOPIC((Topic OrderPlaced))
  end

  subgraph SQS["SQS + consumidores"]
    Q1[Inventario]-->L1[Lambda]
    Q2[Facturación]-->L2[Lambda]
    Q3[Email]-->L3[Lambda]
    Q4[Analytics]-->L4[Lambda]
  end

  APP --> BUS
  PAY --> BUS
  BUS --> R1 --> TOPIC
  BUS --> R2
  BUS -.-> ARC
  SCH --> BUS
  TOPIC --> Q1 & Q2 & Q3 & Q4

  %% Nota: el tramo App→Bus→Regla es EVENTBRIDGE; Topic→Colas es SNS; Colas→Lambda es SQS.
```

> El diagrama es la **visión objetivo**; en Fase 0 sólo existe la `FoundationStack`
> (CMK + tabla de idempotencia). Cada fase materializa un tramo.

## Estructura del repo

```
bin/                 entrypoint de la App CDK (tags globales + cdk-nag)
config/              naming y tags centralizados (environment.ts)
lib/
  aws/               capa SDK v3 reutilizable: clientes singleton, retries, errores
  events/            contrato de tipos de eventos (productor <-> consumidor)
  constructs/        constructs L2/L3 reutilizables (IdempotencyStore, ...)
  stacks/            un stack por dominio (FoundationStack, ...)
test/                CDK assertions + unit tests (no despliegan)
events/              fixtures JSON para publicar a mano
scripts/             productores con el SDK (npm run publish:*) — fases siguientes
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

| Fase | Contenido | Estado |
|------|-----------|--------|
| 0 | Estructura, tooling, `lib/aws`, `FoundationStack`, cdk-nag, ADRs 0001/0002 | ✅ |
| 1 | Pipeline SNS aislado (fan-out, filtros, raw delivery, FIFO, DLQ, PublishBatch, KMS) | ⏳ |
| 2 | Pipeline EventBridge aislado (bus, reglas ricas, transform, schema, archive, scheduler) | ⏳ |
| 3 | Integración EB→SNS + correlation IDs + ADRs de frontera y de policies | ⏳ |
| 4 | Observabilidad (alarmas, dashboard), redrive de DLQ, CI con cdk-nag | ⏳ |
| 5 | Guía de estudio completa, ADR de versionado de esquemas, checklist senior | ⏳ |
| 6–7 | (Opcional) API Gateway→EventBridge; Pipes y Global Endpoints | ⏳ |

## Guía de referencia: Amazon SNS y Amazon EventBridge (para estudiar)

> Esta sección se desarrolla en profundidad en las Fases 1, 2 y 5 (una parte por
> servicio, con conceptos core, modelo de entrega, seguridad, límites, best practices,
> errores comunes y preguntas de repaso), citando la documentación oficial de AWS.
> _Placeholder en Fase 0._

## Decisiones (ADRs)

- [ADR-0001](docs/adr/0001-usar-adrs.md) — Registrar decisiones con ADRs.
- [ADR-0002](docs/adr/0002-estructura-cdk-multistack-y-tooling.md) — Estructura
  multi-stack, capa SDK y versiones fijadas.

## Nota sobre fuentes

Las afirmaciones técnicas enlazan a la documentación oficial de AWS. Los enlaces aún
no verificados en esta máquina se marcan con `[verificar]`; describen servicio +
sección para localizarlos. Nada de URLs inventadas.
