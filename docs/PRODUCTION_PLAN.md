# Nyander — Plan de implementación para producción

Objetivo: pasar de beta técnica a **cobrar dinero real** de forma segura.
Regla: ninguna fase se declara lista sin su criterio de aceptación verificado.

## Estado al 2026-12-20

- ✅ Backend de pagos migrado a Supabase Edge Function `paypal-api` (deployada, salud OK, orden sandbox verificada).
- ✅ Web pública en Netlify y Google OAuth habilitado vía CLI (`supabase config push`).
- ⚠️ La web desplegada y el APK actuales pueden ser builds anteriores: verificar que apunten a la Edge Function.
- ⚠️ PayPal está en **sandbox**; webhook real sin configurar (`PAYPAL_WEBHOOK_ID` ausente → fail-closed).
- ⚠️ Proyecto Supabase en plan free: se pausa por inactividad y solo admite 2 proyectos activos (DiveClean quedó pausado para restaurar Nyander).

---

## Fase 0 — Higiene de release (sin esto, nada de lo demás es confiable)

- [ ] Rama `release` desde `master`; CI: `npx tsc --noEmit` + `deno check supabase/functions/paypal-api/index.ts`.
- [ ] Rotar secretos que circularon por chat/logs: token de Netlify, secret de Google OAuth si se compartió, y revisar la anon key commiteada históricamente.
- [ ] Confirmar que `.env` y `server/.env` están ignorados y sin secretos en git.
- [ ] Backup manual de la DB (dump) antes de tocar producción.

**Aceptación:** CI verde + `git ls-files` sin `.env`.

## Fase 1 — Frontends alineados con Edge Functions

- [ ] Setear `EXPO_PUBLIC_API_URL=https://chfxzyyxellkdyvwgplw.supabase.co/functions/v1/paypal-api` en `.env`, EAS envs y Netlify.
- [ ] Re-exportar web y redeployar a Netlify; verificar que el bundle **no** contenga `localhost:3001`.
- [ ] Rebuild APK preview con EAS e instalar en dispositivo físico.
- [ ] Smoke test: login email/Google, deck, ABM shelter (alta/edición/baja + estado), Cruces con GPS <1 km, mensajes, Mis apadrinamientos.

**Aceptación:** pagos sandbox funcionan desde web **y** APK sin esta PC encendida.

## Fase 2 — PayPal sandbox end-to-end

- [ ] Crear webhook sandbox → URL Edge `/webhooks/paypal`, eventos del runbook; guardar `PAYPAL_WEBHOOK_ID` como secreto.
- [ ] Donación única: completar compra → retorno OK + evento webhook procesado una sola vez (`processed_webhook_events`).
- [ ] Apadrinamiento: activar, ver pago recurrente simulado, cancelar desde la app.
- [ ] Aliado monthly y yearly: activar y verificar `status/expires_at`.
- [ ] Payout a shelter sandbox (email de prueba) y estado `payout_status` coherente.

**Aceptación:** tabla de donaciones/sponsorships sin duplicados tras reintentos de webhook.

## Fase 3 — Hardening de seguridad (bloqueante para dinero real)

Hoy la función corre con `verify_jwt = false` y los endpoints de creación confían en IDs que manda el cliente (`userId`, `shelterId`, `sponsorId`). Antes de live:

- [ ] Exigir JWT de Supabase en `create-order`, `create-subscription`, `create-sponsor-*`, `cancel-subscription`; derivar `userId` del token, nunca del body.
- [ ] Validar ownership: el sponsor pertenece al usuario; el shelter coincide con el `shelter_id` del gato; montos/monedas en allowlist con tope.
- [ ] Rate limiting por usuario/IP (p. ej. contador en DB o servicio externo) y CORS restringido a orígenes reales (web + scheme de app).
- [ ] Revisión RLS: `sponsors` INSERT no debe permitir `owner_id` ajeno; storage `cat_media` INSERT debe exigir carpeta del dueño.
- [ ] Logs sin secretos/PII; alertas ante fallos de webhook/payout.

**Aceptación:** un usuario no puede crear/cancelar pagos de otro ni repetir la misma orden.

## Fase 4 — Salida a live (dinero real)

- [ ] App PayPal **Live**: credenciales live, `PAYPAL_SANDBOX=false`, webhook live con su propio ID.
- [ ] Cuenta Business con Payouts habilitados; probar pago mínimo real + reembolso + payout.
- [ ] Dominio propio (DNS) para web y correos; SMTP propio (Resend/SES) para quitar el rate limit de emails de Supabase.
- [ ] Textos legales mínimos: términos, privacidad, reembolsos y política de payouts a refugios.
- [ ] Plan de soporte: bandeja para reclamos de donantes/refugios y procedimiento de reembolso.

**Aceptación:** €1 real entra, se descuenta el fee 10%, llega al shelter y se puede reembolsar.

## Fase 5 — Operación comercial

- [ ] Supabase **Pro** (o keepalive + runbook de restore documentado) y backups/PITR.
- [ ] Monitoreo: logs de Edge Function, errores de webhook, salud del proyecto (no dejar que vuelva a pausarse en silencio).
- [ ] Dominio + redirects de auth finales (`site_url`/`additional_redirect_urls` ya configurados vía `config.toml`).
- [ ] Métricas de negocio: conversión donación→recurrente, MRR de apadrinamientos y aliados, churn.

## Fase 6 — Crecimiento (post-lanzamiento)

- Campañas con meta/barra de progreso (tabla `campaigns` ya existe; falta UI).
- Apadrinar un **shelter** completo (no solo gatos) y matching con aliados ("tu donación se duplica hoy").
- Stripe (tarjetas + Apple/Google Pay) y MercadoPago para LatAm, detrás de la misma interfaz de pagos.
- Gamificación con medición: separar `score` (dinero) de XP; quests/streaks solo si mueven recurrencia.

---

## Evaluación: repo `arev` (OAuth 2.1/OIDC propio)

`arev` es un servidor de autorización FastAPI seguro (PKCE obligatorio, PAR, DPoP, RAR, token exchange, passkeys, Postgres, tests). **No se integra ahora**:

- Nyander ya usa Supabase Auth (email/Google) acoplado a RLS y al trigger de perfiles; reemplazarlo por Arev obligaría a reescribir auth, provisioning y validación de tokens en Edge/RLS.
- Arev todavía es v0.4, un solo commit y licencia propietaria sin archivo `LICENSE`: riesgo operativo/legal para un MVP comercial.
- Su valor futuro en Nyander sería como **API B2B para aliados/refugios** (`client_credentials`, delegación) o para ofrecer passkeys, no como reemplazo del login de consumidores.
- Sí reutilizar como referencia de hardening: PAR/DPoP/auditoría/observabilidad son el norte para la Fase 3.

## Riesgos principales

| Riesgo | Impacto | Mitigación |
|---|---|---|
| Proyecto free pausado por inactividad | Caída total del servicio | Pro o keepalive + restore documentado |
| Webhook sin verificar o duplicado | Doble acreditación a shelters | `PAYPAL_WEBHOOK_ID` + tabla de idempotencia (ya creada) |
| Endpoints sin auth de ownership | Fraude/donaciones falsas | Fase 3 antes de live |
| Builds viejas con `localhost` | Pagos rotos en móvil | Fase 1 + verificación de bundle |
| Secretos filtrados en chats | Robo de cuentas | Rotación en Fase 0 |
