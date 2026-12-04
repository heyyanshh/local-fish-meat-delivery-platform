import { createHash, createHmac, randomBytes, timingSafeEqual } from "node:crypto";
import { isIP } from "node:net";
import QRCode from "qrcode";

const STATUSES = ["CREATED", "PENDING", "SUCCESS", "FAILED", "CANCELLED", "EXPIRED"];
const METHODS = ["UPI_APP", "QR"];
const APPS = ["MOCK_UPI_APP_A", "MOCK_UPI_APP_B", "MOCK_UPI_APP_C"];
const TERMINAL = new Set(["SUCCESS", "FAILED", "CANCELLED", "EXPIRED"]);

function parsedHost(value) {
  if (!value || typeof value !== "string") return null;
  try {
    return new URL(`http://${value}`).hostname.replace(/^\[|\]$/g, "").toLowerCase();
  } catch {
    return null;
  }
}

function privateAddress(hostname) {
  if (!hostname) return false;
  if (hostname === "localhost" || hostname.endsWith(".localhost") || hostname.endsWith(".local")) return true;
  const version = isIP(hostname);
  if (version === 4) {
    const octets = hostname.split(".").map(Number);
    return octets[0] === 127 || octets[0] === 10 ||
      (octets[0] === 172 && octets[1] >= 16 && octets[1] <= 31) ||
      (octets[0] === 192 && octets[1] === 168) ||
      (octets[0] === 169 && octets[1] === 254);
  }
  if (version === 6) {
    return hostname === "::1" || hostname.startsWith("fc") || hostname.startsWith("fd") || hostname.startsWith("fe8") || hostname.startsWith("fe9") || hostname.startsWith("fea") || hostname.startsWith("feb");
  }
  return false;
}

export function isDemoPaymentEnabled({ host, nodeEnv = process.env.NODE_ENV, env = process.env } = {}) {
  if (env.DEMO_PAYMENT_MODE !== "true") return false;
  const requestHost = parsedHost(host);
  if (!requestHost) return false;

  if (nodeEnv === "production") {
    if (env.DEMO_PAYMENT_ALLOW_PRODUCTION !== "true") return false;
    const configuredHosts = [env.NEXTAUTH_URL, env.NEXT_PUBLIC_SITE_URL, env.RENDER_EXTERNAL_URL]
      .map((value) => {
        if (!value) return null;
        try {
          const url = new URL(value);
          return url.protocol === "https:" ? url.hostname.toLowerCase() : null;
        } catch {
          return null;
        }
      })
      .filter(Boolean);
    return configuredHosts.includes(requestHost);
  }

  if (requestHost === "localhost" || requestHost.endsWith(".localhost") || requestHost === "::1" || requestHost.startsWith("127.")) return true;

  const configured = env.DEMO_PAYMENT_BASE_URL;
  if (!configured) return false;
  try {
    const configuredUrl = new URL(configured);
    const configuredHost = configuredUrl.hostname.replace(/^\[|\]$/g, "").toLowerCase();
    return configuredUrl.protocol === "http:" && privateAddress(configuredHost) && requestHost === configuredHost;
  } catch {
    return false;
  }
}

function secretValue(env = process.env) {
  return env.DEMO_PAYMENT_WEBHOOK_SECRET || env.AUTH_SECRET || "";
}

function hash(value) {
  return createHash("sha256").update(value).digest("hex");
}

function stableHash(value) {
  return hash(JSON.stringify(value));
}

function signatureFor(rawBody, secret) {
  return createHmac("sha256", secret).update(rawBody).digest("hex");
}

function safeEqualHex(left, right) {
  if (typeof left !== "string" || typeof right !== "string" || !/^[a-f0-9]{64}$/i.test(left) || !/^[a-f0-9]{64}$/i.test(right)) return false;
  const a = Buffer.from(left, "hex");
  const b = Buffer.from(right, "hex");
  return a.length === b.length && timingSafeEqual(a, b);
}

function publicIntent(intent) {
  if (!intent) return null;
  const { qrTokenHash: _qrTokenHash, ...safe } = intent;
  return safe;
}

