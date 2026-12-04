import test from "node:test";
import assert from "node:assert/strict";
import { createHmac, createHash } from "node:crypto";
import { createDemoPaymentIntent, expireDemoPaymentIntents, isDemoPaymentEnabled, processDemoWebhook } from "../../src/server/demo-payments.js";

test("demo payments are disabled in production and limited to loopback or the configured private host", () => {
  assert.equal(isDemoPaymentEnabled({ host: "localhost:3000", nodeEnv: "production", env: { DEMO_PAYMENT_MODE: "true" } }), false);
  assert.equal(isDemoPaymentEnabled({ host: "localhost:3000", nodeEnv: "development", env: { DEMO_PAYMENT_MODE: "false" } }), false);
  assert.equal(isDemoPaymentEnabled({ host: "127.0.0.1:3000", nodeEnv: "development", env: { DEMO_PAYMENT_MODE: "true" } }), true);
  assert.equal(isDemoPaymentEnabled({ host: "192.168.1.24:3000", nodeEnv: "development", env: { DEMO_PAYMENT_MODE: "true", DEMO_PAYMENT_BASE_URL: "http://192.168.1.24:3000" } }), true);
  assert.equal(isDemoPaymentEnabled({ host: "192.168.1.25:3000", nodeEnv: "development", env: { DEMO_PAYMENT_MODE: "true", DEMO_PAYMENT_BASE_URL: "http://192.168.1.24:3000" } }), false);
  assert.equal(isDemoPaymentEnabled({ host: "shop.example.com", nodeEnv: "development", env: { DEMO_PAYMENT_MODE: "true", DEMO_PAYMENT_BASE_URL: "https://shop.example.com" } }), false);
});

test("a demo webhook verifies the exact body before entering the database transaction", async () => {
  const rawBody = JSON.stringify({ eventId: "event_demo_001", paymentIntentId: "intent_1", action: "success" });
  const secret = "demo-hook-test-secret";
  const signature = createHmac("sha256", secret).update(rawBody).digest("hex");
  const db = { $transaction: async () => { throw new Error("transaction_started"); } };
  const previousSecret = process.env.DEMO_PAYMENT_WEBHOOK_SECRET;
  const previousAuthSecret = process.env.AUTH_SECRET;
  process.env.DEMO_PAYMENT_WEBHOOK_SECRET = secret;
  delete process.env.AUTH_SECRET;
  try {
    const invalidSignature = `${signature[0] === "0" ? "1" : "0"}${signature.slice(1)}`;
    await assert.rejects(processDemoWebhook({ db, rawBody, signature: invalidSignature }), /invalid_demo_webhook_signature/);
  } finally {
    if (previousSecret === undefined) delete process.env.DEMO_PAYMENT_WEBHOOK_SECRET;
    else process.env.DEMO_PAYMENT_WEBHOOK_SECRET = previousSecret;
    if (previousAuthSecret === undefined) delete process.env.AUTH_SECRET;
    else process.env.AUTH_SECRET = previousAuthSecret;
  }
});

test("a valid signed success marks the intent and its awaiting order paid without storing the raw webhook", async () => {
  const rawBody = JSON.stringify({ eventId: "event_demo_002", paymentIntentId: "intent_2", action: "success" });
  const secret = "demo-hook-test-secret";
  const signature = createHmac("sha256", secret).update(rawBody).digest("hex");
  const payloadHash = createHash("sha256").update(rawBody).digest("hex");
  const order = { id: "order_2", orderNumber: "CC-TEST-002", status: "AWAITING_PAYMENT", paymentStatus: "PENDING", expiresAt: new Date(Date.now() + 60_000) };
  const intent = { id: "intent_2", orderId: order.id, amountPaise: 15400, currency: "INR", status: "PENDING", method: "QR", app: null, expiresAt: new Date(Date.now() + 30_000), order };
  let storedWebhook;
  let storedOrder;
  const tx = {
    paymentWebhookEvent: {
      findUnique: async () => null,
      create: async ({ data }) => { storedWebhook = data; return { id: "webhook_1", ...data }; },
    },
    paymentIntent: {
      findUnique: async () => intent,
      update: async ({ data }) => ({ ...intent, ...data }),
      findMany: async () => [],
    },
    paymentAuditEvent: { create: async () => ({}) },
    order: {
      findUnique: async () => order,
      update: async ({ data }) => { storedOrder = { ...order, ...data }; return storedOrder; },
    },
    orderStatusHistory: { create: async () => ({}) },
  };
  const db = { $transaction: async (callback) => callback(tx) };
  const previousSecret = process.env.DEMO_PAYMENT_WEBHOOK_SECRET;
  const previousAuthSecret = process.env.AUTH_SECRET;
  process.env.DEMO_PAYMENT_WEBHOOK_SECRET = secret;
  delete process.env.AUTH_SECRET;
  try {
    const result = await processDemoWebhook({ db, rawBody, signature });
    assert.equal(result.intent.status, "SUCCESS");
    assert.equal(result.order.status, "CONFIRMED");
    assert.equal(result.order.paymentStatus, "PAID");
    assert.equal(storedOrder.paymentStatus, "PAID");
    assert.equal(storedWebhook.payloadHash, payloadHash);
    assert.equal("rawBody" in storedWebhook, false);
    assert.equal(JSON.stringify(storedWebhook).includes(rawBody), false);
  } finally {
    if (previousSecret === undefined) delete process.env.DEMO_PAYMENT_WEBHOOK_SECRET;
    else process.env.DEMO_PAYMENT_WEBHOOK_SECRET = previousSecret;
    if (previousAuthSecret === undefined) delete process.env.AUTH_SECRET;
    else process.env.AUTH_SECRET = previousAuthSecret;
  }
});

