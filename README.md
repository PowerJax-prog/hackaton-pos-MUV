<div align="center">

<img src="frontend/public/favicon.svg" alt="MUVPOS logo" width="96" height="96" />

# MUV**POS**

### Scan. Charge. Done. · Escanea. Cobra. Listo.

Point of sale for small Mexican businesses, with CoDi payments through pey.<br />
Punto de venta para pequeños negocios mexicanos, con cobros CoDi mediante pey.

![React](https://img.shields.io/badge/React-19-20232A?logo=react&logoColor=61DAFB)
![Vite](https://img.shields.io/badge/Vite-8-646CFF?logo=vite&logoColor=white)
![Tailwind CSS](https://img.shields.io/badge/Tailwind_CSS-4-06B6D4?logo=tailwindcss&logoColor=white)
![Node.js](https://img.shields.io/badge/Node.js-Express_5-339933?logo=nodedotjs&logoColor=white)
![Supabase](https://img.shields.io/badge/Supabase-PostgreSQL-3ECF8E?logo=supabase&logoColor=white)
![Render](https://img.shields.io/badge/Deployed_on-Render-46E3B7?logo=render&logoColor=black)

**Hackatón México**

[Español](#español) · [English](#english) · [Live app / Aplicación desplegada](#live-app--aplicación-desplegada)

</div>

---

## Live app / Aplicación desplegada

> **Deployed app / Aplicación desplegada:** <https://muvpos.onrender.com/>
>
> Access requires a cashier account created by the business owner (there is no public sign-up).
> El acceso requiere una cuenta de cajero creada por el dueño del negocio (no hay registro público).

Repository / Repositorio: <https://github.com/PowerJax-prog/hackaton-pos-MUV>

---

<a id="español"></a>

# Español

[Jump to English ↓](#english)

**Contenido:**
[Problema](#el-problema) ·
[Propuesta de valor](#propuesta-de-valor) ·
[Funcionalidades](#funcionalidades-implementadas) ·
[Arquitectura](#arquitectura) ·
[Flujo de pago CoDi](#flujo-de-pago-codi) ·
[Stack](#stack-tecnológico) ·
[Repositorio](#estructura-del-repositorio) ·
[Seguridad](#seguridad-y-mecanismos-de-protección) ·
[Instalación](#instalación-local) ·
[Variables](#variables-de-entorno) ·
[Pruebas](#pruebas-automatizadas) ·
[Validación](#validación-con-usuarios) ·
[Limitaciones](#limitaciones-actuales) ·
[Hoja de ruta](#hoja-de-ruta) ·
[Equipo](#equipo-de-desarrollo)

## El problema

Muchos pequeños negocios en México (tienditas, puestos, comercios de barrio) siguen cobrando a mano: suman precios en una calculadora, llevan notas en papel y confirman las transferencias mirando un teléfono. Esto es lento, propenso a errores y dificulta comprobar que un pago realmente llegó. Los sistemas de punto de venta comerciales suelen requerir equipo dedicado, como lector de códigos de barras o terminal de tarjetas, además de contratos o comisiones que un negocio pequeño quizá no quiera asumir.

## Propuesta de valor

MUVPOS convierte un celular o una computadora en una caja registradora:

- **La cámara es el lector de códigos de barras.** Sin hardware adicional.
- **El cobro es con CoDi.** El cliente paga desde su app bancaria escaneando un QR; el dinero llega directo a la cuenta del negocio.
- **La venta la confirma la red bancaria, no el cajero.** Una venta pasa a *pagada* solo cuando el servidor verifica una notificación firmada del proveedor de pagos.
- **Recibo digital** que se comparte por WhatsApp o correo.

## Funcionalidades implementadas

Todo lo de esta lista existe en el código y está respaldado por la documentación de `docs/`.

**Productos y escáner**
- Registrar, buscar, editar, desactivar y reactivar productos (nombre, código de barras, precio). Catálogo paginado con búsqueda y filtro de estado.
- Escaneo de códigos de barras con la cámara (`html5-qrcode`), con protección contra lecturas duplicadas accidentales y captura manual del código.
- Registro rápido cuando el código escaneado no está en el catálogo.

**Carrito y caja**
- Agregar, quitar y cambiar cantidades; el total se actualiza al momento.
- Nombre del cliente opcional (solo se guarda en el navegador; la API no lo recibe ni lo almacena).
- El servidor recalcula precios y total desde la base de datos. Nunca se confía en el total enviado por el navegador. Los importes se guardan como centavos enteros.

**Pago CoDi**
- Creación de venta pendiente y generación del QR CoDi mediante la API de pey, desde el backend.
- Referencia de pago única por intento, persistida y asociada a la venta; protección contra doble clic y reintentos.
- Vencimiento del QR (6 minutos por defecto) y estado de venta `expired`.
- Consulta automática del estado de pago mientras el QR está en pantalla.
- Verificación del webhook (firma, referencia, importe) y actualización atómica e idempotente de la venta.
- Manejo de pagos tardíos, pagos repetidos sobre el mismo QR e importes que no coinciden, mostrados como alertas al cajero para revisión manual (el sistema no hace devoluciones).
- Tarea en segundo plano que marca para conciliación los intentos de pago que quedaron en estado incierto, sin liberarlos.

**Recibo y acceso**
- Recibo con folio, fecha, artículos, total y estado, disponible solo para ventas confirmadas como pagadas; se comparte con enlaces `wa.me` y `mailto`.
- Inicio de sesión del cajero con Supabase Auth y lista de usuarios autorizados.
- Interfaz responsiva diseñada primero para móvil.

> No implementado (ver [Hoja de ruta](#hoja-de-ruta)): PWA instalable, inventario avanzado, reportes, roles, múltiples negocios.

## Arquitectura

```mermaid
flowchart LR
    subgraph Client["Dispositivo del cajero (celular o computadora)"]
        UI["SPA React + Vite<br/>carrito, escáner, recibo"]
        CAM["Cámara<br/>html5-qrcode"]
        CAM --> UI
    end

    subgraph Render["Render"]
        FE["Static Site<br/>(frontend)"]
        API["Web Service<br/>Node.js + Express"]
    end

    subgraph Supabase["Supabase"]
        AUTH["Supabase Auth"]
        DB[("PostgreSQL<br/>productos, ventas, artículos,<br/>pagos, eventos de pago")]
    end

    PEY["API de pey<br/>QR CoDi"]
    BANK["App bancaria<br/>del cliente"]

    FE -. sirve .-> UI
    UI -- "inicio de sesión" --> AUTH
    UI -- "HTTPS + token Bearer" --> API
    API -- "valida token" --> AUTH
    API -- "service role, RPC" --> DB
    API -- "POST /codi/qr" --> PEY
    BANK -- "paga el QR" --> PEY
    PEY -- "webhook firmado" --> API
```

Decisiones clave:
- Las reglas de negocio y todos los secretos viven en el backend. El frontend solo contiene claves públicas.
- Las transiciones críticas del pago se ejecutan como funciones de base de datos (RPC), de modo que son atómicas e idempotentes sin importar cuántas veces llegue un evento.

## Flujo de pago CoDi

```mermaid
sequenceDiagram
    autonumber
    actor C as Cajero
    participant F as Frontend
    participant B as Backend (Express)
    participant D as Supabase (PostgreSQL)
    participant P as API de pey
    actor K as Cliente (app bancaria)

    C->>F: Escanea productos y pulsa "Cobrar"
    F->>B: POST /api/sales (IDs de producto + cantidades)
    B->>D: Lee precios, calcula total, guarda venta pendiente
    B-->>F: Venta (pending)
    F->>B: POST /api/sales/:id/payment
    B->>D: Registra intento de pago con referencia única
    B->>P: POST /codi/qr (amount, concept, expiration, numRef)
    P-->>B: QR CoDi
    B->>D: Asocia el QR a la venta
    B-->>F: Datos para mostrar el QR
    F-->>C: Muestra el QR en pantalla

    loop Mientras la venta está pendiente
        F->>B: GET /api/sales/:id
        B-->>F: status = pending
    end

    K->>P: Escanea el QR y paga desde su app bancaria
    P->>B: POST /api/webhooks/pey (evento firmado)
    B->>B: Verifica firma Standard Webhooks sobre el cuerpo sin procesar
    B->>D: RPC atómica: valida referencia e importe, marca pagada
    B-->>P: 200 OK

    F->>B: GET /api/sales/:id
    B-->>F: status = paid
    F-->>C: Pago confirmado + recibo (WhatsApp / correo)
```

Generar o escanear un QR nunca marca una venta como pagada, ni tampoco ninguna acción del frontend.

## Stack tecnológico

| Capa | Tecnología |
|---|---|
| Frontend | React 19, Vite 8, Tailwind CSS 4, `html5-qrcode`, `qrcode`, `lucide-react`, `@supabase/supabase-js` |
| Backend | Node.js (≥ 24), Express 5, CommonJS, `cors`, `dotenv`, `standardwebhooks`, `@supabase/supabase-js` |
| Base de datos y autenticación | Supabase (PostgreSQL con Row Level Security, Supabase Auth) |
| Pagos | API de pey (QR CoDi) y webhooks firmados |
| Calidad | Ejecutor de pruebas nativo de Node (`node --test`), Oxlint |
| Hosting | Render Static Site (frontend), Render Web Service (backend) |

## Estructura del repositorio

```text
.
├── backend/                 API Express (CommonJS)
│   ├── index.js             Punto de entrada y ensamblaje de dependencias
│   ├── routes/              Router de productos
│   ├── src/
│   │   ├── app.js           Ensamblado: webhook, CORS, autenticación, límites, rutas
│   │   ├── config/          Carga y validación de variables de entorno
│   │   ├── integrations/pey Cliente de la API de pey y verificación de firma del webhook
│   │   ├── middleware/      Autenticación y límite de solicitudes
│   │   ├── routes/          Rutas de ventas, alertas de pago y webhook
│   │   ├── services/        Lógica de ventas, pagos, webhook y alertas
│   │   ├── jobs/            Mantenimiento de intentos de pago estancados
│   │   └── lib/             Conversión de dinero, errores, resumen de pago
│   └── test/                Pruebas automatizadas (Supabase falso en memoria)
├── frontend/                Aplicación React + Vite
│   ├── public/              Favicon / logotipo
│   └── src/
│       ├── components/      Escáner, carrito, modal de pago, recibo, productos...
│       ├── hooks/           Autenticación, seguimiento de venta, alertas de pago...
│       ├── services/        Cliente de la API y de Supabase
│       └── utils/           Totales, deduplicación de lecturas, formato (+ pruebas)
├── database/                Migraciones SQL, diagnósticos y pruebas de base de datos
└── docs/                    Contrato de API, autenticación, webhooks, despliegue, guías
```

## Seguridad y mecanismos de protección

- **Autenticación:** todas las rutas, salvo `GET /api/health` y el webhook, exigen un token de Supabase Auth validado en el servidor. Registrarse en Supabase **no** da acceso: solo se aceptan los ID de usuario de `POS_ALLOWED_USER_IDS`. Con configuración incompleta las rutas protegidas se bloquean (503).
- **Autenticidad del webhook:** firma verificada con el SDK oficial de Standard Webhooks sobre el cuerpo sin procesar; se rechazan marcas de tiempo fuera de ±5 minutos. Se comprueban referencia, importe y estado antes de marcar una venta como pagada.
- **Pagos atómicos e idempotentes:** los cambios de estado se ejecutan en funciones de base de datos; las restricciones de unicidad en referencias de pago e ID de eventos evitan duplicados.
- **Sin confiar en el navegador:** precios y totales se calculan en el servidor; el total máximo por venta se exige en el backend y en la base de datos (`MAX_SALE_TOTAL_CENTS`).
- **Secretos:** las claves de pey y la `service_role` de Supabase viven solo en variables de entorno del backend. Al navegador solo llegan valores públicos `VITE_`.
- **Límite de solicitudes:** por IP, por usuario, por creación de venta y por solicitud de QR (el más estricto, porque cada QR es un cobro).
- **CORS** restringido al origen exacto del frontend (no sustituye a la autenticación).
- **Base de datos:** Row Level Security activado; el backend es el único cliente con acceso a los datos. Consultas parametrizadas, validación de entradas y restricciones `CHECK` de consistencia.
- **IP del cliente detrás de proxies:** `TRUST_PROXY_HOPS` es obligatoria en Render (el servidor no arranca sin ella), de modo que los límites no se evaden fácilmente con encabezados `X-Forwarded-For` falsificados. Esto se validó bajo la configuración de proxy evaluada (3 saltos en Render); si cambia la topología del hosting, debe volver a verificarse.
- **Privacidad:** las respuestas de la API y los registros evitan datos del cliente, datos bancarios, tokens y cuerpos crudos de webhooks; `x-powered-by` está desactivado.

Detalles: [`docs/auth-setup.md`](docs/auth-setup.md), [`docs/webhooks-pey.md`](docs/webhooks-pey.md), [`docs/api-contract.md`](docs/api-contract.md).

## Instalación local

**Requisitos:** Git, Node.js ≥ 24 (backend; el frontend requiere ≥ 20.19), un proyecto de Supabase y, para cobrar de verdad, una cuenta de pey con una API key.

### 1. Clonar

Igual en todos los sistemas:

```bash
git clone https://github.com/PowerJax-prog/hackaton-pos-MUV.git
cd hackaton-pos-MUV
```

### 2. Base de datos y cuenta de cajero

1. En Supabase → **SQL Editor**, ejecuta `database/001_products_sales.sql` y después `database/002_sales_payments.sql` (lee antes [`docs/migration-002-runbook.md`](docs/migration-002-runbook.md)).
2. Crea el usuario cajero en Supabase Authentication y anota su UUID. Pasos completos: [`docs/auth-setup.md`](docs/auth-setup.md).

### 3. Archivos de entorno

| Windows (PowerShell) | Linux / macOS |
|---|---|
| `Copy-Item backend\.env.example backend\.env` | `cp backend/.env.example backend/.env` |
| `Copy-Item frontend\.env.example frontend\.env` | `cp frontend/.env.example frontend/.env` |

Edita ambos archivos con tus propios valores (ver [Variables de entorno](#variables-de-entorno)). Nunca los subas al repositorio.

### 4. Backend (puerto 3000)

Windows, Linux y macOS:

```bash
cd backend
npm ci
npm run dev
```

### 5. Frontend (puerto 5173)

En una segunda terminal:

```bash
cd frontend
npm ci
npm run dev
```

Abre <http://localhost:5173> e inicia sesión con la cuenta de cajero.

**Notas**
- Sin `CODI_API_KEY` el servidor arranca, pero el cobro responde 503 y no se crea ningún intento.
- La cámara funciona en `localhost` y por HTTPS. En una IP de red local sin HTTPS el navegador la bloquea; usa la captura manual del código.
- pey necesita una URL pública HTTPS para entregar webhooks, así que la confirmación completa del pago requiere un backend desplegado (o un túnel). En local, el flujo de pago está cubierto por las pruebas automatizadas.
- Build de producción: `npm --prefix frontend run build` (desde la raíz del repositorio). Guía de despliegue: [`docs/frontend-deploy.md`](docs/frontend-deploy.md).

## Variables de entorno

Solo valores de ejemplo. Copia desde `backend/.env.example` y `frontend/.env.example`.

### Públicas (frontend, `frontend/.env`)

Terminan en el paquete que recibe el navegador. Nunca pongas secretos aquí.

```dotenv
VITE_API_URL=http://localhost:3000/api
VITE_SUPABASE_URL=https://<proyecto>.supabase.co
VITE_SUPABASE_ANON_KEY=<clave-publica-anon>
```

### Privadas (backend, `backend/.env`)

```dotenv
# Servidor
PORT=3000
FRONTEND_URL=http://localhost:5173
TRUST_PROXY_HOPS=0                      # 3 en Render (obligatoria allí)

# pey / CoDi
CODI_API_KEY=<tu-api-key-de-pey>
PEY_WEBHOOK_SECRET=<whsec_tu-secreto-de-webhook>
PEY_API_BASE_URL=https://api.pey.mx
PEY_TIMEOUT_MS=10000
PEY_BANK_ACCOUNT_ID=                    # opcional; vacía si hay duda
PEY_API_KEY_ID=                         # opcional; vacía si hay duda

# Ventas
PAYMENT_EXPIRATION_SECONDS=360
MAX_SALE_TOTAL_CENTS=100000             # $1,000 MXN, provisional

# Supabase (solo servidor)
SUPABASE_URL=https://<proyecto>.supabase.co
SUPABASE_SERVICE_ROLE_KEY=<clave-service-role>
SUPABASE_ANON_KEY=<clave-publica-anon>
POS_ALLOWED_USER_IDS=<uuid-1>,<uuid-2>

# Mantenimiento
PAYMENT_MAINTENANCE_ENABLED=true
```

No definas `PEY_BANK_ACCOUNT_ID` ni `PEY_API_KEY_ID` con un valor que no hayas verificado en el portal de pey: un valor incorrecto rechaza pagos reales (ver [`docs/webhooks-pey.md`](docs/webhooks-pey.md)).

## Pruebas automatizadas

Ejecuta desde la raíz del repositorio (mismos comandos en Windows, Linux y macOS, después de `npm ci` en cada carpeta):

```bash
# Backend: 274 pruebas
npm --prefix backend test

# Frontend: lint, 12 pruebas y build de producción
npm --prefix frontend run lint
npm --prefix frontend test
npm --prefix frontend run build

# Auditoría de dependencias de producción (backend)
npm --prefix backend audit --omit=dev
```

| Verificación | Resultado |
|---|---|
| Pruebas del backend | 274 exitosas |
| Pruebas del frontend | 12 exitosas |
| **Total** | **286 exitosas** |
| Lint | Sin errores |
| Build de producción | Exitoso |
| `npm audit --omit=dev` (backend) | 0 vulnerabilidades reportadas |
| Dependencias de desarrollo | 2 vulnerabilidades moderadas pendientes, relacionadas con `nodemon` y `minimatch`, ambas en el árbol de dependencias de **desarrollo** (no se instalan en producción) |

Las pruebas del backend usan un Supabase falso en memoria y mocks de pey; no mueven dinero. Además, la integración CoDi mediante pey **se probó de principio a fin con dinero real**, y tanto el backend como el frontend están desplegados en Render.

## Validación con usuarios

Esta es una **validación preliminar**, no un estudio formal. Tres usuarias externas al equipo probaron MUVPOS:

- Necesitaron una breve explicación inicial.
- Comprendieron rápidamente el funcionamiento.
- Pudieron agregar productos y generar códigos QR de cobro.
- Un integrante del equipo realizó el pago real.
- Una participante expresó que utilizaría MUVPOS en su negocio.
- Hallazgo: hace falta facilitar el registro de productos que no tienen código de barras.

No se recopilaron métricas cuantitativas ni se afirman conclusiones sobre el ajuste al mercado.

## Limitaciones actuales

- Aún no es cómodo registrar productos sin código de barras (identificado en las pruebas con usuarias).
- Un solo nivel de acceso: cualquier usuario autorizado es cajero con todos los permisos. Las cuentas se crean manualmente en Supabase; no hay registro autoservicio.
- Un solo negocio por despliegue.
- Sin reportes, inventario avanzado ni devoluciones. Los pagos adicionales o con importe distinto se señalan para atención manual.
- El límite de solicitudes se guarda en memoria, válido solo para una instancia del backend.
- En el plan gratuito de Render el backend puede suspenderse por inactividad, por lo que la primera solicitud o el primer webhook pueden tardar. La política de reintentos de webhooks de pey no está publicada; conviene confirmar el comportamiento desde un arranque en frío antes de depender de él.
- El total máximo por venta por defecto ($1,000 MXN) es provisional.
- No es una PWA instalable.
- Quedan dos vulnerabilidades moderadas (`nodemon`, `minimatch`) en el árbol de dependencias de desarrollo; `npm audit --omit=dev` no reporta ninguna para producción.

## Hoja de ruta

Son mejoras **futuras**; hoy no están implementadas.

- Generación de códigos internos para productos sin código de barras.
- Tutorial interactivo para usuarios nuevos.
- Separación de permisos entre administradores y cajeros.
- Reportes y estadísticas de ventas.
- Gestión de múltiples negocios.
- Mejoras en la conciliación de pagos.

## Equipo de desarrollo

| Integrante | Contribución |
|---|---|
| **Martín** | Gestión de productos, catálogo y escáner |
| **Verónica** | Interfaz del punto de venta, carrito y recibos |
| **Ulisses** | Backend, integración CoDi, webhooks, seguridad e integración general |

## Capturas de pantalla

| Inicio de sesión | Carrito | Escáner |
|:---:|:---:|:---:|
| <img src="docs/images/login.png" alt="Pantalla de inicio de sesión de MUVPOS" width="260" /> | <img src="docs/images/pos-cart.png" alt="Carrito con productos" width="180" /> | <img src="docs/images/scanner.png" alt="Escáner de códigos de barras con cámara" width="180" /> |

| Catálogo | QR CoDi | Recibo |
|:---:|:---:|:---:|
| <img src="docs/images/products.png" alt="Catálogo de productos" width="180" /> | <img src="docs/images/payment-qr.png" alt="QR de pago CoDi" width="180" /> | <img src="docs/images/receipt.png" alt="Recibo tras el pago confirmado" width="180" /> |

## Documentación, licencia y créditos

- Documentación: [`docs/api-contract.md`](docs/api-contract.md) · [`docs/auth-setup.md`](docs/auth-setup.md) · [`docs/webhooks-pey.md`](docs/webhooks-pey.md) · [`docs/payment-alerts.md`](docs/payment-alerts.md) · [`docs/frontend-deploy.md`](docs/frontend-deploy.md) · [`docs/products-scanner.md`](docs/products-scanner.md)
- **Licencia:** todavía no se ha asignado una licencia al proyecto.
- **Asistencia de IA:** se utilizó Claude Code (Anthropic) como herramienta de asistencia durante el desarrollo. El equipo es responsable del contenido final.
- Componentes de terceros: React, Vite, Tailwind CSS, Express, Supabase, `html5-qrcode` (Apache-2.0), `qrcode`, `lucide-react` y el SDK de Standard Webhooks. La integración con la red de pagos usa la API de pey.

[Volver arriba ↑](#muvpos)


---

<a id="english"></a>

# English

[Ir a Español ↑](#español)

**Contents:**
[Problem](#the-problem) ·
[Value](#value-proposition) ·
[Features](#implemented-features) ·
[Architecture](#architecture) ·
[CoDi payment flow](#codi-payment-flow) ·
[Stack](#tech-stack) ·
[Repository](#repository-structure) ·
[Security](#security) ·
[Install](#local-installation) ·
[Environment](#environment-variables) ·
[Tests](#automated-tests) ·
[User validation](#user-validation) ·
[Limitations](#current-limitations) ·
[Roadmap](#roadmap) ·
[Team](#team)

## The problem

Many small businesses in Mexico (corner stores, stalls, small shops) still charge by hand: they type prices into a calculator, keep paper notes, and confirm transfers by looking at a phone. That is slow, error-prone, and makes it hard to prove that a payment really arrived. Commercial point-of-sale systems often require dedicated hardware, such as a barcode reader or a card terminal, plus contracts or fees that a small business may not want to take on.

## Value proposition

MUVPOS turns a phone or a computer into a cash register:

- **The camera is the barcode reader.** No extra hardware.
- **Payment is CoDi.** The customer pays from their own banking app by scanning a QR code; the money goes straight to the business account.
- **The sale is confirmed by the bank network, not by the cashier.** A sale becomes *paid* only after a signed notification from the payment provider is verified by the server.
- **Digital receipt** that can be shared by WhatsApp or e-mail.

## Implemented features

Everything in this list exists in the code and is covered by the documentation in `docs/`.

**Products and scanner**
- Register, search, edit, deactivate and reactivate products (name, barcode, price). Paginated catalog with search and status filter.
- Barcode scanning with the device camera (`html5-qrcode`), with protection against accidental duplicate reads and manual code entry.
- Quick registration when a scanned code is not in the catalog.

**Cart and checkout**
- Add, remove and change quantities; the total is shown live.
- Optional customer name (kept only in the browser; the API neither receives nor stores it).
- The server recomputes prices and total from the database. The total sent by the browser is never trusted. Amounts are stored as integer cents.

**CoDi payment**
- Pending sale creation and CoDi QR generation through the pey API, from the backend.
- Unique payment reference per attempt, persisted and tied to the sale; protection against double clicks and retries.
- QR expiration (6 minutes by default) and an `expired` sale state.
- Automatic payment status checking while the QR is on screen.
- Webhook verification (signature, reference, amount) and atomic, idempotent update of the sale.
- Handling of late payments, repeated payments on the same QR, and amount mismatches, shown as alerts to the cashier for manual review (the system does not issue refunds).
- Background job that flags payment attempts left in an uncertain state for reconciliation, without releasing them.

**Receipt and access**
- Receipt with folio, date, items, total and status, available only for sales confirmed as paid; shareable through `wa.me` and `mailto` links.
- Cashier login with Supabase Auth plus an allow-list of authorized user IDs.
- Responsive interface designed mobile-first.

> Not implemented (see [Roadmap](#roadmap)): installable PWA, advanced inventory, reports, roles, multi-business.

## Architecture

```mermaid
flowchart LR
    subgraph Client["Cashier device (phone or computer)"]
        UI["React + Vite SPA<br/>cart, scanner, receipt"]
        CAM["Camera<br/>html5-qrcode"]
        CAM --> UI
    end

    subgraph Render["Render"]
        FE["Static Site<br/>(frontend)"]
        API["Web Service<br/>Node.js + Express"]
    end

    subgraph Supabase["Supabase"]
        AUTH["Supabase Auth"]
        DB[("PostgreSQL<br/>products, sales, items,<br/>payments, payment_events")]
    end

    PEY["pey API<br/>CoDi QR"]
    BANK["Customer's<br/>banking app"]

    FE -. serves .-> UI
    UI -- "login" --> AUTH
    UI -- "HTTPS + Bearer token" --> API
    API -- "validate token" --> AUTH
    API -- "service role, RPC" --> DB
    API -- "POST /codi/qr" --> PEY
    BANK -- "pays the QR" --> PEY
    PEY -- "signed webhook" --> API
```

Key decisions:
- All business rules and every secret live in the backend. The frontend only holds public keys.
- Critical payment transitions run as database functions (RPC), so they are atomic and idempotent regardless of how many times an event arrives.

## CoDi payment flow

```mermaid
sequenceDiagram
    autonumber
    actor C as Cashier
    participant F as Frontend
    participant B as Backend (Express)
    participant D as Supabase (PostgreSQL)
    participant P as pey API
    actor K as Customer (bank app)

    C->>F: Scan products, press "Charge"
    F->>B: POST /api/sales (product IDs + quantities)
    B->>D: Read prices, compute total, save pending sale
    B-->>F: Sale (pending)
    F->>B: POST /api/sales/:id/payment
    B->>D: Register payment attempt with unique reference
    B->>P: POST /codi/qr (amount, concept, expiration, numRef)
    P-->>B: CoDi QR
    B->>D: Link QR to the sale
    B-->>F: QR display data
    F-->>C: Show QR on screen

    loop While the sale is pending
        F->>B: GET /api/sales/:id
        B-->>F: status = pending
    end

    K->>P: Scans QR and pays from bank app
    P->>B: POST /api/webhooks/pey (signed event)
    B->>B: Verify Standard Webhooks signature on raw body
    B->>D: Atomic RPC: check reference and amount, mark paid
    B-->>P: 200 OK

    F->>B: GET /api/sales/:id
    B-->>F: status = paid
    F-->>C: Payment confirmed + receipt (WhatsApp / e-mail)
```

A QR being generated or scanned never marks a sale as paid, and neither does any action from the frontend.

## Tech stack

| Layer | Technology |
|---|---|
| Frontend | React 19, Vite 8, Tailwind CSS 4, `html5-qrcode`, `qrcode`, `lucide-react`, `@supabase/supabase-js` |
| Backend | Node.js (≥ 24), Express 5, CommonJS, `cors`, `dotenv`, `standardwebhooks`, `@supabase/supabase-js` |
| Database and auth | Supabase (PostgreSQL with Row Level Security, Supabase Auth) |
| Payments | pey API (CoDi QR) and signed webhooks |
| Quality | Node built-in test runner (`node --test`), Oxlint |
| Hosting | Render Static Site (frontend), Render Web Service (backend) |

## Repository structure

```text
.
├── backend/                 Express API (CommonJS)
│   ├── index.js             Entry point and dependency wiring
│   ├── routes/              Products router
│   ├── src/
│   │   ├── app.js           App assembly: webhook, CORS, auth, rate limits, routes
│   │   ├── config/          Environment loading and validation
│   │   ├── integrations/pey Client for the pey API and webhook signature verification
│   │   ├── middleware/      Authentication and rate limiting
│   │   ├── routes/          Sales, payment alerts and webhook routes
│   │   ├── services/        Sales, payments, webhook and alert logic
│   │   ├── jobs/            Stale payment attempt maintenance
│   │   └── lib/             Money conversion, errors, payment summary
│   └── test/                Automated tests (in-memory Supabase fake)
├── frontend/                React + Vite app
│   ├── public/              Favicon / logo
│   └── src/
│       ├── components/      Scanner, cart, payment modal, receipt, products page...
│       ├── hooks/           Auth, sale watcher, payment alerts...
│       ├── services/        API client and Supabase client
│       └── utils/           Totals, scan de-duplication, formatting (+ tests)
├── database/                SQL migrations, diagnostics and database tests
└── docs/                    API contract, auth setup, webhooks, deployment, runbooks
```

## Security

- **Authentication:** every route except `GET /api/health` and the webhook requires a Supabase Auth token, validated server-side. Signing up in Supabase does **not** grant access: only user IDs in `POS_ALLOWED_USER_IDS` are accepted. With incomplete configuration the protected routes fail closed (503).
- **Webhook authenticity:** signature verified with the official Standard Webhooks SDK over the raw request body; timestamps outside ±5 minutes are rejected. Reference, amount and state are checked before a sale is marked as paid.
- **Atomic and idempotent payments:** state changes run in database functions; unique constraints on payment references and event IDs prevent duplicates.
- **No trust in the browser:** prices and totals are computed on the server; a maximum total per sale is enforced in the backend and the database (`MAX_SALE_TOTAL_CENTS`).
- **Secrets:** pey keys and the Supabase `service_role` key live only in backend environment variables. Only `VITE_` public values reach the browser.
- **Rate limiting:** per IP, per user, per sale creation and per QR request (the strictest limit, since each QR is a charge).
- **CORS** restricted to the exact frontend origin (it is not a substitute for authentication).
- **Database:** Row Level Security enabled; the backend is the only client with data access. Queries are parametrized; inputs are validated; `CHECK` constraints enforce consistency.
- **Proxy-aware client IP:** `TRUST_PROXY_HOPS` is mandatory on Render (the server refuses to start without it), so rate limits are not trivially bypassed with spoofed `X-Forwarded-For` headers. This was validated under the proxy configuration that was evaluated (3 hops on Render); if the hosting topology changes, it must be re-verified.
- **Privacy:** API responses and logs avoid customer data, bank details, tokens and raw webhook payloads; `x-powered-by` is disabled.

Details: [`docs/auth-setup.md`](docs/auth-setup.md), [`docs/webhooks-pey.md`](docs/webhooks-pey.md), [`docs/api-contract.md`](docs/api-contract.md).

## Local installation

**Requirements:** Git, Node.js ≥ 24 (backend; frontend needs ≥ 20.19), a Supabase project and, to charge for real, a pey account with an API key.

### 1. Clone

Same on all systems:

```bash
git clone https://github.com/PowerJax-prog/hackaton-pos-MUV.git
cd hackaton-pos-MUV
```

### 2. Database and cashier account

1. In Supabase → **SQL Editor**, run `database/001_products_sales.sql` and then `database/002_sales_payments.sql` (read [`docs/migration-002-runbook.md`](docs/migration-002-runbook.md) first).
2. Create the cashier user in Supabase Authentication and note its UUID. Full steps: [`docs/auth-setup.md`](docs/auth-setup.md).

### 3. Environment files

| Windows (PowerShell) | Linux / macOS |
|---|---|
| `Copy-Item backend\.env.example backend\.env` | `cp backend/.env.example backend/.env` |
| `Copy-Item frontend\.env.example frontend\.env` | `cp frontend/.env.example frontend/.env` |

Edit both files with your own values (see [Environment variables](#environment-variables)). Never commit them.

### 4. Backend (port 3000)

Windows, Linux and macOS:

```bash
cd backend
npm ci
npm run dev
```

### 5. Frontend (port 5173)

In a second terminal:

```bash
cd frontend
npm ci
npm run dev
```

Open <http://localhost:5173> and sign in with the cashier account.

**Notes**
- Without `CODI_API_KEY` the server starts but charging responds 503 and no attempt is created.
- The camera works on `localhost` and over HTTPS. On a local-network IP without HTTPS browsers block it; use manual code entry.
- pey needs a public HTTPS URL to deliver webhooks, so full payment confirmation requires a deployed backend (or a tunnel). Locally, the payment flow is covered by the automated tests.
- Production build: `npm --prefix frontend run build` (from the repository root). Deployment guide: [`docs/frontend-deploy.md`](docs/frontend-deploy.md).

## Environment variables

Example values only. Copy from `backend/.env.example` and `frontend/.env.example`.

### Public (frontend, `frontend/.env`)

These end up in the browser bundle. Never put secrets here.

```dotenv
VITE_API_URL=http://localhost:3000/api
VITE_SUPABASE_URL=https://<project>.supabase.co
VITE_SUPABASE_ANON_KEY=<public-anon-key>
```

### Private (backend, `backend/.env`)

```dotenv
# Server
PORT=3000
FRONTEND_URL=http://localhost:5173
TRUST_PROXY_HOPS=0                      # 3 on Render (required there)

# pey / CoDi
CODI_API_KEY=<your-pey-api-key>
PEY_WEBHOOK_SECRET=<whsec_your-webhook-secret>
PEY_API_BASE_URL=https://api.pey.mx
PEY_TIMEOUT_MS=10000
PEY_BANK_ACCOUNT_ID=                    # optional; leave empty if unsure
PEY_API_KEY_ID=                         # optional; leave empty if unsure

# Sales
PAYMENT_EXPIRATION_SECONDS=360
MAX_SALE_TOTAL_CENTS=100000             # $1,000 MXN, provisional

# Supabase (server only)
SUPABASE_URL=https://<project>.supabase.co
SUPABASE_SERVICE_ROLE_KEY=<service-role-key>
SUPABASE_ANON_KEY=<public-anon-key>
POS_ALLOWED_USER_IDS=<uuid-1>,<uuid-2>

# Maintenance
PAYMENT_MAINTENANCE_ENABLED=true
```

Do not set `PEY_BANK_ACCOUNT_ID` or `PEY_API_KEY_ID` to a value you have not verified against the pey portal: a wrong value rejects real payments (see [`docs/webhooks-pey.md`](docs/webhooks-pey.md)).

## Automated tests

Run from the repository root (same commands on Windows, Linux and macOS, after `npm ci` in each folder):

```bash
# Backend: 274 tests
npm --prefix backend test

# Frontend: lint, 12 tests and production build
npm --prefix frontend run lint
npm --prefix frontend test
npm --prefix frontend run build

# Production dependency audit (backend)
npm --prefix backend audit --omit=dev
```

| Check | Result |
|---|---|
| Backend tests | 274 passing |
| Frontend tests | 12 passing |
| **Total** | **286 passing** |
| Lint | No errors |
| Production build | Successful |
| `npm audit --omit=dev` (backend) | 0 vulnerabilities reported |
| Development dependencies | 2 moderate vulnerabilities pending, related to `nodemon` and `minimatch`, both in the **development** dependency tree (they are not installed in production) |

Backend tests use an in-memory Supabase fake and mocks for pey; they do not move money. In addition, the CoDi integration through pey **was tested end to end with real money**, and both the backend and the frontend are deployed on Render.

## User validation

This is a **preliminary validation**, not a formal study. Three users from outside the team tried MUVPOS:

- They needed a brief initial explanation.
- They understood how it works quickly.
- They were able to add products and generate payment QR codes.
- A team member made the real payment.
- One participant said she would use MUVPOS in her own business.
- Finding: registering products that have no barcode needs to be easier.

No quantitative metrics were collected, and no conclusions about market fit are claimed.

## Current limitations

- Products without a barcode cannot be registered conveniently yet (identified in user testing).
- Single access level: any authorized user is a full cashier. Accounts are created manually in Supabase; there is no self-service sign-up.
- Single business per deployment.
- No reports, advanced inventory or refunds. Extra or mismatched payments are flagged for manual handling.
- Rate limits are kept in memory, which is valid for one backend instance only.
- On Render's free plan the backend can sleep after inactivity, so the first request or webhook may be slow. pey's webhook retry policy is not published; behavior from a cold start should be confirmed before relying on it.
- The default maximum sale total ($1,000 MXN) is provisional.
- Not an installable PWA.
- Two moderate vulnerabilities (`nodemon`, `minimatch`) remain in the development dependency tree; `npm audit --omit=dev` reports none for production.

## Roadmap

These are **future** work and are not implemented today.

- Internal code generation for products without a barcode.
- Interactive tutorial for new users.
- Separate permissions for administrators and cashiers.
- Sales reports and statistics.
- Multi-business management.
- Better payment reconciliation.

## Team

| Member | Contribution |
|---|---|
| **Martín** | Product management, catalog and scanner |
| **Verónica** | Point-of-sale interface, cart and receipts |
| **Ulisses** | Backend, CoDi integration, webhooks, security and overall integration |

## Screenshots

| Login | Cart | Scanner |
|:---:|:---:|:---:|
| <img src="docs/images/login.png" alt="MUVPOS login screen" width="260" /> | <img src="docs/images/pos-cart.png" alt="Cart with products" width="180" /> | <img src="docs/images/scanner.png" alt="Camera barcode scanner" width="180" /> |

| Catalog | CoDi QR | Receipt |
|:---:|:---:|:---:|
| <img src="docs/images/products.png" alt="Product catalog" width="180" /> | <img src="docs/images/payment-qr.png" alt="CoDi payment QR" width="180" /> | <img src="docs/images/receipt.png" alt="Receipt after confirmed payment" width="180" /> |

## Documentation, license and credits

- Docs: [`docs/api-contract.md`](docs/api-contract.md) · [`docs/auth-setup.md`](docs/auth-setup.md) · [`docs/webhooks-pey.md`](docs/webhooks-pey.md) · [`docs/payment-alerts.md`](docs/payment-alerts.md) · [`docs/frontend-deploy.md`](docs/frontend-deploy.md) · [`docs/products-scanner.md`](docs/products-scanner.md)
- **License:** a license has not been assigned to the project yet.
- **AI assistance:** Claude Code (Anthropic) was used as a development assistance tool during the project. The team is responsible for the final content.
- Third-party components include React, Vite, Tailwind CSS, Express, Supabase, `html5-qrcode` (Apache-2.0), `qrcode`, `lucide-react` and the Standard Webhooks SDK. The payment network integration uses the pey API.

[Back to top ↑](#muvpos)