function publicOrder(order) {
  if (!order) return null;
  return { id: order.id, orderNumber: order.orderNumber, status: order.status, paymentStatus: order.paymentStatus };
}

function publicAudit(event) {
  return {
    id: event.id,
    eventType: event.eventType,
    fromStatus: event.fromStatus,
    toStatus: event.toStatus,
    actorType: event.actorType,
    note: event.note,
    createdAt: event.createdAt,
  };
}

function matchingToken(token, tokenHash) {
  return Boolean(token && tokenHash && safeEqualHex(hash(token), tokenHash));
}

function requireSecret() {
  const secret = secretValue();
  if (!secret) throw new Error("demo_payment_secret_missing");
  return secret;
}

async function expireIntentIfNeeded(db, id, now = new Date()) {
  return db.$transaction(async (tx) => {
    const intent = await tx.paymentIntent.findUnique({ where: { id }, include: { order: true } });
    if (!intent) return null;
    if (intent.status !== "PENDING" && intent.status !== "CREATED") return intent;
    const effectiveExpiry = intent.order.expiresAt && intent.order.expiresAt < intent.expiresAt ? intent.order.expiresAt : intent.expiresAt;
    if (effectiveExpiry > now) return intent;
    const updated = await tx.paymentIntent.update({ where: { id }, data: { status: "EXPIRED" } });
    await tx.paymentAuditEvent.create({ data: {
      paymentIntentId: id, eventType: "PAYMENT_EXPIRED", fromStatus: intent.status, toStatus: "EXPIRED",
      actorType: "SYSTEM", note: "This payment attempt expired. The order remains available for payment until its own expiry.",
    } });
    return { ...intent, ...updated };
  }, { isolationLevel: "Serializable" });
}

export async function createDemoPaymentIntent({ db, customerId, orderId, method, app, idempotencyKey }) {
  if (!db) throw new Error("database_not_configured");
  if (!customerId || !orderId || !METHODS.includes(method) || !idempotencyKey || idempotencyKey.length < 16 || idempotencyKey.length > 128) throw new Error("invalid_demo_payment_request");
  if (method === "UPI_APP" ? !APPS.includes(app) : app != null) throw new Error("invalid_demo_payment_app");
  requireSecret();
  const scope = `demo-payment:${customerId}:${orderId}`;
  const requestHash = stableHash({ orderId, method, app: app || null });
  const existingKey = await db.idempotencyKey.findUnique({ where: { scope_key: { scope, key: idempotencyKey } }, include: { paymentIntent: { include: { order: true } } } });
  if (existingKey) {
    if (existingKey.requestHash !== requestHash) throw new Error("idempotency_key_conflict");
    return { paymentIntent: publicIntent(existingKey.paymentIntent), order: publicOrder(existingKey.paymentIntent.order), duplicate: true };
  }

  const now = new Date();
  try {
    const result = await db.$transaction(async (tx) => {
      const order = await tx.order.findFirst({ where: { id: orderId, userId: customerId }, include: { paymentIntents: { where: { status: { in: ["CREATED", "PENDING"] } } } } });
      if (!order) throw new Error("order_not_found");
      if (order.paymentMethod !== "DEMO" || order.status !== "AWAITING_PAYMENT" || order.paymentStatus !== "PENDING") throw new Error("order_not_payable");
      if (!order.expiresAt || order.expiresAt <= now) throw new Error("order_payment_window_expired");
      for (const stale of order.paymentIntents.filter((intent) => intent.expiresAt <= now)) {
        await tx.paymentIntent.update({ where: { id: stale.id }, data: { status: "EXPIRED" } });
        await tx.paymentAuditEvent.create({ data: {
          paymentIntentId: stale.id, eventType: "PAYMENT_EXPIRED", fromStatus: stale.status, toStatus: "EXPIRED",
          actorType: "SYSTEM", note: "This payment attempt expired. The order remains available for payment until its own expiry.",
        } });
      }
      const activeIntents = order.paymentIntents.filter((intent) => intent.expiresAt > now);
      if (activeIntents.length) return { paymentIntent: activeIntents[0], order, resumed: true };
      const expiresAt = new Date(Math.min(now.getTime() + 5 * 60_000, order.expiresAt.getTime()));
      const created = await tx.paymentIntent.create({ data: {
        orderId, amountPaise: order.totalPaise, currency: "INR", status: "CREATED", method, app: app || null, expiresAt,
      } });
      await tx.paymentAuditEvent.create({ data: {
        paymentIntentId: created.id, eventType: "PAYMENT_INTENT_CREATED", fromStatus: null, toStatus: "CREATED",
        actorType: "CUSTOMER", actorId: customerId, note: "A local demo payment attempt was created.",
      } });
      const pending = await tx.paymentIntent.update({ where: { id: created.id }, data: { status: "PENDING" } });
      await tx.paymentAuditEvent.create({ data: {
        paymentIntentId: created.id, eventType: "PAYMENT_PENDING", fromStatus: "CREATED", toStatus: "PENDING",
        actorType: "SYSTEM", note: "Waiting for a simulated payment result.",
      } });
      await tx.idempotencyKey.create({ data: { scope, key: idempotencyKey, requestHash, paymentIntentId: pending.id } });
      return { paymentIntent: pending, order };
    }, { isolationLevel: "Serializable", maxWait: 5000, timeout: 10000 });
    return { paymentIntent: publicIntent(result.paymentIntent), order: publicOrder(result.order), duplicate: false, resumed: Boolean(result.resumed) };
  } catch (error) {
    if (error?.code === "P2002" || error?.code === "P2034") {
      const raced = await db.idempotencyKey.findUnique({ where: { scope_key: { scope, key: idempotencyKey } }, include: { paymentIntent: { include: { order: true } } } }).catch(() => null);
      if (raced) {
        if (raced.requestHash !== requestHash) throw new Error("idempotency_key_conflict");
        return { paymentIntent: publicIntent(raced.paymentIntent), order: publicOrder(raced.paymentIntent.order), duplicate: true };
      }
      if (error?.code === "P2034") throw new Error("payment_attempt_conflict_retry");
    }
    throw error;
  }
}

