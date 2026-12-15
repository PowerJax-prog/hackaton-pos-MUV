require("dotenv").config();

const { loadSalesConfig, loadPaymentConfig, loadAuthConfig, parseBoolean } = require("./src/config/env");
const { createApp } = require("./src/app");
const { createAuthMiddleware } = require("./src/middleware/auth");
const { createSalesService } = require("./src/services/sales.service");
const { createPaymentAlertsService } = require("./src/services/paymentAlerts.service");
const { createPaymentsService } = require("./src/services/payments.service");
const { createWebhookService } = require("./src/services/webhook.service");
const { createWebhookVerifier } = require("./src/integrations/pey/verifyWebhook");
const { createPeyClient } = require("./src/integrations/pey/pey.client");
const { createWebhooksRouter } = require("./src/routes/webhooks.routes");
const { createPaymentMaintenance } = require("./src/jobs/paymentMaintenance");

// Configuración obligatoria: sin ella no se arranca (nunca ventas sin límite ni listas mal formadas).
let salesConfig;
let paymentConfig;
let authConfig;
let maintenanceEnabled;
try {
    salesConfig = loadSalesConfig();
    paymentConfig = loadPaymentConfig();
    authConfig = loadAuthConfig();
    maintenanceEnabled = parseBoolean(process.env.PAYMENT_MAINTENANCE_ENABLED, true, "PAYMENT_MAINTENANCE_ENABLED");
} catch (err) {
    console.error(`Configuración inválida: ${err.message}`);
    process.exit(1);
}

// Sin SUPABASE_URL / SUPABASE_ANON_KEY / POS_ALLOWED_USER_IDS el servidor arranca (health público)
// pero TODAS las rutas protegidas responden 503. Nunca quedan abiertas.
if (!authConfig.configured) {
    console.error("AVISO: autenticación sin configurar (SUPABASE_URL, SUPABASE_ANON_KEY, POS_ALLOWED_USER_IDS). "
        + "Las rutas de productos, ventas y pagos están BLOQUEADAS.");
}
if (process.env.RENDER === "true" && authConfig.trustProxyHops === 0) {
    console.error("AVISO: TRUST_PROXY_HOPS=0 en Render: los límites por IP verán la IP del proxy. Define TRUST_PROXY_HOPS (3 verificado; ver docs/auth-setup.md).");
}

const getSupabase = () => require("./supabase").getSupabase();

const app = createApp({
    authConfig,
    requireAuth: createAuthMiddleware({ authConfig }),
    productsRouter: require("./routes/products"),
    salesService: createSalesService({ maxSaleTotalCents: salesConfig.maxSaleTotalCents }),
    paymentsService: createPaymentsService({
        getClient: getSupabase,
        // Perezoso: sin CODI_API_KEY el servidor arranca y el cobro responde 503 sin crear intentos.
        getPeyClient: (() => {
            let client;
            return () => {
                client = client || createPeyClient({
                    apiKey: paymentConfig.peyApiKey,
                    baseUrl: paymentConfig.peyBaseUrl,
                    timeoutMs: paymentConfig.peyTimeoutMs,
                    allowInsecureLoopback: paymentConfig.peyAllowInsecureLoopback,
                });
                return client;
            };
        })(),
        expirationSeconds: paymentConfig.paymentExpirationSeconds,
        bankAccountId: paymentConfig.peyBankAccountId,
    }),
    paymentAlertsService: createPaymentAlertsService({ getClient: getSupabase }),
    // El webhook NO usa la sesión del cajero: se autentica con la firma Standard Webhooks.
    webhooksRouter: createWebhooksRouter({
        getVerifier: (() => {
            let verify;
            return () => {
                verify = verify || createWebhookVerifier(paymentConfig.peyWebhookSecret);
                return verify;
            };
        })(),
        webhookService: createWebhookService({
            getClient: getSupabase,
            expectedApiKeyId: authConfig.expectedPeyApiKeyId,
            expectedBankAccountId: paymentConfig.peyBankAccountId,
        }),
    }),
    frontendUrl: process.env.FRONTEND_URL || "http://localhost:5173",
});

const PORT = process.env.PORT || 3000;

app.listen(PORT, "0.0.0.0", () => {
    console.log(`Servidor escuchando en puerto ${PORT}`);
    if (maintenanceEnabled) {
        createPaymentMaintenance({ getClient: getSupabase }).start();
    }
});
