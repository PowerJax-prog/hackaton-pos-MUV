# Autenticación del POS (Supabase Auth)

El backend exige que cada petición a `/api/products`, `/api/sales` y `/api/auth` lleve un token de **Supabase Auth** de un cajero autorizado. El webhook de pey y `/api/health` no usan esta sesión.

## Cómo funciona

1. El frontend inicia sesión (correo y contraseña) con `supabase-js` y obtiene un `access_token` (JWT).
2. Cada petición lleva `Authorization: Bearer <access_token>`.
3. `backend/src/middleware/auth.js` valida el token con el SDK oficial (`auth.getUser`) contra Supabase Auth, usando un cliente **aparte** con la clave pública. El cliente privilegiado (`service_role`) de `backend/supabase.js` no participa ni recibe la sesión del cajero.
4. Solo pasan los usuarios cuyo UUID está en `POS_ALLOWED_USER_IDS`. Estar registrado en Supabase **no** basta. Las sesiones anónimas siempre se rechazan.
5. Sin configuración completa, las rutas protegidas responden `503 AUTH_NOT_CONFIGURED` (fallan cerradas).

| Resultado | HTTP |
|---|---|
| Sin token / inválido / vencido | 401 `UNAUTHENTICATED` |
| Usuario fuera de la lista | 403 `FORBIDDEN` |
| Demasiadas solicitudes | 429 `RATE_LIMITED` (+ `Retry-After`) |
| Falta configuración | 503 `AUTH_NOT_CONFIGURED` |
| Supabase Auth no responde | 503 `AUTH_UNAVAILABLE` |

## 1. Configurar Supabase Auth (Dashboard del proyecto)

1. **Authentication → Providers → Email**: activa *Email*. Puedes dejar activada la confirmación de correo o desactivarla si creas los usuarios tú.
2. **Cierra el registro público**: Authentication → Sign In / Providers (o *Settings*) → desactiva **Allow new users to sign up**. Así nadie puede crearse una cuenta; aun así la lista blanca del backend lo protegería.
3. **Desactiva Anonymous sign-ins** (el backend los rechaza de todos modos).
4. **Authentication → Users → Add user → Create new user**: crea al cajero con correo y contraseña (marca *Auto Confirm User*).
5. Copia el **UUID** del usuario (columna *User UID*).
6. **Settings → API Keys**: copia la clave pública (**anon** o **publishable**). **Nunca** copies la `service_role` para este paso.

## 2. Variables del backend (`backend/.env` local y Environment de Render)

```
SUPABASE_URL=https://<proyecto>.supabase.co
SUPABASE_ANON_KEY=<clave pública anon/publishable>
POS_ALLOWED_USER_IDS=<uuid-cajero-1>,<uuid-cajero-2>
SUPABASE_SERVICE_ROLE_KEY=<la que ya tienes; solo backend>
TRUST_PROXY_HOPS=1        # Render; en local déjalo vacío
```

Un UUID mal escrito en `POS_ALLOWED_USER_IDS` impide arrancar el backend (error de configuración claro). Para añadir o quitar un cajero edita la lista y reinicia el servicio.

## 3. Probar desde Postman

**Obtener el token** (petición a Supabase, no al backend):

```
POST https://<proyecto>.supabase.co/auth/v1/token?grant_type=password
Headers: apikey: <SUPABASE_ANON_KEY>   Content-Type: application/json
Body:    { "email": "cajero@ejemplo.com", "password": "..." }
```

De la respuesta toma `access_token` (guárdalo en la variable `{{accessToken}}`; dura 1 hora por defecto). No lo pegues en capturas ni documentos.

**Comprobar la sesión:**

```
GET {{baseUrl}}/api/auth/me
Authorization: Bearer {{accessToken}}
→ 200 { "user": { "id": "<tu uuid>" }, "ip": "<tu IP pública>" }
```

En Postman, pestaña *Authorization* → *Bearer Token* → `{{accessToken}}` en la colección, y todas las peticiones de `docs/sales-api-postman.md` y `docs/payments-api-postman.md` la heredan.