export async function getDemoPaymentIntent(db, id, { customerId, token } = {}) {
  if (!db) throw new Error("database_not_configured");
  const intent = await expireIntentIfNeeded(db, id);
  if (!intent) throw new Error("payment_intent_not_found");
  const isOwner = customerId && intent.order.userId === customerId;
  const hasToken = matchingToken(token, intent.qrTokenHash);
  if (!isOwner && !hasToken) throw new Error("payment_intent_not_found");
  const events = await db.paymentAuditEvent.findMany({ where: { paymentIntentId: id }, orderBy: { createdAt: "asc" } });
  return { paymentIntent: publicIntent(intent), events: events.map(publicAudit), order: publicOrder(intent.order) };
}

function configuredBaseUrl() {
  const raw = process.env.DEMO_PAYMENT_BASE_URL || process.env.NEXT_PUBLIC_SITE_URL || process.env.NEXTAUTH_URL || "http://localhost:3000";
  let parsed;
  try { parsed = new URL(raw); } catch { throw new Error("demo_payment_base_url_invalid"); }
  if (!new Set(["http:", "https:"]).has(parsed.protocol) || parsed.username || parsed.password) throw new Error("demo_payment_base_url_invalid");
  return parsed.origin.replace(/\/$/, "");
}

export async function getDemoPaymentQr(db, id, { customerId } = {}) {
  if (!db) throw new Error("database_not_configured");
  requireSecret();
  const intent = await expireIntentIfNeeded(db, id);
  if (!intent) throw new Error("payment_intent_not_found");
  if (intent.order.userId !== customerId) throw new Error("payment_intent_not_found");
  if (intent.method !== "QR") throw new Error("qr_not_available");
  if (intent.status !== "PENDING") throw new Error("payment_intent_not_payable");
  const token = randomBytes(32).toString("base64url");
  const tokenHash = hash(token);
  await db.$transaction(async (tx) => {
    const changed = await tx.paymentIntent.updateMany({ where: { id, status: "PENDING", expiresAt: { gt: new Date() } }, data: { qrTokenHash: tokenHash } });
    if (changed.count !== 1) throw new Error("payment_intent_not_payable");
    await tx.paymentAuditEvent.create({ data: {
      paymentIntentId: id, eventType: "QR_CODE_ISSUED", fromStatus: "PENDING", toStatus: "PENDING",
      actorType: "CUSTOMER", actorId: customerId, note: "A short lived demo QR code was issued.",
    } });
  });
  const paymentUrl = `${configuredBaseUrl()}/demo-pay/${encodeURIComponent(id)}?token=${encodeURIComponent(token)}`;
  const qrDataUrl = await QRCode.toDataURL(paymentUrl, { errorCorrectionLevel: "M", margin: 2, width: 320 });
  return { paymentUrl, qrDataUrl, expiresAt: intent.expiresAt };
}