test("demo intent creation is idempotent and rejects reuse of a key for a different request", async () => {
  const order = { id: "order_idem", orderNumber: "CC-TEST-IDEM", userId: "customer_1", paymentMethod: "DEMO", status: "AWAITING_PAYMENT", paymentStatus: "PENDING", expiresAt: new Date(Date.now() + 5 * 60_000) };
  const paymentIntent = { id: "intent_idem", orderId: order.id, amountPaise: 15400, currency: "INR", status: "PENDING", method: "UPI_APP", app: "MOCK_UPI_APP_A", expiresAt: new Date(Date.now() + 60_000), order };
  let idempotencyRow = null;
  const db = {
    idempotencyKey: { findUnique: async () => idempotencyRow },
    $transaction: async (callback) => callback({
      order: { findFirst: async () => ({ ...order, paymentIntents: [] }) },
      paymentIntent: {
        create: async () => ({ ...paymentIntent, status: "CREATED" }),
        update: async ({ data }) => ({ ...paymentIntent, ...data }),
      },
      paymentAuditEvent: { create: async () => ({}) },
      idempotencyKey: { create: async ({ data }) => { idempotencyRow = { ...data, paymentIntent: { ...paymentIntent, order } }; return idempotencyRow; } },
    }),
  };
  const previousSecret = process.env.AUTH_SECRET;
  process.env.AUTH_SECRET = "local-test-auth-secret";
  try {
    const first = await createDemoPaymentIntent({ db, customerId: "customer_1", orderId: order.id, method: "UPI_APP", app: "MOCK_UPI_APP_A", idempotencyKey: "idempotency-key-001" });
    const replay = await createDemoPaymentIntent({ db, customerId: "customer_1", orderId: order.id, method: "UPI_APP", app: "MOCK_UPI_APP_A", idempotencyKey: "idempotency-key-001" });
    assert.equal(first.duplicate, false);
    assert.equal(replay.duplicate, true);
    assert.equal(replay.paymentIntent.id, first.paymentIntent.id);
    await assert.rejects(createDemoPaymentIntent({ db, customerId: "customer_1", orderId: order.id, method: "QR", idempotencyKey: "idempotency-key-001" }), /idempotency_key_conflict/);
  } finally {
    if (previousSecret === undefined) delete process.env.AUTH_SECRET;
    else process.env.AUTH_SECRET = previousSecret;
  }
});

test("duplicate signed webhooks are acknowledged without applying a second transition", async () => {
  const rawBody = JSON.stringify({ eventId: "event_demo_duplicate", paymentIntentId: "intent_duplicate", action: "success" });
  const secret = "demo-hook-test-secret";
  const signature = createHmac("sha256", secret).update(rawBody).digest("hex");
  let order = { id: "order_duplicate", orderNumber: "CC-TEST-DUP", status: "AWAITING_PAYMENT", paymentStatus: "PENDING", expiresAt: new Date(Date.now() + 60_000) };
  let intent = { id: "intent_duplicate", orderId: order.id, amountPaise: 10000, currency: "INR", status: "PENDING", method: "QR", app: null, expiresAt: new Date(Date.now() + 30_000) };
  let storedEvent = null;
  let orderUpdateCount = 0;
  const tx = {
    paymentWebhookEvent: {
      findUnique: async () => storedEvent,
      create: async ({ data }) => { storedEvent = { id: "webhook_duplicate", ...data }; return storedEvent; },
    },
    paymentIntent: {
      findUnique: async () => ({ ...intent, order }),
      update: async ({ data }) => { intent = { ...intent, ...data }; return intent; },
      findMany: async () => [],
    },
    paymentAuditEvent: { create: async () => ({}) },
    order: { findUnique: async () => order, update: async ({ data }) => { orderUpdateCount += 1; order = { ...order, ...data }; return order; } },
    orderStatusHistory: { create: async () => ({}) },
  };
  const db = { $transaction: async (callback) => callback(tx) };
  const previousSecret = process.env.DEMO_PAYMENT_WEBHOOK_SECRET;
  const previousAuthSecret = process.env.AUTH_SECRET;
  process.env.DEMO_PAYMENT_WEBHOOK_SECRET = secret;
  delete process.env.AUTH_SECRET;
  try {
    const first = await processDemoWebhook({ db, rawBody, signature });
    const replay = await processDemoWebhook({ db, rawBody, signature });
    assert.equal(first.duplicate, false);
    assert.equal(replay.duplicate, true);
    assert.equal(first.order.paymentStatus, "PAID");
    assert.equal(replay.order.paymentStatus, "PAID");
    assert.equal(orderUpdateCount, 1);
    assert.equal(intent.status, "SUCCESS");
  } finally {
    if (previousSecret === undefined) delete process.env.DEMO_PAYMENT_WEBHOOK_SECRET;
    else process.env.DEMO_PAYMENT_WEBHOOK_SECRET = previousSecret;
    if (previousAuthSecret === undefined) delete process.env.AUTH_SECRET;
    else process.env.AUTH_SECRET = previousAuthSecret;
  }
});

