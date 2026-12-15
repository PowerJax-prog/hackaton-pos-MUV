# Autenticación del POS (Supabase Auth)

El backend exige que cada petición a `/api/products`, `/api/sales`, `/api/payment-alerts` y `/api/auth` lleve un token de **Supabase Auth** de un cajero autorizado. El webhook de pey y `/api/health` no usan esta sesión.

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
TRUST_PROXY_HOPS=3        # Render: OBLIGATORIA (si falta, el servidor no arranca); en local 0 o vacío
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
→ 200 { "user": { "id": "<tu uuid>" } }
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

**Configuración (política fail closed):**
- **Render (`RENDER=true`, lo define la plataforma):** `TRUST_PROXY_HOPS` es **obligatoria**. Si falta, está vacía o contiene un valor inválido (no entero 0-9, `true`, un CIDR, etc.) el backend **no arranca** y registra `Configuración inválida: TRUST_PROXY_HOPS ...`. Para nuestra infraestructura actual: `TRUST_PROXY_HOPS=3`.
- **Local:** `0` por defecto (variable vacía o ausente); `req.ip` es la conexión directa.
- Nunca `true` ni rangos CIDR no verificados.

**Cadena observada (pruebas manuales en la URL pública `*.onrender.com`):** la IP pública real solo se recupera con 3 saltos. Con `TRUST_PROXY_HOPS=1` `GET /api/auth/me` devolvía una IP `10.x` (salto interno de Render) y todos los clientes compartían un solo contador. Express con N saltos confía en el socket y en las N-1 últimas entradas de `X-Forwarded-For`; `req.ip` es la anterior. Los nombres exactos de los saltos intermedios (borde de Cloudflare y balanceador de Render) los deduce el equipo del log; no se verificaron contra documentación oficial.

**Resultados de las pruebas manuales:**
- `TRUST_PROXY_HOPS=3` devuelve la IP pública real (la misma que ipify).
- Un `X-Forwarded-For` falsificado, simple o múltiple, no cambió `req.ip` en la ruta pública.
- Cloudflare rechazó la petición con encabezados alternativos manipulados (`CF-Connecting-IP`, etc.); el backend tampoco los lee.
- **No probado:** acceso desde otra red distinta a la del equipo.

**Automatizado (`backend/test/trustProxy.test.js`):** 3 saltos recuperan al cliente; valores falsificados al inicio no cambian `req.ip`; `CF-Connecting-IP`/`True-Client-IP`/`X-Real-IP` se ignoran; rotar valores falsos no evade el límite por IP; clientes distintos tienen contadores distintos; con 1 salto saldría una IP interna.

### Riesgo: número fijo de saltos y rutas más cortas
`TRUST_PROXY_HOPS=3` asume que TODA petición atraviesa los 3 saltos. Un llamador que llegue al backend por una ruta con menos intermediarios controla `req.ip` si envía un `X-Forwarded-For` con 3 o más valores (probado en `trustProxy.test.js`, marcado "RIESGO DOCUMENTADO"). Efecto: puede **evadir el límite por IP** (600/min antes de autenticar, 600/min del webhook) y aparentar otra IP. NO afecta a: la autenticación (JWT + lista blanca), los límites por cajero y por venta (usan el UUID, no la IP), ni la firma del webhook.

**Rutas alternativas revisadas (en el código, sin acceso al panel de Render):**
- El servidor escucha en `0.0.0.0:$PORT` (necesario en Render). Dentro del código no hay otra forma de acceso ni se puede restringir por origen.
- **Red privada de Render:** los servicios del mismo workspace/región pueden alcanzar el backend por su nombre interno, sin pasar por el borde público. Es la ruta más corta posible y encaja con el riesgo anterior. Hoy solo la usarían servicios propios del equipo; hay que confirmar en el panel que no existen otros servicios en el workspace ni acceso privado de terceros.
- Dominio personalizado / URL `*.onrender.com`: pueden tener cadenas distintas; solo se probó la URL pública. Si se agrega un dominio propio, repetir las pruebas.
- Pendiente de verificar (no confirmado): si un servicio público de Render es alcanzable por otra vía distinta a su URL.