| Prueba | Esperado |
|---|---|
| Cualquier ruta protegida sin token | 401 |
| Token alterado o vencido | 401 |
| Usuario creado en Supabase pero fuera de `POS_ALLOWED_USER_IDS` | 403 |
| `GET /api/health` sin token | 200 |
| 7 × `POST /api/sales/:id/payment` en un minuto (**usa solo con venta de prueba y sin `CODI_API_KEY` o con aprobación: puede generar QR reales**) | A partir de la 4.ª por venta: 429 |

## 4. Conectar el frontend (Verónica)

Variables públicas del frontend (`frontend/.env`, las `VITE_` son públicas): `VITE_API_URL`, `VITE_SUPABASE_URL` y `VITE_SUPABASE_ANON_KEY` (clave **pública**; nunca la `service_role`).

```js
import { createClient } from "@supabase/supabase-js"; // dependencia a coordinar con Verónica/Ulisses
export const supabase = createClient(import.meta.env.VITE_SUPABASE_URL, import.meta.env.VITE_SUPABASE_ANON_KEY);

// Login (pantalla sencilla de correo y contraseña; sin registro público)
const { data, error } = await supabase.auth.signInWithPassword({ email, password });

// Helper para el backend
export async function api(path, options = {}) {
  const { data: { session } } = await supabase.auth.getSession(); // renueva el token si hace falta
  if (!session) throw new Error("NO_SESSION");
  const res = await fetch(`${import.meta.env.VITE_API_URL}${path}`, {
    ...options,
    headers: { "Content-Type": "application/json", ...options.headers, Authorization: `Bearer ${session.access_token}` },
  });
  if (res.status === 401) { await supabase.auth.signOut(); /* volver al login */ }
  return res;
}
```

Reglas para el frontend:
- `401` → cerrar sesión y mostrar el login. `403` → "Tu usuario no tiene acceso". `429` → esperar `Retry-After` segundos. `503 AUTH_UNAVAILABLE` → reintentar manualmente; **no** reintentar automáticamente `POST …/payment`.
- No guardar el token en variables globales ni logs; `supabase-js` administra la sesión.
- El sondeo de `GET /api/sales/:id` cada 3 s (20/min) cabe en el límite de 300/min por cajero.
- `FRONTEND_URL` en el backend debe ser el origen exacto del frontend (CORS).

## 5. Render: `trust proxy` y límites por IP

Los límites por IP solo son fiables si Express sabe cuántos proxies hay delante. Render coloca **un** proxy: `TRUST_PROXY_HOPS=1` (también es el valor por defecto cuando `RENDER=true`). Con 0 todos los usuarios compartirían la IP del proxy; con un valor demasiado alto se podría falsificar `X-Forwarded-For`.

Verificación tras desplegar: `GET /api/auth/me` con tu token debe devolver tu **IP pública real** en `ip` (no una `10.x`/`172.x`). Si no, ajusta `TRUST_PROXY_HOPS`. Esta verificación es obligatoria antes de la demo.

Límites en memoria (una instancia, se reinician con el servicio): 600/min por IP antes de autenticar, 300/min por cajero, 30 ventas/min, 6 QR/min por cajero y 3 por venta, webhook 600/min por IP.

## 6. Mantenimiento de pagos estancados

Cada 60 s (y al arrancar) el backend llama a `mark_stale_creating_payments`: marca para conciliación los intentos `creating` de más de 2 minutos. **No** libera ni cancela intentos inciertos: seguirán bloqueando nuevos QR (`PAYMENT_PENDING_RECONCILIATION`) hasta resolverlos con evidencia (`resolve_uncertain_payment`, ver `docs/migration-002-runbook.md`). Desactivar con `PAYMENT_MAINTENANCE_ENABLED=false`.

## 7. Riesgos pendientes

- Cada petición valida el token contra Supabase Auth (latencia y dependencia; si cae, 503). Si molesta, pasar a verificación local con JWKS (`getClaims`).
- Un cajero autorizado puede crear/editar productos y cobrar: no hay roles (fuera del MVP). Quitar su UUID de la lista y reiniciar el backend revoca el acceso; el token vigente deja de servir al reiniciar.
- Límites en memoria: no se comparten entre instancias.
- `PEY_API_KEY_ID`: valor exacto sin verificar en el portal de pey; déjalo vacío si dudas.
