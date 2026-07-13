# ADR-0002: Estructura CDK multi-stack, capa SDK reutilizable y versiones fijadas

- **Estado:** Aceptado
- **Fecha:** 2026-07-13
- **Decisores:** Equipo OrderFlow
- **Fase:** 0

## Contexto

Necesitamos una base "production-grade" sobre la que crecer por fases (SNS →
EventBridge → integración → observabilidad). Las restricciones autoimpuestas: nada
monolítico, IAM de mínimo privilegio, builds reproducibles, y auditoría de seguridad
automática. La infra es AWS CDK v2 en TypeScript; los productores/consumidores son
Lambdas/scripts con AWS SDK v3.

## Decisión

1. **Monorepo CDK multi-stack** con separación por responsabilidad:
   - `bin/` entrypoint de la App (tags globales + cdk-nag).
   - `lib/stacks/` un stack por dominio (`FoundationStack` en Fase 0; SNS, EventBridge,
     observabilidad en fases siguientes).
   - `lib/constructs/` constructs L2/L3 reutilizables (p.ej. `IdempotencyStore`).
   - `lib/aws/` capa SDK reutilizable (clientes singleton, retries, clasificación de
     errores) para Lambdas y scripts.
   - `lib/events/` contrato de tipos de eventos compartido productor↔consumidor.
   - `config/` naming y tags centralizados.
   - `docs/adr/` decisiones. `test/` CDK assertions + unit. `events/` fixtures.

2. **`FoundationStack` como base transversal**: CMK de KMS (rotación anual) y tabla
   de idempotencia (Powertools) con TTL + PITR + SSE-KMS. Cifrado e idempotencia los
   usan tanto SNS como EventBridge, así que no pertenecen a ninguno de los dos.

3. **cdk-nag (ruleset AWS Solutions) como TEST determinista** (`test/cdk-nag.test.ts`),
   no como aspecto de synth. Contexto del cambio reciente: cdk-nag v3 abandonó el
   modelo `Aspects.of(app).add(...)` de v2 y ahora sus packs son *policy validation
   plugins* de CDK. Pero esa ruta (CLI) exige que el core de CDK popule `appConstruct`
   en el contexto de validación, lo que `aws-cdk-lib 2.261.0` todavía NO hace; por eso
   registrar el plugin con `Validations.of(app).addPlugins(...)` produce un reporte
   vacío (verificado empíricamente). Solución vigente: invocar `pack.validateScope(
   stack)` desde Jest, que sí recorre el árbol hoy y falla la build ante violaciones.
   Las excepciones se marcarán con `Validations.of(scope).acknowledge({ id, reason })`
   (sustituye al `NagSuppressions` de v2) y se justificarán; ninguna en Fase 0.
   Alternativa considerada: pinnear **cdk-nag v2** (modelo `Aspects`, corre en `cdk
   synth`) — funciona pero es el major anterior; se descartó por preferir la versión
   vigente + un enganche que funcione hoy. Se migrará a la ruta del CLI cuando el core
   de CDK soporte `appConstruct`. Doc: cdk-nag → https://github.com/cdklabs/cdk-nag [verificar]

4. **Versiones FIJADAS (exactas) para runtime y tooling** en `package.json`:
   `aws-cdk-lib 2.261.0`, `aws-cdk 2.1130.0`, `cdk-nag 3.0.1`, Powertools `2.34.0`,
   AWS SDK v3 `3.1085.0`, `typescript 5.9.3`, Node runtime de Lambda `nodejs22.x`.
   Doc CDK best practices → https://docs.aws.amazon.com/cdk/v2/guide/best-practices.html [verificar]

5. **Tests sin desplegar por defecto**: `aws-cdk-lib/assertions` valida las
   propiedades de seguridad de la infra en `jest`; el deploy real es una acción
   deliberada aparte (proyecto ya bootstrappable, sin desplegar en Fase 0).

## Alternativas consideradas

- **Stack monolítico único** — más simple al inicio, pero acopla dominios, dificulta
  el mínimo privilegio y el blast radius de un `cdk deploy`. Rechazado por requisito.
- **TypeScript 7 (compilador nativo, "latest" en el registry)** — atractivo por
  velocidad, pero churn alto y compatibilidad no garantizada con `ts-jest`/toolchain
  CDK. Fijamos TypeScript 5.9.3 (estable, soportado por `typescript-eslint`).
- **Rangos con caret (`^`) en vez de versiones exactas** — menos fricción de updates,
  pero rompe la reproducibilidad exigida. Rechazado; se actualizará de forma
  deliberada (Renovate/Dependabot en Fase 4, con lockfile).
- **Cifrado con clave gestionada por AWS** — cero gestión, pero sin key policy propia
  no habilita cross-account; usamos CMK propia (detalle en un ADR de seguridad, Fase 3).

## Consecuencias

- Positivas: separación limpia, seguridad auditada desde el día 1, builds
  reproducibles, base lista para crecer sin reescrituras.
- Negativas: más ficheros/ceremonia inicial; coste mensual mínimo de la CMK (~1 USD)
  y de KMS/DynamoDB al desplegar.
- Deuda consciente: la CI (GitHub Actions) y el lockfile se añaden en Fase 4; hasta
  entonces la reproducibilidad depende de las versiones exactas del `package.json`.
