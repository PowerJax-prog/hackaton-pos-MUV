# Productos, Supabase y escáner

## Configuración de datos
1. Crear un proyecto en Supabase → **SQL Editor** → ejecutar `database/001_products_sales.sql`.
2. En **Settings → API** copiar `Project URL` y la clave `service_role`.
3. `backend/.env`: `SUPABASE_URL=...` y `SUPABASE_SERVICE_ROLE_KEY=...` (solo backend, nunca en `VITE_*` ni en commits).
4. Las tablas tienen RLS activado sin políticas: solo el backend (service role) puede leerlas o escribirlas.
5. Montar la ruta en `backend/index.js` (coordinar con Ulisses):
   ```js
   app.use("/api/products", require("./routes/products"));
   ```
   En Render, añadir además `app.set("trust proxy", 1);` para que el límite de escrituras use la IP real.

## Dependencias nuevas (justificación)
- `@supabase/supabase-js` (backend): cliente oficial de Supabase, requerido por la persistencia.
- `html5-qrcode` (frontend): lectura de códigos con la cámara; librería propuesta en `CLAUDE.md` (licencia Apache-2.0).

## Frontend
- `src/api/products.js`: cliente de la API y utilidades (`pesosToCents`, `formatPrice`).
- `src/components/BarcodeScanner.jsx`: cámara + captura manual. Props `onProduct(producto)`, `onUnknown(codigo)`, `cooldownMs`.
  El mismo código se ignora durante 2.5 s y mientras hay una consulta en curso.
- `src/components/QuickProductForm.jsx`: alta rápida de un código desconocido.
- `src/components/ProductRegisterPage.jsx`: pantalla de registro (escáner + alta rápida).

Uso para la caja (Verónica):
```jsx
<BarcodeScanner onProduct={(p) => agregarAlCarrito(p)} onUnknown={(code) => avisar(code)} />
```

## Pruebas
- Backend (con Supabase falso en memoria): `cd backend && node --test test/products.test.js`
- Frontend: `cd frontend && npm run lint && npm run build`
- Pendiente de prueba manual: Supabase real, cámara en celular con HTTPS y códigos físicos (EAN-13, QR).
