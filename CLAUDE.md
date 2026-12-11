# Hackaton POS — instrucciones compartidas

## Objetivo
Construir un punto de venta web para pequeños negocios que use la cámara del celular o computadora como lector de códigos de barras y permita cobrar mediante CoDi con el API de pey. Priorizar el MVP funcional y una demo de pago real de principio a fin.

## Alcance del MVP
- Registrar y consultar productos por código de barras (nombre, código, precio).
- Escanear con cámara, evitar lecturas duplicadas accidentales, ofrecer entrada manual y registro rápido de productos desconocidos.
- Carrito: agregar, eliminar, cambiar cantidades y calcular total; datos del cliente opcionales.
- Crear una venta pendiente y generar un QR CoDi real mediante pey desde el backend.
- Recibir y verificar la confirmación del pago; actualizar la venta y mostrar el estado en caja.
- Generar recibo con folio, fecha, artículos, total y estado. Compartir mediante enlaces de WhatsApp y correo (wa.me y mailto).
- No añadir inventario avanzado, reportes, roles complejos, ni integraciones ajenas al MVP. PWA instalable solo si hay tiempo; interfaz móvil desde el inicio.

## Arquitectura y comandos
- `frontend/`: React + Vite, JavaScript, interfaz responsive. Escáner: html5-qrcode (propuesta inicial).
- `backend/`: Node.js + Express, JavaScript con CommonJS (`require`) conforme al servidor actual.
- `database/`: esquema y migraciones SQL de Supabase (PostgreSQL).
- `docs/`: contratos de API, documentación técnica, pruebas y componentes de terceros.
- Despliegue: Render Static Site (frontend) y Render Web Service (backend). HTTPS para cámara y webhook públicos. Supabase para persistencia.
- Frontend: `cd frontend`, `npm ci`, `npm run dev` (puerto 5173); `npm run build` y `npm run lint` para validar.
- Backend: `cd backend`, `npm ci`, `npm run dev` (puerto 3000); `npm start` para producción.
- Endpoint existente: `GET /api/health`. No eliminarlo.
- Variables actuales: `backend/.env`: `PORT`, `FRONTEND_URL`, `CODI_API_KEY`; `frontend/.env`: `VITE_API_URL`. Agregar nuevas variables a `.env.example` sin secretos. Mantener los archivos lock.

## Responsabilidades y ramas
- Ulisses — `feature/codi-backend`: coordinación, ventas, integración pey/CoDi, webhook, estado de pago y despliegue. Rutas y servicios de ventas/pagos; coordina contratos y cambios compartidos.
- Martín — `feature/productos-scanner`: Supabase, esquema SQL, módulo de productos y componente de escaneo; coordina con Verónica la interfaz del escáner.
- Verónica — `feature/frontend-carrito`: interfaz, carrito, experiencia de caja, visualización del QR y estado, recibo y diseño responsive; integra el componente de escaneo de Martín.
- Los límites se aplican por módulo, no por carpeta completa. Martín y Ulisses comparten backend; Martín y Verónica comparten frontend. Antes de editar archivos compartidos como `backend/index.js`, `frontend/src/App.jsx`, dependencias o migraciones ajenas, coordinar con el responsable correspondiente. Ulisses coordina el ensamblaje final.
- No crear ramas ni cambiar de rama automáticamente sin autorización. Confirmar `git status --short --branch` antes de modificar archivos. Cada integrante trabaja en su rama, hace commits pequeños y abre Pull Requests hacia `main` para revisión. No hacer push directo a `main`, force push, reset destructivo, ni merge sin autorización. No revertir cambios de otros.

## Contrato de integración (propuesta inicial)
Antes de implementar, acordar el esquema y documentar peticiones/respuestas en `docs/api-contract.md`. Estos nombres son propuestas internas, NO endpoints del proveedor:
- `GET /api/products/barcode/:barcode`: consultar producto; 404 si no existe.
- `POST /api/products`: registrar producto.
- `POST /api/sales`: recibir IDs de producto, cantidades y datos opcionales; calcular precios y total en servidor y persistir venta pendiente.
- `POST /api/sales/:id/payment`: generar QR de pey, asociar referencia a la venta y devolver datos de visualización, sin secretos.
- `GET /api/sales/:id`: consultar venta, estado y datos para recibo; el frontend puede consultar periódicamente mientras espera el pago. No exponer datos personales innecesarios.
- `POST /api/webhooks/pey`: recibir notificaciones verificadas de pey.
- Estados internos mínimos: `pending` y `paid`. Acordar manejo de vencimientos, errores y reintentos.
- Entidades mínimas: productos (código único, nombre, precio), ventas (ID, folio, total, estado, referencia de pago, fechas), ítems de venta (producto, cantidad, precio unitario registrado al vender). Definir unicidad de referencia y estrategia de idempotencia con restricciones de BD.
- Usar enteros en centavos o decimal exacto para dinero; documentar conversiones al formato requerido por pey. Nunca confiar en el total enviado por el navegador.
- Mantener contratos compatibles; no renombrar rutas, campos o variables compartidas sin avisar.