async function applySignedResult(db, { eventId, intentId, action, rawBody, signature, actorType = "SYSTEM", actorId = null }) {
  if (!new Set(["success", "fail", "cancel"]).has(action)) throw new Error("invalid_demo_payment_action");
  const secret = requireSecret();
  const expected = signatureFor(rawBody, secret);
  if (!safeEqualHex(signature, expected)) throw new Error("invalid_demo_webhook_signature");
  const payloadHash = hash(rawBody);
  const webhookStatus = action === "success" ? "SUCCESS" : action === "fail" ? "FAILED" : "CANCELLED";
  return db.$transaction(async (tx) => {
    const duplicate = await tx.paymentWebhookEvent.findUnique({ where: { eventId } });
    if (duplicate) {
      if (duplicate.payloadHash !== payloadHash) throw new Error("demo_webhook_event_id_conflict");
      const intent = await tx.paymentIntent.findUnique({ where: { id: duplicate.paymentIntentId }, include: { order: true } });
      return { intent: publicIntent(intent), order: publicOrder(intent?.order), duplicate: true };
    }
    const intent = await tx.paymentIntent.findUnique({ where: { id: intentId }, include: { order: true } });
    if (!intent) throw new Error("payment_intent_not_found");
    const webhookEvent = await tx.paymentWebhookEvent.create({ data: {
      eventId, paymentIntentId: intentId, eventType: `demo.payment.${action}`, payloadHash,
      signatureVerified: true, processedAt: new Date(),
    } });

    if (intent.status !== "PENDING") {
      await tx.paymentAuditEvent.create({ data: {
        paymentIntentId: intentId, eventType: "WEBHOOK_IGNORED", fromStatus: intent.status, toStatus: intent.status,
        actorType, actorId, note: "A signed result was recorded after the attempt was no longer pending.",
        metadataJson: { webhookEventId: webhookEvent.id, payloadHash, action },
      } });
      return { intent: publicIntent(intent), order: publicOrder(intent.order), duplicate: false, ignored: true };
    }

    const orderCurrent = await tx.order.findUnique({ where: { id: intent.orderId } });
    const now = new Date();
    const orderPayable = orderCurrent?.status === "AWAITING_PAYMENT" && orderCurrent.paymentStatus === "PENDING" && orderCurrent.expiresAt && orderCurrent.expiresAt > now;
    const intentPayable = intent.expiresAt > now;
    if (action === "success" && (!orderPayable || !intentPayable)) {
      const expired = await tx.paymentIntent.update({ where: { id: intentId }, data: { status: "EXPIRED" } });
      await tx.paymentAuditEvent.create({ data: {
        paymentIntentId: intentId, eventType: "PAYMENT_EXPIRED", fromStatus: "PENDING", toStatus: "EXPIRED",
        actorType: "SYSTEM", note: "The payment attempt expired before a successful result could be applied.",
        metadataJson: { webhookEventId: webhookEvent.id, payloadHash },
      } });
      return { intent: publicIntent(expired), order: publicOrder(orderCurrent), duplicate: false, ignored: true };
    }
    if (action !== "success" && !intentPayable) {
      const expired = await tx.paymentIntent.update({ where: { id: intentId }, data: { status: "EXPIRED" } });
      await tx.paymentAuditEvent.create({ data: {
        paymentIntentId: intentId, eventType: "PAYMENT_EXPIRED", fromStatus: "PENDING", toStatus: "EXPIRED",
        actorType: "SYSTEM", note: "The payment attempt expired before a result was applied.",
        metadataJson: { webhookEventId: webhookEvent.id, payloadHash },
      } });
      return { intent: publicIntent(expired), order: publicOrder(orderCurrent), duplicate: false, ignored: true };
    }

    const updated = await tx.paymentIntent.update({ where: { id: intentId }, data: { status: webhookStatus } });
    await tx.paymentAuditEvent.create({ data: {
      paymentIntentId: intentId, eventType: `PAYMENT_${webhookStatus}`, fromStatus: "PENDING", toStatus: webhookStatus,
      actorType, actorId, note: action === "success" ? "Demo payment succeeded through the local simulator." : action === "fail" ? "Demo payment failed through the local simulator." : "Demo payment was cancelled through the local simulator.",
      metadataJson: { webhookEventId: webhookEvent.id, payloadHash, action },
    } });

    let resultingOrder = orderCurrent;
    if (action === "success" && orderPayable) {
      resultingOrder = await tx.order.update({ where: { id: intent.orderId }, data: { status: "CONFIRMED", paymentStatus: "PAID", paymentFailureCode: null } });
      await tx.orderStatusHistory.create({ data: { orderId: intent.orderId, status: "CONFIRMED", actorId, note: "Local demo payment succeeded; order confirmed." } });
      const siblings = await tx.paymentIntent.findMany({ where: { orderId: intent.orderId, id: { not: intentId }, status: { in: ["CREATED", "PENDING"] } } });
      for (const sibling of siblings) {
        await tx.paymentIntent.update({ where: { id: sibling.id }, data: { status: "CANCELLED" } });
        await tx.paymentAuditEvent.create({ data: {
          paymentIntentId: sibling.id, eventType: "PAYMENT_CANCELLED", fromStatus: sibling.status, toStatus: "CANCELLED",
          actorType: "SYSTEM", note: "Another payment attempt succeeded for this order.",
        } });
      }
    }
    return { intent: publicIntent(updated), order: publicOrder(resultingOrder), duplicate: false };
  }, { isolationLevel: "Serializable", maxWait: 5000, timeout: 10000 });
}