**Hallazgo oficial ([Render: private network](https://render.com/docs/private-network)):** los servicios web **gratuitos** pueden *enviar* peticiones a la red privada pero **no recibirlas**, y los **Static Sites** no forman parte de la red privada. Con el plan gratuito actual, el backend no es alcanzable por la red privada, de modo que la ruta corta descrita arriba no existe hoy. Esto reduce el riesgo, no lo elimina para el futuro (enlace consultado por indicación del equipo; no se releyó la página en esta sesión).

**Cuándo volver a revisar `trust proxy`:** al migrar a un plan de pago (el servicio podría recibir tráfico de la red privada), al agregar dominios personalizados, o al cambiar la infraestructura (más servicios en el workspace, otro proveedor, CDN o balanceador nuevo). Repetir entonces las pruebas manuales con un diagnóstico temporal de IP (el `PROXY_DEBUG` anterior ya se eliminó; habrá que volver a escribirlo) y volver a validar el número de saltos.

**Propuesta (no aplicada; requiere decisión del equipo antes de tocar la confianza):**
1. Aceptar el riesgo residual mientras no haya más servicios en el workspace (impacto limitado: solo el límite por IP, y requiere estar dentro de la red privada).
2. No crear servicios ni integraciones adicionales en el mismo workspace que llamen al backend por la red privada sin saberlo; si hacen falta, que no reenvíen `X-Forwarded-For` ajeno.
3. Opción más robusta: sustituir el número por una lista de rangos de confianza (CIDR) de los saltos reales, de modo que `req.ip` sea la primera dirección no confiable de derecha a izquierda sin depender del largo de la cadena. Exige conocer y mantener los rangos (borde de Cloudflare y red interna de Render) y probar cada cambio.
4. Si se añade autenticación adicional por IP o listas de bloqueo, NO basarlas en `req.ip` por sí sola.

Los límites en memoria siguen activos y sin cambios. `GET /api/auth/me` ya **no** devuelve la IP (se retiró antes del despliegue definitivo para no exponer datos de red). La cadena de 3 saltos queda cubierta por `backend/test/trustProxy.test.js` y `auth.test.js` (sonda de prueba `/api/products/_ip`, que no existe en producción). Si necesitas reconfirmarla en Render, hazlo con un registro temporal en el código que no incluya tokens, o comprobando que dos redes distintas no comparten el mismo contador de límite (429).

Límites en memoria (una instancia, se reinician con el servicio): 600/min por IP antes de autenticar, 300/min por cajero, 30 ventas/min, 6 QR/min por cajero y 3 por venta, 30 consultas/min de alertas de pago por cajero, webhook 600/min por IP.

## 6. Mantenimiento de pagos estancados

Cada 60 s (y al arrancar) el backend llama a `mark_stale_creating_payments`: marca para conciliación los intentos `creating` de más de 2 minutos. **No** libera ni cancela intentos inciertos: seguirán bloqueando nuevos QR (`PAYMENT_PENDING_RECONCILIATION`) hasta resolverlos con evidencia (`resolve_uncertain_payment`, ver `docs/migration-002-runbook.md`). Desactivar con `PAYMENT_MAINTENANCE_ENABLED=false`.

## 7. Riesgos pendientes

- Cada petición valida el token contra Supabase Auth (latencia y dependencia; si cae, 503). Si molesta, pasar a verificación local con JWKS (`getClaims`).
- **No hay roles separados de administrador y cajero** (fuera del MVP): todo usuario de `POS_ALLOWED_USER_IDS` puede cobrar **y** crear, editar o desactivar productos (incluido cambiar precios). La pantalla «Productos» del frontend es visible para todos ellos. Si se necesita separar permisos, habría que añadir una segunda lista (p. ej. `POS_ADMIN_USER_IDS`) y exigirla en `PUT`/`DELETE`/`POST /api/products`.
- Un cajero autorizado puede crear/editar productos y cobrar. Quitar su UUID de la lista y reiniciar el backend revoca el acceso; el token vigente deja de servir al reiniciar.
- Límites en memoria: no se comparten entre instancias.
- `PEY_API_KEY_ID`: valor exacto sin verificar en el portal de pey; déjalo vacío si dudas.
