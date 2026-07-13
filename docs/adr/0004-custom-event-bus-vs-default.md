# ADR-0004: Custom event bus vs default bus en EventBridge

- **Estado:** Aceptado
- **Fecha:** 2026-07-13
- **Decisores:** Equipo OrderFlow
- **Fase:** 2

## Contexto

Toda cuenta AWS tiene un **default event bus** que recibe automáticamente los eventos
de los servicios de AWS (CloudTrail, etc.). Nuestros eventos de dominio (`OrderPlaced`,
`PaymentFailed`, …) podrían publicarse en el default o en un **bus propio (custom)**.
Doc: EventBridge User Guide → "Event buses".
https://docs.aws.amazon.com/eventbridge/latest/userguide/eb-event-bus.html [verificar]

## Decisión

Usar un **custom event bus** (`orderflow-<env>-bus`) para todos los eventos del
dominio. Los productores publican con `PutEvents` indicando `EventBusName`.

## Alternativas consideradas

- **Default bus** — cero setup, pero:
  - Se mezcla con el tráfico de eventos de AWS de toda la cuenta (ruido, reglas que
    conviven con las de otros equipos, límites compartidos).
  - No puedes aplicarle una **resource policy** propia para habilitar cross-account de
    forma acotada (el default tiene su propia semántica de permisos).
  - Menor aislamiento de blast radius y de gobernanza.
- **Un bus por dominio (orders-bus, payments-bus)** — máximo aislamiento, pero para
  este proyecto añade routing entre buses sin beneficio; ingerimos ambas fuentes en un
  bus y las separamos por `source` en las reglas.

## Consecuencias

- Positivas:
  - Aislamiento del dominio; reglas, archive y límites propios.
  - Base para **resource policy** del bus (cross-account) — se detalla en el ADR de
    resource vs identity policies (Fase 3).
  - `PutEvents` explícito con `EventBusName` hace el destino inequívoco.
- Negativas / trade-offs:
  - Hay que crear y gobernar el bus (naming, permisos) — ya centralizado en el stack.
  - Los eventos de servicios de AWS siguen yendo al default; si algún día quisiéramos
    reaccionar a ellos y reenviarlos, habría que una regla default→custom.