export async function simulateDemoPayment({ db, intentId, action, actorType = "CUSTOMER", actorId = null, token } = {}) {
  if (!db) throw new Error("database_not_configured");
  const intent = await expireIntentIfNeeded(db, intentId);
  if (!intent) throw new Error("payment_intent_not_found");
  const owner = actorType === "CUSTOMER" && actorId && intent.order.userId === actorId;
  const tokenAllowed = actorType === "CUSTOMER" && matchingToken(token, intent.qrTokenHash);
  if (!owner && !tokenAllowed && actorType !== "ADMIN") throw new Error("payment_intent_not_found");
  if (action === "expire" && actorType === "ADMIN") {
    return db.$transaction(async (tx) => {
      const current = await tx.paymentIntent.findUnique({ where: { id: intentId }, include: { order: true } });
      if (!current) throw new Error("payment_intent_not_found");
      if (!new Set(["CREATED", "PENDING"]).has(current.status)) throw new Error("payment_intent_not_pending");
      const updated = await tx.paymentIntent.update({ where: { id: intentId }, data: { status: "EXPIRED" } });
      await tx.paymentAuditEvent.create({ data: {
        paymentIntentId: intentId, eventType: "PAYMENT_EXPIRED", fromStatus: current.status, toStatus: "EXPIRED",
        actorType: "ADMIN", actorId, note: "An administrator marked this demo payment attempt expired.",
      } });
      return { intent: publicIntent(updated), order: publicOrder(current.order), duplicate: false };
    }, { isolationLevel: "Serializable" });
  }
  if (!new Set(["success", "fail", "cancel"]).has(action)) throw new Error("invalid_demo_payment_action");
  if (intent.status !== "PENDING") throw new Error("payment_intent_not_pending");
  const rawBody = JSON.stringify({ eventId: `demo_${intentId}_${randomBytes(12).toString("hex")}`, paymentIntentId: intentId, action });
  const signature = signatureFor(rawBody, requireSecret());
  const payload = JSON.parse(rawBody);
  return applySignedResult(db, {
    eventId: payload.eventId, intentId, action, rawBody, signature, actorType, actorId,
  });
}