## Integración CoDi: prioridad máxima
- Ya se consiguió una respuesta HTTP 201 con QR desde Postman según el responsable; esto no demuestra todavía que el pago ni el webhook funcionen.
- La referencia inicial del equipo es `POST https://api.pey.mx/codi/qr`, autenticación Bearer, campos `amount`, `concept`, `expiration`, `numRef` y evento `codi.qr.payment_received`. Verificar estos datos, tipos, unidades, respuesta, validación de webhooks y reglas de reintento con la documentación oficial vigente y la prueba de Postman; no inventar campos ni métodos de autenticación.
- Crear una referencia única de pago y persistir la relación con la venta. Evitar generar cobros duplicados por doble clic o reintentos. Diseñar manejo de errores y recuperación tras reiniciar el servicio.
- Verificar autenticidad de notificaciones por el mecanismo oficial del proveedor; si requiere cuerpo sin procesar, configurar el parser correctamente. Verificar referencia, importe y estado antes de marcar como pagada, aplicar actualización atómica e idempotente. Rechazar notificaciones inválidas. No marcar como pagada al generar o escanear un QR, ni por una acción del frontend.
- Las pruebas automatizadas pueden usar mocks, pero la demo final requiere cobro real confirmado; no presentar una simulación como integración real. Ninguna IA debe ejecutar cobros reales sin aprobación explícita del responsable. Confirmar monto mínimo permitido antes de probar.
- Render gratuito puede suspenderse por inactividad; probar recepción de webhook desde arranque en frío y confirmar política de reintentos del proveedor. No dar por resuelta la confiabilidad hasta probarla.

## Seguridad y calidad
- Nunca poner claves de pey, Supabase privilegiadas ni contraseñas en frontend, commits, logs, capturas o documentación. Las variables `VITE_` son públicas.
- Usar acceso mínimo necesario a la BD, consultas parametrizadas, validación de entradas, CORS restringido y protección razonable de operaciones de escritura. CORS no reemplaza autenticación. No exponer datos reales de clientes en la demo; limitar abuso y cobros involuntarios sin romper el acceso público exigido.
- No agregar paquetes ni cambiar arquitectura sin justificar y coordinar. No crear funcionalidades fuera del alcance.
- Mantener componentes pequeños, nombres consistentes y mensajes de error útiles. No ocultar fallos ni afirmar que una prueba pasó si no se ejecutó.

## Forma de trabajo con Claude Code
1. Leer estas instrucciones, revisar archivos existentes y confirmar rama y tarea asignada.
2. Explicar en español el plan breve y qué archivos se tocarán. Si requiere cambios compartidos, pedir coordinación antes de hacerlos.
3. Implementar solo la tarea solicitada, reutilizar lo existente y evitar refactorizaciones innecesarias.
4. Ejecutar las pruebas pertinentes, incluyendo build/lint del frontend cuando corresponda; comprobar casos de error y reportar lo no probado.
5. Al finalizar, entregar resumen de cambios, archivos, comandos de prueba, resultados, riesgos, dependencias y pendientes de integración. No hacer commit, push, despliegue ni cobros reales sin instrucción expresa.
6. Mantener `README.md`, `docs/api-contract.md` y los ejemplos de configuración actualizados cuando cambie algo que afecte a compañeros; coordinar la edición de documentos compartidos.

## Criterio de entrega
Flujo probado: registrar producto → escanear → carrito → venta pendiente → QR real → pago desde banco → confirmación verificada → venta pagada → recibo. Probar en un celular real y en la demo HTTPS. Priorizar que funcione el pago sobre adornos visuales. Documentar librerías y componentes reutilizados para la entrega. Según el plan del equipo, apuntar a entregar el 14 de diciembre de 2026; confirmar los requisitos y el plazo oficial antes de enviar.
