# Nyander — Deploy / Production Runbook

Arquitectura actual (sin servidor propio 24/7):

| Pieza | Dónde vive | Notas |
|---|---|---|
| Web | Netlify (`dist/` de `expo export --platform web`) | URL pública `https://nyander-pets.netlify.app` |
| Móvil | EAS Build (APK preview/production) | `eas.json` ya apunta a Edge Functions |
| DB + Auth + Storage | Supabase (PostgreSQL, Auth, Storage, Realtime) | Proyecto debe estar `ACTIVE_HEALTHY` |
| Pagos | **Supabase Edge Function `paypal-api`** | Reemplaza al server Node (`server/` = fallback local legacy) |

> **Importante:** `EXPO_PUBLIC_*` se "hornea" en el build. Si cambia la URL del backend, hay que **re-exportar web y rebuildar APK**.

---

## 1. Supabase (base de datos y auth)

Proyecto: `chfxzyyxellkdyvwgplw` (Nyander).

- Si está pausado (`INACTIVE`): restaurar con Management API
  `POST https://api.supabase.com/v1/projects/{ref}/restore` (Bearer personal access token).
  En plan free solo pueden coexistir **2 proyectos activos**: si falla por límite, pausar otro proyecto antes (`POST .../pause`, reversible).
- Schema desde cero: ejecutar `supabase/migrations/000_super_schema.sql` y luego `999_seed_data.sql` en SQL Editor.
- Sobre una DB existente, aplicar los fixes idempotentes según corresponda:
  - `supabase/fix_signup_trigger.sql` (perfil creado por trigger, incluye `country_code`)
  - `supabase/fix_shelter_website.sql` (`profiles.website_url`)
  - `supabase/fix_adoption_notifications_and_webhooks.sql` (triggers de notificaciones + tabla `processed_webhook_events`)
  - `supabase/fix_missing_policies.sql` (RLS de conversaciones/likes)
- Auth: email/password + Google OAuth (`[auth.external.google]` en `supabase/config.toml`).
  El secret **no** va en el repo: se inyecta con `SUPABASE_AUTH_EXTERNAL_GOOGLE_SECRET` al hacer `supabase config push`.

## 2. Edge Function de pagos (`paypal-api`)

```bash
# Typecheck (Deno)
deno check supabase/functions/paypal-api/index.ts

# Secretos (nunca commitear valores; cargarlos desde tu shell/env seguro)
supabase secrets set --project-ref chfxzyyxellkdyvwgplw \
  PAYPAL_CLIENT_ID="$PAYPAL_CLIENT_ID" \
  PAYPAL_SECRET="$PAYPAL_SECRET" \
  PAYPAL_SANDBOX="$PAYPAL_SANDBOX" \
  PAYPAL_WEBHOOK_ID="$PAYPAL_WEBHOOK_ID" \
  PLATFORM_FEE_PERCENT=10 \
  CORS_ORIGINS="https://nyander-pets.netlify.app,http://localhost:8081" \
  BASE_URL="https://chfxzyyxellkdyvwgplw.supabase.co/functions/v1/paypal-api"

# Deploy
supabase functions deploy paypal-api --project-ref chfxzyyxellkdyvwgplw
```

`verify_jwt = false` está configurado para esta función (retornos de PayPal, webhook y health son públicos por diseño). Los endpoints de creación/cancelación exigen `Authorization: Bearer <access_token de Supabase>` y validan ownership (el gato pertenece al shelter, el sponsor al usuario) y montos permitidos. Los orígenes web permitidos se configuran con el secreto `CORS_ORIGINS`.

Base pública de la API:

```
https://chfxzyyxellkdyvwgplw.supabase.co/functions/v1/paypal-api
```

## 3. PayPal (sandbox → live)

1. Crear app en [developer.paypal.com](https://developer.paypal.com/dashboard/applications) (primero **Sandbox**).
2. Cargar `PAYPAL_CLIENT_ID` / `PAYPAL_SECRET` del entorno elegido como secretos (paso 2) y `PAYPAL_SANDBOX=true|false`.
3. Crear el webhook (Dashboard → tu app → Webhooks) apuntando a:

```
https://chfxzyyxellkdyvwgplw.supabase.co/functions/v1/paypal-api/webhooks/paypal
```

Eventos: `PAYMENT.CAPTURE.COMPLETED`, `BILLING.SUBSCRIPTION.ACTIVATED`, `BILLING.SUBSCRIPTION.CANCELLED`, `PAYMENT.SALE.COMPLETED`, `PAYMENT.PAYOUTS-ITEM.SUCCEEDED`, `PAYMENT.PAYOUTS-ITEM.FAILED`, `PAYMENT.PAYOUTS-ITEM.BLOCKED`.

4. Copiar el **Webhook ID** al secreto `PAYPAL_WEBHOOK_ID`. Sin ese secreto la verificación es *fail-closed* (400) salvo `ALLOW_UNVERIFIED_WEBHOOKS=true` (solo dev).
5. Probar con cuenta buyer sandbox: donación y apadrinamiento deben completar por retorno **y** por webhook sin duplicar earnings (idempotencia en `processed_webhook_events`).

> Para producción: repetir con la app **Live**, `PAYPAL_SANDBOX=false`, cuenta Business con **Payouts habilitados** y una compra real de monto mínimo + reembolso de prueba.

## 4. Web (Netlify)

```bash
# .env debe tener EXPO_PUBLIC_API_URL=<URL de la Edge Function>
npx expo export --platform web --output-dir dist
# Subir dist/ a Netlify (CLI o drag & drop): https://nyander-pets.netlify.app
```

Verificar post-deploy que el bundle no contenga `localhost:3001`.

## 5. Móvil (EAS)

`eas.json` ya define `EXPO_PUBLIC_API_URL` → Edge Function para development/preview/production.

```bash
npx eas build --platform android --profile preview   # APK instalable
npx eas build --platform android --profile production
```

## 6. Fallback local (legacy)

`server/` (Express) sigue funcionando para desarrollo local con `server/.env` (`BASE_URL=http://localhost:3001`). No usar en producción: depende de una PC encendida.

## 7. Checklist de humo (smoke test)

- [ ] `GET /functions/v1/paypal-api/health` → `status: ok`
- [ ] Login email + Google (web y Android)
- [ ] Shelter: crear/editar gato (foto, estado), ver solo los propios
- [ ] Adopter: like/pass persisten tras recargar; Cruces <1 km con GPS
- [ ] Donación sandbox completa (retorno + webhook, sin duplicar)
- [ ] Apadrinamiento sandbox + cancelación desde "Mis apadrinamientos"
- [ ] Aliado: trial / monthly / yearly

## Costos en testing

| Servicio | Estado |
|---|---|
| Supabase free | €0 (pausa por inactividad; máx. 2 proyectos free activos) |
| Edge Functions | dentro del free tier de Supabase |
| Netlify web | €0 |
| PayPal sandbox | €0 |
| **Total** | **€0/mes para pruebas** |

Para comercializar: ver `docs/PRODUCTION_PLAN.md`.