test("a signed success cannot revive a payment intent that has already failed", async () => {
  const rawBody = JSON.stringify({ eventId: "event_demo_invalid_transition", paymentIntentId: "intent_failed", action: "success" });
  const secret = "demo-hook-test-secret";
  const signature = createHmac("sha256", secret).update(rawBody).digest("hex");
  const order = { id: "order_failed", orderNumber: "CC-TEST-FAIL", status: "AWAITING_PAYMENT", paymentStatus: "PENDING", expiresAt: new Date(Date.now() + 60_000) };
  const intent = { id: "intent_failed", orderId: order.id, amountPaise: 10000, currency: "INR", status: "FAILED", method: "QR", app: null, expiresAt: new Date(Date.now() + 30_000), order };
  let storedEvent = null;
  let intentUpdates = 0;
  const tx = {
    paymentWebhookEvent: { findUnique: async () => null, create: async ({ data }) => { storedEvent = data; return { id: "webhook_invalid_transition", ...data }; } },
    paymentIntent: { findUnique: async () => intent, update: async () => { intentUpdates += 1; return intent; } },
    paymentAuditEvent: { create: async () => ({}) },
  };
  const db = { $transaction: async (callback) => callback(tx) };
  const previousSecret = process.env.DEMO_PAYMENT_WEBHOOK_SECRET;
  const previousAuthSecret = process.env.AUTH_SECRET;
  process.env.DEMO_PAYMENT_WEBHOOK_SECRET = secret;
  delete process.env.AUTH_SECRET;
  try {
    const result = await processDemoWebhook({ db, rawBody, signature });
    assert.equal(result.ignored, true);
    assert.equal(result.intent.status, "FAILED");
    assert.equal(intentUpdates, 0);
    assert.equal(storedEvent.signatureVerified, true);
  } finally {
    if (previousSecret === undefined) delete process.env.DEMO_PAYMENT_WEBHOOK_SECRET;
    else process.env.DEMO_PAYMENT_WEBHOOK_SECRET = previousSecret;
    if (previousAuthSecret === undefined) delete process.env.AUTH_SECRET;
    else process.env.AUTH_SECRET = previousAuthSecret;
  }
});

test("expired demo attempts become expired without changing the order or inventory", async () => {
  const now = new Date("2026-12-03T12:00:00.000Z");
  const order = { id: "order_expired", status: "AWAITING_PAYMENT", paymentStatus: "PENDING", expiresAt: new Date("2026-12-03T11:59:00.000Z") };
  let intent = { id: "intent_expired", orderId: order.id, status: "PENDING", expiresAt: new Date("2026-12-03T11:58:00.000Z"), order };
  let orderChanges = 0;
  let inventoryChanges = 0;
  const db = {
    paymentIntent: { findMany: async () => [{ id: intent.id }] },
    $transaction: async (callback) => callback({
      paymentIntent: { findUnique: async () => intent, update: async ({ data }) => { intent = { ...intent, ...data }; return intent; } },
      paymentAuditEvent: { create: async () => ({}) },
      order: { update: async () => { orderChanges += 1; } },
      productVariant: { update: async () => { inventoryChanges += 1; } },
    }),
  };
  const count = await expireDemoPaymentIntents(db, now);
  assert.equal(count, 1);
  assert.equal(intent.status, "EXPIRED");
  assert.equal(orderChanges, 0);
  assert.equal(inventoryChanges, 0);
});