export async function processDemoWebhook({ db, rawBody, signature } = {}) {
  if (!db) throw new Error("database_not_configured");
  if (typeof rawBody !== "string" || rawBody.length > 16_384) throw new Error("invalid_demo_webhook_payload");
  let payload;
  try { payload = JSON.parse(rawBody); } catch { throw new Error("invalid_demo_webhook_payload"); }
  if (!payload || typeof payload.eventId !== "string" || payload.eventId.length < 8 || payload.eventId.length > 120 || typeof payload.paymentIntentId !== "string" || payload.paymentIntentId.length > 128 || typeof payload.action !== "string") throw new Error("invalid_demo_webhook_payload");
  return applySignedResult(db, {
    eventId: payload.eventId, intentId: payload.paymentIntentId, action: payload.action,
    rawBody, signature, actorType: "WEBHOOK", actorId: null,
  });
}

export async function expireDemoPaymentIntents(db, now = new Date(), limit = 200) {
  if (!db) throw new Error("database_not_configured");
  const pending = await db.paymentIntent.findMany({
    where: {
      status: { in: ["CREATED", "PENDING"] },
      OR: [
        { expiresAt: { lte: now } },
        { order: { expiresAt: { lte: now } } },
      ],
    },
    select: { id: true },
    orderBy: { expiresAt: "asc" },
    take: Math.min(1000, Math.max(1, limit)),
  });
  let count = 0;
  for (const { id } of pending) {
    const intent = await expireIntentIfNeeded(db, id, now);
    if (intent?.status === "EXPIRED") count += 1;
  }
  return count;
}

function parseFilterDate(value, end = false) {
  if (value == null || value === "") return undefined;
  if (typeof value !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(value)) throw new Error("invalid_payment_date_filter");
  const date = new Date(`${value}T00:00:00.000Z`);
  if (!Number.isFinite(date.getTime()) || date.toISOString().slice(0, 10) !== value) throw new Error("invalid_payment_date_filter");
  if (end) date.setUTCDate(date.getUTCDate() + 1);
  return date;
}

function adminWhere(filters = {}) {
  const where = {};
  if (filters.status) {
    if (!STATUSES.includes(filters.status)) throw new Error("invalid_demo_payment_status");
    where.status = filters.status;
  }
  if (filters.method) {
    if (!METHODS.includes(filters.method)) throw new Error("invalid_demo_payment_method");
    where.method = filters.method;
  }
  if (filters.orderId) where.orderId = filters.orderId;
  const from = parseFilterDate(filters.from);
  const to = parseFilterDate(filters.to, true);
  if (from || to) where.createdAt = { ...(from ? { gte: from } : {}), ...(to ? { lt: to } : {}) };
  return where;
}

function adminIntent(intent) {
  if (!intent) return null;
  const safe = publicIntent(intent);
  return {
    ...safe,
    order: intent.order ? { id: intent.order.id, orderNumber: intent.order.orderNumber, status: intent.order.status, paymentStatus: intent.order.paymentStatus, totalPaise: intent.order.totalPaise, createdAt: intent.order.createdAt } : null,
    auditEvents: (intent.auditEvents || []).map(publicAudit),
    webhookEvents: (intent.webhookEvents || []).map((event) => ({ id: event.id, eventId: event.eventId, eventType: event.eventType, payloadHash: event.payloadHash, signatureVerified: event.signatureVerified, processedAt: event.processedAt, createdAt: event.createdAt })),
    idempotency: intent.idempotency ? { key: intent.idempotency.key, requestHash: intent.idempotency.requestHash } : null,
  };
}

