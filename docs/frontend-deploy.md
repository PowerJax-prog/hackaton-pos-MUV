# Frontend: ejecución local y despliegue en Render

Frontend = React + Vite (`frontend/`), sitio estático. Backend = Express (`backend/`). Base de datos y autenticación = Supabase.
Nada de este documento contiene secretos: las variables se describen solo por nombre.

## 1. Variables

### Frontend (`frontend/.env`, públicas)

| Variable | Obligatoria | Valor |
|---|---|---|
| `VITE_API_URL` | Sí (en producción no hay valor por defecto) | URL del backend **con `/api` y sin barra final**. Local: `http://localhost:3000/api`. Render: `https://<backend>.onrender.com/api`. |
| `VITE_SUPABASE_URL` | Sí | URL del proyecto Supabase (`https://<proyecto>.supabase.co`). |
| `VITE_SUPABASE_ANON_KEY` | Sí | Clave **pública** (anon / publishable). **Nunca** la `service_role`. |

Si falta alguna, la app muestra «Falta configuración» con el nombre de la variable en lugar de apuntar en silencio a `localhost`.
Las variables `VITE_` se incrustan en el JavaScript al construir: **hay que volver a construir** tras cambiarlas.

### Backend (resumen; detalle en `docs/api-contract.md` §7 y `docs/auth-setup.md`)

`SUPABASE_URL`, `SUPABASE_SERVICE_ROLE_KEY`, `SUPABASE_ANON_KEY`, `POS_ALLOWED_USER_IDS`, `CODI_API_KEY`, `PEY_WEBHOOK_SECRET`, `MAX_SALE_TOTAL_CENTS`, `FRONTEND_URL`, `TRUST_PROXY_HOPS` (=3 en Render, obligatoria con `RENDER=true`).

### CORS: el origen exacto

El backend permite **un solo origen**: el valor de `FRONTEND_URL` (`cors({ origin: FRONTEND_URL })`). Debe coincidir **carácter por carácter** con el origen del navegador:

- Correcto: `https://kobo-pos.onrender.com`
- Incorrecto: `https://kobo-pos.onrender.com/` (barra final), `http://…` (esquema distinto), `https://www.…` (host distinto), con ruta (`/app`).
- Local: `http://localhost:5173`.

Si no coincide, el navegador bloquea las peticiones (error CORS en la consola) aunque el backend responda bien. Cada petición lleva `Authorization`, así que el navegador hace un *preflight* `OPTIONS`; el backend lo responde antes de pedir sesión. **CORS no es autenticación**: la protección real es el Bearer token y la lista `POS_ALLOWED_USER_IDS`.

## 2. Ejecutar todo en local

Requisitos: Node ≥ 20.19, un proyecto Supabase con las migraciones de `database/` aplicadas y un cajero creado (`docs/auth-setup.md` §1–3).

```bash
# Terminal 1: backend (puerto 3000)
cd backend
cp .env.example .env     # completa SUPABASE_*, POS_ALLOWED_USER_IDS, MAX_SALE_TOTAL_CENTS, etc.
npm ci
npm run dev

# Terminal 2: frontend (puerto 5173)
cd frontend
cp .env.example .env     # VITE_API_URL=http://localhost:3000/api + claves públicas de Supabase
npm ci
npm run dev
```

Abre `http://localhost:5173`, inicia sesión con el cajero, y prueba. Sin `CODI_API_KEY` el servidor arranca pero el cobro responde 503 (no se crea ningún intento). `FRONTEND_URL` del backend debe ser `http://localhost:5173`.
La cámara funciona en `localhost` y en HTTPS; en una IP de red local sin HTTPS el navegador la bloquea (usa el buscador para escribir el código).
En desarrollo (`npm run dev`) el acceso rápido incluye un catálogo de **demostración** con IDs ficticios: el backend rechazará una venta que los incluya. Ese catálogo **no se incluye** en el build de producción.

Validaciones: `cd frontend && npm run lint && npm test && npm run build` · `cd backend && npm test`.

## 3. Desplegar el frontend en Render (Static Site)

1. Render → **New → Static Site** → repositorio del proyecto (rama acordada por el equipo; no se despliega desde esta guía).
2. **Root Directory:** `frontend`
3. **Build Command:** `npm ci && npm run build`
4. **Publish Directory:** `dist`
5. **Environment:** `VITE_API_URL`, `VITE_SUPABASE_URL`, `VITE_SUPABASE_ANON_KEY` (y `NODE_VERSION` ≥ 20.19, p. ej. `22`). Se definen **antes** del primer build.
6. No hace falta regla de reescritura: la aplicación es una sola página sin rutas de URL.
7. Copia la URL resultante (`https://<sitio>.onrender.com`) y ponla **exacta** en `FRONTEND_URL` del backend; reinicia el backend.
8. Supabase Auth: no requiere URL de redirección (inicio de sesión con correo y contraseña, `detectSessionInUrl: false`). Con el registro público desactivado, solo entran usuarios creados por ti **y** presentes en `POS_ALLOWED_USER_IDS`.

El backend (Render Web Service) está documentado en `docs/api-contract.md` §7 y `docs/auth-setup.md` §5 (`TRUST_PROXY_HOPS=3`, webhook de pey, `FRONTEND_URL`).

### Comprobaciones tras desplegar

- `GET https://<backend>/api/health` → `{"status":"ok"}` (público).
- Abrir el sitio por HTTPS, iniciar sesión, y revisar en la consola que no haya errores CORS.
- Arranque en frío: Render gratuito se duerme tras ~15 min; la primera petición puede tardar hasta ~1 min (la interfaz muestra «Despertando servidor…»). Probar un pago con el servicio recién despertado.
- El bundle no debe contener claves privadas: `grep -ri "service_role\|CODI_API" frontend/dist` no debe encontrar nada.

## 4. Seguridad del cliente

- El token de Supabase lo administra `supabase-js` (no se guarda en variables globales ni logs). Solo viaja en `Authorization` hacia `VITE_API_URL`.
- Se guarda en el navegador, **por cajero**: carrito y venta pendiente (`sessionStorage`), seguimiento de ventas con QR emitido, avisos «vistos» y pagos detectados fuera de pantalla (`localStorage`). Incluye el `qrString` de una venta pendiente. Cerrar sesión voluntariamente lo borra; una sesión vencida lo conserva para recuperar la venta. En un equipo compartido, cierra siempre la sesión.
- No hay roles: todo cajero autorizado puede editar productos (ver `docs/auth-setup.md`).