export async function listDemoPayments(db, filters = {}) {
  if (!db) throw new Error("database_not_configured");
  const where = adminWhere(filters);
  const limit = Math.min(100, Math.max(1, Number.isInteger(Number(filters.limit)) ? Number(filters.limit) : 50));
  const [rows, grouped, totalRows, terminalRows] = await Promise.all([
    db.paymentIntent.findMany({ where, take: limit + 1, ...(filters.cursor ? { cursor: { id: filters.cursor }, skip: 1 } : {}), orderBy: [{ createdAt: "desc" }, { id: "desc" }], include: {
      order: { select: { id: true, orderNumber: true, status: true, paymentStatus: true, totalPaise: true } },
      idempotency: { select: { key: true, requestHash: true } },
      auditEvents: { orderBy: { createdAt: "asc" }, select: { id: true, eventType: true, fromStatus: true, toStatus: true, actorType: true, note: true, createdAt: true } },
      webhookEvents: { orderBy: { createdAt: "asc" }, select: { id: true, eventId: true, eventType: true, payloadHash: true, signatureVerified: true, processedAt: true, createdAt: true } },
    } }),
    db.paymentIntent.groupBy({ by: ["status"], where, _count: { _all: true }, _sum: { amountPaise: true } }),
    db.paymentIntent.findMany({ where, select: { id: true, status: true, amountPaise: true, createdAt: true } }),
    db.paymentIntent.findMany({ where: { ...where, status: { in: ["SUCCESS", "FAILED"] } }, select: { id: true, createdAt: true, auditEvents: { where: { eventType: { in: ["PAYMENT_SUCCESS", "PAYMENT_FAILED"] } }, orderBy: { createdAt: "asc" }, take: 1, select: { createdAt: true } } } }),
  ]);
  const byStatus = Object.fromEntries(STATUSES.map((status) => [status, 0]));
  let volumePaise = 0;
  for (const row of grouped) {
    byStatus[row.status] = row._count._all;
    if (row.status === "SUCCESS") volumePaise = row._sum.amountPaise || 0;
  }
  const terminalCount = STATUSES.filter((status) => TERMINAL.has(status)).reduce((sum, status) => sum + byStatus[status], 0);
  let elapsedTotalMs = 0;
  let averageSampleCount = 0;
  for (const row of terminalRows) {
    const terminalEvent = row.auditEvents[0];
    if (!terminalEvent) continue;
    const elapsed = terminalEvent.createdAt.getTime() - row.createdAt.getTime();
    if (elapsed >= 0 && Number.isFinite(elapsed)) { elapsedTotalMs += elapsed; averageSampleCount += 1; }
  }
  const hasMore = rows.length > limit;
  const page = hasMore ? rows.slice(0, limit) : rows;
  return {
    payments: page.map(adminIntent),
    nextCursor: hasMore ? page[page.length - 1]?.id || null : null,
    metrics: {
      total: totalRows.length,
      byStatus,
      pendingCount: byStatus.PENDING,
      createdCount: byStatus.CREATED,
      volumePaise,
      successRatePct: terminalCount ? Math.round((byStatus.SUCCESS / terminalCount) * 10000) / 100 : null,
      failureRatePct: terminalCount ? Math.round(((byStatus.FAILED + byStatus.CANCELLED + byStatus.EXPIRED) / terminalCount) * 10000) / 100 : null,
      averagePaymentTimeMs: averageSampleCount ? Math.round(elapsedTotalMs / averageSampleCount) : null,
      averagePaymentTimeSampleCount: averageSampleCount,
    },
  };
}

export async function getDemoPaymentForAdmin(db, id) {
  if (!db) throw new Error("database_not_configured");
  const intent = await db.paymentIntent.findUnique({ where: { id }, include: {
    order: true,
    idempotency: { select: { key: true, requestHash: true } },
    auditEvents: { orderBy: { createdAt: "asc" } },
    webhookEvents: { orderBy: { createdAt: "asc" } },
  } });
  if (!intent) throw new Error("payment_intent_not_found");
  return adminIntent(intent);
}
