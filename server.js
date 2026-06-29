const http = require("node:http");
const fs = require("node:fs");
const path = require("node:path");
const crypto = require("node:crypto");
const { promisify } = require("node:util");
const { DatabaseSync } = require("node:sqlite");

const scrypt = promisify(crypto.scrypt);
const ROOT = __dirname;

function loadEnv() {
  const envPath = path.join(ROOT, ".env");
  if (!fs.existsSync(envPath)) return;
  for (const line of fs.readFileSync(envPath, "utf8").split(/\r?\n/)) {
    const match = line.match(/^\s*([A-Z0-9_]+)\s*=\s*(.*)\s*$/i);
    if (!match || match[1] in process.env) continue;
    process.env[match[1]] = match[2].replace(/^["']|["']$/g, "");
  }
}

loadEnv();

const PORT = Number(process.env.PORT || 4173);
const BASE_URL = process.env.BASE_URL || `http://localhost:${PORT}`;
const DATABASE_PATH = process.env.DATABASE_PATH || path.join(ROOT, "data", "fitnova.db");
const SESSION_DAYS = 30;
const MAX_BODY_SIZE = 1024 * 1024;
const IS_PRODUCTION = process.env.NODE_ENV === "production";
const REQUIRE_EMAIL_VERIFICATION = process.env.REQUIRE_EMAIL_VERIFICATION === "true" || IS_PRODUCTION;
const TRUST_PROXY = process.env.TRUST_PROXY === "true";
const rateLimits = new Map();

const plans = {
  essential: { id: "essential", name: "Essential", monthly: 99900, yearly: 958800 },
  momentum: { id: "momentum", name: "Momentum", monthly: 199900, yearly: 1918800 },
  limitless: { id: "limitless", name: "Limitless", monthly: 399900, yearly: 3838800 },
};

fs.mkdirSync(path.dirname(DATABASE_PATH), { recursive: true });
const db = new DatabaseSync(DATABASE_PATH);
db.exec(`
  PRAGMA journal_mode = WAL;
  PRAGMA foreign_keys = ON;

  CREATE TABLE IF NOT EXISTS users (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    name TEXT NOT NULL,
    email TEXT NOT NULL UNIQUE COLLATE NOCASE,
    password_hash TEXT NOT NULL,
    created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
  );

  CREATE TABLE IF NOT EXISTS sessions (
    token_hash TEXT PRIMARY KEY,
    user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    expires_at TEXT NOT NULL,
    created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
  );

  CREATE TABLE IF NOT EXISTS leads (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    name TEXT NOT NULL,
    email TEXT NOT NULL COLLATE NOCASE,
    goal TEXT NOT NULL,
    status TEXT NOT NULL DEFAULT 'new',
    created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
  );

  CREATE TABLE IF NOT EXISTS payments (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    plan_id TEXT NOT NULL,
    billing TEXT NOT NULL,
    amount INTEGER NOT NULL,
    provider TEXT NOT NULL,
    provider_session_id TEXT,
    status TEXT NOT NULL DEFAULT 'pending',
    created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
    updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
  );

  CREATE TABLE IF NOT EXISTS memberships (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    user_id INTEGER NOT NULL UNIQUE REFERENCES users(id) ON DELETE CASCADE,
    plan_id TEXT NOT NULL,
    billing TEXT NOT NULL,
    status TEXT NOT NULL,
    stripe_subscription_id TEXT,
    started_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
    updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
  );

  CREATE TABLE IF NOT EXISTS webhook_events (
    event_id TEXT PRIMARY KEY,
    created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
  );

  CREATE TABLE IF NOT EXISTS auth_tokens (
    token_hash TEXT PRIMARY KEY,
    user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    purpose TEXT NOT NULL,
    expires_at TEXT NOT NULL,
    used_at TEXT,
    created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
  );

  CREATE TABLE IF NOT EXISTS email_outbox (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    recipient TEXT NOT NULL,
    subject TEXT NOT NULL,
    html TEXT NOT NULL,
    provider TEXT NOT NULL,
    status TEXT NOT NULL,
    created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
  );

  CREATE TABLE IF NOT EXISTS audit_logs (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    user_id INTEGER REFERENCES users(id) ON DELETE SET NULL,
    action TEXT NOT NULL,
    entity_type TEXT,
    entity_id TEXT,
    ip_address TEXT,
    details TEXT,
    created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
  );
`);

function ensureColumn(table, column, definition) {
  const columns = db.prepare(`PRAGMA table_info(${table})`).all();
  if (!columns.some((item) => item.name === column)) db.exec(`ALTER TABLE ${table} ADD COLUMN ${column} ${definition}`);
}

ensureColumn("users", "role", "TEXT NOT NULL DEFAULT 'member'");
ensureColumn("users", "email_verified_at", "TEXT");
ensureColumn("payments", "provider_payment_id", "TEXT");
ensureColumn("memberships", "current_period_end", "TEXT");
ensureColumn("memberships", "cancel_at_period_end", "INTEGER NOT NULL DEFAULT 0");
db.exec(`
  PRAGMA busy_timeout = 5000;
  DELETE FROM sessions WHERE expires_at <= CURRENT_TIMESTAMP;
  DELETE FROM auth_tokens WHERE expires_at <= CURRENT_TIMESTAMP OR used_at IS NOT NULL;
  CREATE INDEX IF NOT EXISTS idx_sessions_expires_at ON sessions(expires_at);
  CREATE INDEX IF NOT EXISTS idx_auth_tokens_lookup ON auth_tokens(token_hash, purpose, expires_at);
  CREATE UNIQUE INDEX IF NOT EXISTS idx_payments_provider_session ON payments(provider_session_id) WHERE provider_session_id IS NOT NULL;
  CREATE UNIQUE INDEX IF NOT EXISTS idx_payments_provider_payment ON payments(provider_payment_id) WHERE provider_payment_id IS NOT NULL;
  CREATE INDEX IF NOT EXISTS idx_leads_created_at ON leads(created_at);
  CREATE INDEX IF NOT EXISTS idx_audit_logs_created_at ON audit_logs(created_at);
`);

const statements = {
  userByEmail: db.prepare("SELECT * FROM users WHERE email = ?"),
  userById: db.prepare("SELECT id, name, email, role, email_verified_at, created_at FROM users WHERE id = ?"),
  insertUser: db.prepare("INSERT INTO users (name, email, password_hash) VALUES (?, ?, ?)"),
  insertSession: db.prepare("INSERT INTO sessions (token_hash, user_id, expires_at) VALUES (?, ?, ?)"),
  deleteSession: db.prepare("DELETE FROM sessions WHERE token_hash = ?"),
  sessionUser: db.prepare(`
    SELECT users.id, users.name, users.email, users.role, users.email_verified_at, users.created_at
    FROM sessions JOIN users ON users.id = sessions.user_id
    WHERE sessions.token_hash = ? AND sessions.expires_at > CURRENT_TIMESTAMP
  `),
  insertLead: db.prepare("INSERT INTO leads (name, email, goal) VALUES (?, ?, ?)"),
  insertPayment: db.prepare(`
    INSERT INTO payments (user_id, plan_id, billing, amount, provider, provider_session_id, status)
    VALUES (?, ?, ?, ?, ?, ?, ?)
  `),
  updatePaymentSession: db.prepare("UPDATE payments SET provider_session_id = ?, updated_at = CURRENT_TIMESTAMP WHERE id = ?"),
  paymentBySession: db.prepare("SELECT * FROM payments WHERE provider_session_id = ?"),
  completePaymentBySession: db.prepare("UPDATE payments SET status = 'succeeded', updated_at = CURRENT_TIMESTAMP WHERE provider_session_id = ?"),
  completePayment: db.prepare("UPDATE payments SET status = 'succeeded', provider_payment_id = ?, updated_at = CURRENT_TIMESTAMP WHERE provider_session_id = ?"),
  failPayment: db.prepare("UPDATE payments SET status = 'failed', provider_payment_id = ?, updated_at = CURRENT_TIMESTAMP WHERE provider_session_id = ? AND status = 'pending'"),
  membershipByUser: db.prepare(`
    SELECT id, user_id, plan_id, billing,
      CASE WHEN status = 'active' AND current_period_end IS NOT NULL AND current_period_end <= CURRENT_TIMESTAMP THEN 'expired' ELSE status END AS status,
      stripe_subscription_id, started_at, updated_at, current_period_end, cancel_at_period_end
    FROM memberships WHERE user_id = ?
  `),
  upsertMembership: db.prepare(`
    INSERT INTO memberships (user_id, plan_id, billing, status, stripe_subscription_id, current_period_end)
    VALUES (?, ?, ?, 'active', ?, ?)
    ON CONFLICT(user_id) DO UPDATE SET
      plan_id = excluded.plan_id,
      billing = excluded.billing,
      status = 'active',
      stripe_subscription_id = COALESCE(excluded.stripe_subscription_id, memberships.stripe_subscription_id),
      current_period_end = excluded.current_period_end,
      cancel_at_period_end = 0,
      updated_at = CURRENT_TIMESTAMP
  `),
  cancelMembership: db.prepare("UPDATE memberships SET cancel_at_period_end = 1, updated_at = CURRENT_TIMESTAMP WHERE user_id = ?"),
  webhookExists: db.prepare("SELECT event_id FROM webhook_events WHERE event_id = ?"),
  insertWebhook: db.prepare("INSERT INTO webhook_events (event_id) VALUES (?)"),
  insertToken: db.prepare("INSERT INTO auth_tokens (token_hash, user_id, purpose, expires_at) VALUES (?, ?, ?, ?)"),
  tokenByHash: db.prepare("SELECT * FROM auth_tokens WHERE token_hash = ? AND purpose = ? AND used_at IS NULL AND expires_at > CURRENT_TIMESTAMP"),
  useToken: db.prepare("UPDATE auth_tokens SET used_at = CURRENT_TIMESTAMP WHERE token_hash = ?"),
  verifyUser: db.prepare("UPDATE users SET email_verified_at = CURRENT_TIMESTAMP WHERE id = ?"),
  updatePassword: db.prepare("UPDATE users SET password_hash = ? WHERE id = ?"),
  deleteUserSessions: db.prepare("DELETE FROM sessions WHERE user_id = ?"),
  insertOutbox: db.prepare("INSERT INTO email_outbox (recipient, subject, html, provider, status) VALUES (?, ?, ?, ?, ?)"),
  insertAudit: db.prepare("INSERT INTO audit_logs (user_id, action, entity_type, entity_id, ip_address, details) VALUES (?, ?, ?, ?, ?, ?)"),
  adminMetrics: db.prepare(`
    SELECT
      (SELECT COUNT(*) FROM users) AS users,
      (SELECT COUNT(*) FROM users WHERE email_verified_at IS NOT NULL) AS verified_users,
      (SELECT COUNT(*) FROM leads) AS leads,
      (SELECT COUNT(*) FROM memberships WHERE status = 'active' AND (current_period_end IS NULL OR current_period_end > CURRENT_TIMESTAMP)) AS active_memberships,
      (SELECT COALESCE(SUM(amount), 0) FROM payments WHERE status = 'succeeded') AS revenue
  `),
  adminUsers: db.prepare(`
    SELECT users.id, users.name, users.email, users.role, users.email_verified_at, users.created_at,
      memberships.plan_id, memberships.billing,
      CASE WHEN memberships.status = 'active' AND memberships.current_period_end IS NOT NULL AND memberships.current_period_end <= CURRENT_TIMESTAMP THEN 'expired' ELSE memberships.status END AS membership_status
    FROM users LEFT JOIN memberships ON memberships.user_id = users.id
    ORDER BY users.created_at DESC LIMIT 200
  `),
  adminLeads: db.prepare("SELECT * FROM leads ORDER BY created_at DESC LIMIT 300"),
  adminPayments: db.prepare(`
    SELECT payments.id, payments.plan_id, payments.billing, payments.amount, payments.provider, payments.status, payments.created_at,
      users.name, users.email
    FROM payments JOIN users ON users.id = payments.user_id
    ORDER BY payments.created_at DESC LIMIT 300
  `),
  adminAudit: db.prepare(`
    SELECT audit_logs.*, users.email AS user_email
    FROM audit_logs LEFT JOIN users ON users.id = audit_logs.user_id
    ORDER BY audit_logs.created_at DESC LIMIT 300
  `),
  updateLeadStatus: db.prepare("UPDATE leads SET status = ? WHERE id = ?"),
};

function sendJson(res, status, body, headers = {}) {
  res.writeHead(status, {
    "Content-Type": "application/json; charset=utf-8",
    "Cache-Control": "no-store",
    "X-Content-Type-Options": "nosniff",
    "X-Frame-Options": "DENY",
    "Referrer-Policy": "strict-origin-when-cross-origin",
    "Permissions-Policy": "camera=(), microphone=(), geolocation=()",
    ...(IS_PRODUCTION ? { "Strict-Transport-Security": "max-age=31536000; includeSubDomains" } : {}),
    ...headers,
  });
  res.end(JSON.stringify(body));
}

function sendError(res, status, message) {
  sendJson(res, status, { error: message });
}

function parseCookies(req) {
  return Object.fromEntries(
    String(req.headers.cookie || "")
      .split(";")
      .map((item) => item.trim().split("="))
      .filter(([key]) => key)
      .map(([key, value]) => [key, decodeURIComponent(value || "")]),
  );
}

function tokenHash(token) {
  return crypto.createHash("sha256").update(token).digest("hex");
}

function currentUser(req) {
  const token = parseCookies(req).fitnova_session;
  return token ? statements.sessionUser.get(tokenHash(token)) : null;
}

function requireUser(req, res) {
  const user = currentUser(req);
  if (!user) sendError(res, 401, "Please log in to continue.");
  return user;
}

function requireAdmin(req, res) {
  const user = requireUser(req, res);
  if (!user) return null;
  if (user.role !== "admin") {
    sendError(res, 403, "Administrator access required.");
    return null;
  }
  return user;
}

function requestIp(req) {
  const forwarded = TRUST_PROXY ? req.headers["x-forwarded-for"] : null;
  return String(forwarded || req.socket.remoteAddress || "").split(",")[0].trim();
}

function audit(req, userId, action, entityType = null, entityId = null, details = null) {
  statements.insertAudit.run(userId || null, action, entityType, entityId ? String(entityId) : null, requestIp(req), details ? JSON.stringify(details) : null);
}

function rateLimit(req, res, bucket, limit, windowMs) {
  const key = `${bucket}:${requestIp(req)}`;
  const now = Date.now();
  const existing = rateLimits.get(key);
  if (!existing || existing.resetAt <= now) {
    rateLimits.set(key, { count: 1, resetAt: now + windowMs });
    return true;
  }
  existing.count += 1;
  if (existing.count <= limit) return true;
  sendJson(res, 429, { error: "Too many requests. Please try again shortly." }, { "Retry-After": String(Math.ceil((existing.resetAt - now) / 1000)) });
  return false;
}

function validOrigin(req) {
  if (!["POST", "PUT", "PATCH", "DELETE"].includes(req.method)) return true;
  if (req.url.startsWith("/api/razorpay/webhook")) return true;
  const origin = req.headers.origin;
  const forwardedProto = TRUST_PROXY ? req.headers["x-forwarded-proto"] : null;
  const requestOrigin = `${forwardedProto || "http"}://${req.headers.host}`;
  return !origin || origin === new URL(BASE_URL).origin || origin === requestOrigin;
}

function sessionCookie(token) {
  const secure = BASE_URL.startsWith("https://") ? "; Secure" : "";
  return `fitnova_session=${encodeURIComponent(token)}; HttpOnly; SameSite=Lax; Path=/; Max-Age=${SESSION_DAYS * 86400}${secure}`;
}

function clearSessionCookie() {
  return "fitnova_session=; HttpOnly; SameSite=Lax; Path=/; Max-Age=0";
}

function createSession(userId) {
  const token = crypto.randomBytes(32).toString("hex");
  const expires = new Date(Date.now() + SESSION_DAYS * 86400 * 1000).toISOString().replace("T", " ").slice(0, 19);
  statements.insertSession.run(tokenHash(token), userId, expires);
  return token;
}

async function hashPassword(password) {
  const salt = crypto.randomBytes(16).toString("hex");
  const derived = await scrypt(password, salt, 64);
  return `${salt}:${Buffer.from(derived).toString("hex")}`;
}

async function verifyPassword(password, stored) {
  const [salt, expectedHex] = String(stored).split(":");
  if (!salt || !expectedHex) return false;
  const actual = Buffer.from(await scrypt(password, salt, 64));
  const expected = Buffer.from(expectedHex, "hex");
  return actual.length === expected.length && crypto.timingSafeEqual(actual, expected);
}

function readBody(req, raw = false) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    let size = 0;
    req.on("data", (chunk) => {
      size += chunk.length;
      if (size > MAX_BODY_SIZE) {
        reject(new Error("Request body is too large."));
        req.destroy();
        return;
      }
      chunks.push(chunk);
    });
    req.on("end", () => {
      const buffer = Buffer.concat(chunks);
      if (raw) return resolve(buffer);
      if (!buffer.length) return resolve({});
      try {
        resolve(JSON.parse(buffer.toString("utf8")));
      } catch {
        reject(new Error("Invalid JSON request body."));
      }
    });
    req.on("error", reject);
  });
}

function validEmail(email) {
  return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(String(email));
}

function membershipView(row) {
  if (!row) return null;
  return {
    planId: row.plan_id,
    planName: plans[row.plan_id]?.name || row.plan_id,
    billing: row.billing,
    status: row.status,
    startedAt: row.started_at,
    currentPeriodEnd: row.current_period_end,
    cancelAtPeriodEnd: Boolean(row.cancel_at_period_end),
  };
}

function userView(user) {
  if (!user) return null;
  return {
    id: user.id,
    name: user.name,
    email: user.email,
    role: user.role,
    emailVerified: Boolean(user.email_verified_at),
    createdAt: user.created_at,
  };
}

function createAuthToken(userId, purpose, hours) {
  const token = crypto.randomBytes(32).toString("hex");
  const expiresAt = new Date(Date.now() + hours * 3600 * 1000).toISOString().replace("T", " ").slice(0, 19);
  statements.insertToken.run(tokenHash(token), userId, purpose, expiresAt);
  return token;
}

async function sendEmail(recipient, subject, html) {
  let provider = "local";
  let status = "saved";
  if (process.env.RESEND_API_KEY && process.env.EMAIL_FROM) {
    provider = "resend";
    const response = await fetch("https://api.resend.com/emails", {
      method: "POST",
      headers: { Authorization: `Bearer ${process.env.RESEND_API_KEY}`, "Content-Type": "application/json" },
      body: JSON.stringify({ from: process.env.EMAIL_FROM, to: [recipient], subject, html }),
    });
    if (!response.ok) {
      const failure = await response.json().catch(() => ({}));
      const reason = failure.message || "Email provider rejected the request.";
      statements.insertOutbox.run(recipient, subject, `[Delivery failed: ${reason}]`, provider, "failed");
      throw new Error(`Email delivery failed: ${reason}`);
    }
    status = "sent";
  }
  statements.insertOutbox.run(recipient, subject, provider === "local" ? html : "[Delivered via Resend]", provider, status);
  return { provider, status };
}

async function sendVerificationEmail(user) {
  const token = createAuthToken(user.id, "verify_email", 24);
  const link = `${BASE_URL}/api/auth/verify?token=${encodeURIComponent(token)}`;
  await sendEmail(user.email, "Verify your FitNova email", `<h1>Welcome to FitNova</h1><p>Verify your email to protect your account.</p><p><a href="${link}">Verify email</a></p>`);
  return !IS_PRODUCTION && !process.env.RESEND_API_KEY ? link : undefined;
}

async function sendResetEmail(user) {
  const token = createAuthToken(user.id, "reset_password", 1);
  const link = `${BASE_URL}/?reset_token=${encodeURIComponent(token)}`;
  await sendEmail(user.email, "Reset your FitNova password", `<h1>Password reset</h1><p>This link expires in one hour.</p><p><a href="${link}">Reset password</a></p>`);
  return !IS_PRODUCTION && !process.env.RESEND_API_KEY ? link : undefined;
}

async function bootstrapAdmin() {
  const email = String(process.env.ADMIN_EMAIL || "").trim().toLowerCase();
  const password = String(process.env.ADMIN_PASSWORD || "");
  if (!email || password.length < 12) return;
  const existing = statements.userByEmail.get(email);
  if (existing) {
    db.prepare("UPDATE users SET role = 'admin', email_verified_at = COALESCE(email_verified_at, CURRENT_TIMESTAMP) WHERE id = ?").run(existing.id);
    return;
  }
  const passwordHash = await hashPassword(password);
  const result = statements.insertUser.run("FitNova Admin", email, passwordHash);
  db.prepare("UPDATE users SET role = 'admin', email_verified_at = CURRENT_TIMESTAMP WHERE id = ?").run(Number(result.lastInsertRowid));
}

function validateProductionConfig() {
  if (!IS_PRODUCTION) return;
  const required = ["BASE_URL", "RAZORPAY_KEY_ID", "RAZORPAY_KEY_SECRET", "RAZORPAY_WEBHOOK_SECRET", "RESEND_API_KEY", "EMAIL_FROM", "ADMIN_EMAIL", "ADMIN_PASSWORD"];
  const missing = required.filter((key) => !process.env[key]);
  if (missing.length) throw new Error(`Missing production environment variables: ${missing.join(", ")}`);
  const placeholders = required.filter((key) => /replace|your-domain|change-this|example\.(com|org|net)/i.test(String(process.env[key])));
  if (placeholders.length) throw new Error(`Replace placeholder production values: ${placeholders.join(", ")}`);
  if (!BASE_URL.startsWith("https://")) throw new Error("Production BASE_URL must use HTTPS.");
  if (String(process.env.ADMIN_PASSWORD).length < 16) throw new Error("ADMIN_PASSWORD must contain at least 16 characters.");
  if (/localhost|127\.0\.0\.1|\.local|\.test/i.test(BASE_URL)) throw new Error("Production BASE_URL must use your real public domain.");
  if (/example\.com|@fitnova\.local/i.test(String(process.env.ADMIN_EMAIL))) throw new Error("ADMIN_EMAIL must be a real administrator email.");
  if (/example\.com/i.test(String(process.env.EMAIL_FROM))) throw new Error("EMAIL_FROM must use a verified sending domain.");
  if (!String(process.env.RAZORPAY_KEY_ID).startsWith("rzp_live_") && process.env.ALLOW_TEST_PAYMENTS !== "true") {
    throw new Error("Production requires a Razorpay live key. Set ALLOW_TEST_PAYMENTS=true only for staging.");
  }
  if (String(process.env.RAZORPAY_KEY_SECRET).length < 16) throw new Error("RAZORPAY_KEY_SECRET appears invalid.");
  if (String(process.env.RAZORPAY_WEBHOOK_SECRET).length < 16) throw new Error("RAZORPAY_WEBHOOK_SECRET must contain at least 16 characters.");
  if (!String(process.env.RESEND_API_KEY).startsWith("re_")) throw new Error("RESEND_API_KEY appears invalid.");
}

async function razorpayRequest(endpoint, options = {}) {
  const credentials = Buffer.from(`${process.env.RAZORPAY_KEY_ID}:${process.env.RAZORPAY_KEY_SECRET}`).toString("base64");
  const response = await fetch(`https://api.razorpay.com/v1${endpoint}`, {
    method: options.method || "POST",
    headers: {
      Authorization: `Basic ${credentials}`,
      ...(options.body ? { "Content-Type": "application/json" } : {}),
    },
    body: options.body ? JSON.stringify(options.body) : undefined,
  });
  const result = await response.json();
  if (!response.ok) throw new Error(result.error?.description || "Razorpay request failed.");
  return result;
}

function verifyRazorpaySignature(message, signature, secret) {
  if (!message || !signature || !secret) return false;
  const expected = crypto.createHmac("sha256", secret).update(message).digest("hex");
  const actualBuffer = Buffer.from(signature, "hex");
  const expectedBuffer = Buffer.from(expected, "hex");
  return actualBuffer.length === expectedBuffer.length && crypto.timingSafeEqual(actualBuffer, expectedBuffer);
}

function activateMembership({ userId, planId, billing, sessionId, paymentId = null, subscriptionId = null }) {
  const plan = plans[planId];
  if (!plan || !["monthly", "yearly"].includes(billing)) return;
  const periodEnd = new Date(Date.now() + (billing === "yearly" ? 365 : 30) * 86400 * 1000).toISOString().replace("T", " ").slice(0, 19);
  db.exec("BEGIN IMMEDIATE");
  try {
    if (paymentId) statements.completePayment.run(paymentId, sessionId);
    else statements.completePaymentBySession.run(sessionId);
    statements.upsertMembership.run(userId, planId, billing, subscriptionId, periodEnd);
    db.exec("COMMIT");
  } catch (error) {
    db.exec("ROLLBACK");
    throw error;
  }
}

async function handleApi(req, res, url) {
  if (req.method === "GET" && url.pathname === "/api/health") {
    const database = db.prepare("SELECT 1 AS ok").get().ok === 1 ? "sqlite" : "unavailable";
    return sendJson(res, 200, {
      ok: true,
      database,
      payments: process.env.RAZORPAY_KEY_ID && process.env.RAZORPAY_KEY_SECRET ? "razorpay" : "demo",
      email: process.env.RESEND_API_KEY ? "resend" : "local-outbox",
      environment: IS_PRODUCTION ? "production" : "development",
    });
  }

  if (req.method === "GET" && url.pathname === "/api/plans") {
    return sendJson(res, 200, { plans: Object.values(plans) });
  }

  if (req.method === "GET" && url.pathname === "/api/auth/me") {
    const user = currentUser(req);
    return sendJson(res, 200, { user: userView(user), membership: user ? membershipView(statements.membershipByUser.get(user.id)) : null });
  }

  if (req.method === "POST" && url.pathname === "/api/leads") {
    if (!rateLimit(req, res, "leads", 10, 60 * 60 * 1000)) return;
    const body = await readBody(req);
    const name = String(body.name || "").trim();
    const email = String(body.email || "").trim().toLowerCase();
    const goal = String(body.goal || "").trim();
    if (name.length < 2 || name.length > 80 || !validEmail(email) || goal.length < 2 || goal.length > 100) {
      return sendError(res, 400, "Please provide a valid name, email, and goal.");
    }
    const result = statements.insertLead.run(name, email, goal);
    audit(req, null, "lead.created", "lead", result.lastInsertRowid, { email, goal });
    return sendJson(res, 201, { id: Number(result.lastInsertRowid), message: "Your free-week request is saved." });
  }

  if (req.method === "POST" && url.pathname === "/api/auth/register") {
    if (!rateLimit(req, res, "register", 8, 15 * 60 * 1000)) return;
    const body = await readBody(req);
    const name = String(body.name || "").trim();
    const email = String(body.email || "").trim().toLowerCase();
    const password = String(body.password || "");
    if (name.length < 2 || name.length > 80 || !validEmail(email) || password.length < 8 || password.length > 128) {
      return sendError(res, 400, "Use a valid name, email, and password of at least 8 characters.");
    }
    if (statements.userByEmail.get(email)) return sendError(res, 409, "An account with that email already exists.");
    const passwordHash = await hashPassword(password);
    const result = statements.insertUser.run(name, email, passwordHash);
    const user = statements.userById.get(Number(result.lastInsertRowid));
    const token = createSession(user.id);
    const verificationUrl = await sendVerificationEmail(user);
    audit(req, user.id, "user.registered", "user", user.id);
    return sendJson(res, 201, { user: userView(user), membership: null, verificationUrl }, { "Set-Cookie": sessionCookie(token) });
  }

  if (req.method === "POST" && url.pathname === "/api/auth/login") {
    if (!rateLimit(req, res, "login", 12, 15 * 60 * 1000)) return;
    const body = await readBody(req);
    const email = String(body.email || "").trim().toLowerCase();
    const userRow = statements.userByEmail.get(email);
    if (!userRow || !(await verifyPassword(String(body.password || ""), userRow.password_hash))) {
      audit(req, null, "user.login_failed", "user", null, { email });
      return sendError(res, 401, "Incorrect email or password.");
    }
    const token = createSession(userRow.id);
    const user = statements.userById.get(userRow.id);
    audit(req, user.id, "user.login", "user", user.id);
    return sendJson(res, 200, { user: userView(user), membership: membershipView(statements.membershipByUser.get(user.id)) }, { "Set-Cookie": sessionCookie(token) });
  }

  if (req.method === "POST" && url.pathname === "/api/auth/logout") {
    const user = currentUser(req);
    const token = parseCookies(req).fitnova_session;
    if (token) statements.deleteSession.run(tokenHash(token));
    if (user) audit(req, user.id, "user.logout", "user", user.id);
    return sendJson(res, 200, { ok: true }, { "Set-Cookie": clearSessionCookie() });
  }

  if (req.method === "GET" && url.pathname === "/api/auth/verify") {
    const rawToken = String(url.searchParams.get("token") || "");
    const token = statements.tokenByHash.get(tokenHash(rawToken), "verify_email");
    if (!token) {
      res.writeHead(302, { Location: `${BASE_URL}/?verified=invalid` });
      return res.end();
    }
    statements.verifyUser.run(token.user_id);
    statements.useToken.run(tokenHash(rawToken));
    audit(req, token.user_id, "user.email_verified", "user", token.user_id);
    res.writeHead(302, { Location: `${BASE_URL}/?verified=1` });
    return res.end();
  }

  if (req.method === "POST" && url.pathname === "/api/auth/resend-verification") {
    if (!rateLimit(req, res, "verification", 5, 60 * 60 * 1000)) return;
    const user = requireUser(req, res);
    if (!user) return;
    if (user.email_verified_at) return sendJson(res, 200, { message: "Your email is already verified." });
    const verificationUrl = await sendVerificationEmail(user);
    return sendJson(res, 200, { message: "Verification email sent.", verificationUrl });
  }

  if (req.method === "POST" && url.pathname === "/api/auth/forgot-password") {
    if (!rateLimit(req, res, "forgot", 5, 60 * 60 * 1000)) return;
    const body = await readBody(req);
    const user = statements.userByEmail.get(String(body.email || "").trim().toLowerCase());
    let resetUrl;
    if (user) {
      resetUrl = await sendResetEmail(user);
      audit(req, user.id, "user.password_reset_requested", "user", user.id);
    }
    const message = resetUrl
      ? "Email delivery is not configured. Use the local reset link shown below."
      : "If that email exists, a reset link has been sent.";
    return sendJson(res, 200, { message, resetUrl });
  }

  if (req.method === "POST" && url.pathname === "/api/auth/reset-password") {
    if (!rateLimit(req, res, "reset", 8, 60 * 60 * 1000)) return;
    const body = await readBody(req);
    const rawToken = String(body.token || "");
    const password = String(body.password || "");
    const token = statements.tokenByHash.get(tokenHash(rawToken), "reset_password");
    if (!token || password.length < 8 || password.length > 128) return sendError(res, 400, "The reset link is invalid or expired.");
    statements.updatePassword.run(await hashPassword(password), token.user_id);
    statements.useToken.run(tokenHash(rawToken));
    statements.deleteUserSessions.run(token.user_id);
    audit(req, token.user_id, "user.password_reset", "user", token.user_id);
    return sendJson(res, 200, { message: "Password updated. You can now log in." }, { "Set-Cookie": clearSessionCookie() });
  }

  if (req.method === "POST" && url.pathname === "/api/payments/checkout") {
    if (!rateLimit(req, res, "checkout", 12, 10 * 60 * 1000)) return;
    const user = requireUser(req, res);
    if (!user) return;
    if (REQUIRE_EMAIL_VERIFICATION && !user.email_verified_at) return sendError(res, 403, "Verify your email before starting a paid membership.");
    const body = await readBody(req);
    const plan = plans[String(body.planId || "")];
    const billing = body.billing === "yearly" ? "yearly" : "monthly";
    if (!plan) return sendError(res, 400, "Invalid membership plan.");
    const amount = plan[billing];

    if (!process.env.RAZORPAY_KEY_ID || !process.env.RAZORPAY_KEY_SECRET) {
      const result = statements.insertPayment.run(user.id, plan.id, billing, amount, "demo", null, "succeeded");
      const sessionId = `demo_${result.lastInsertRowid}_${crypto.randomBytes(8).toString("hex")}`;
      statements.updatePaymentSession.run(sessionId, Number(result.lastInsertRowid));
      activateMembership({ userId: user.id, planId: plan.id, billing, sessionId });
      audit(req, user.id, "payment.demo_succeeded", "payment", result.lastInsertRowid, { planId: plan.id, billing, amount });
      return sendJson(res, 200, { mode: "demo", message: "Demo payment successful. Add Razorpay keys for real payments." });
    }

    const payment = statements.insertPayment.run(user.id, plan.id, billing, amount, "razorpay", null, "pending");
    const order = await razorpayRequest("/orders", {
      body: {
        amount,
        currency: "INR",
        receipt: `fitnova_${payment.lastInsertRowid}_${Date.now()}`.slice(0, 40),
        notes: {
          user_id: String(user.id),
          plan_id: plan.id,
          billing,
          payment_id: String(payment.lastInsertRowid),
        },
      },
    });
    statements.updatePaymentSession.run(order.id, Number(payment.lastInsertRowid));
    audit(req, user.id, "payment.checkout_created", "payment", payment.lastInsertRowid, { planId: plan.id, billing, amount });
    return sendJson(res, 200, {
      mode: "razorpay",
      keyId: process.env.RAZORPAY_KEY_ID,
      orderId: order.id,
      amount: order.amount,
      currency: order.currency,
      name: "FitNova",
      description: `${plan.name} ${billing} membership`,
      prefill: { name: user.name, email: user.email },
      theme: { color: "#c7ff3e", backdrop_color: "#11130f" },
    });
  }

  if (req.method === "POST" && url.pathname === "/api/payments/verify") {
    if (!rateLimit(req, res, "payment-verify", 30, 10 * 60 * 1000)) return;
    const user = requireUser(req, res);
    if (!user) return;
    const body = await readBody(req);
    const orderId = String(body.razorpay_order_id || "");
    const paymentId = String(body.razorpay_payment_id || "");
    const signature = String(body.razorpay_signature || "");
    const payment = statements.paymentBySession.get(orderId);
    if (!payment || payment.user_id !== user.id || payment.provider !== "razorpay") return sendError(res, 400, "Invalid payment order.");
    if (payment.status === "succeeded") return sendJson(res, 200, { membership: membershipView(statements.membershipByUser.get(user.id)), message: "Payment already verified." });
    if (!verifyRazorpaySignature(`${payment.provider_session_id}|${paymentId}`, signature, process.env.RAZORPAY_KEY_SECRET)) {
      audit(req, user.id, "payment.razorpay_verification_failed", "payment", payment.id, { orderId, paymentId });
      return sendError(res, 400, "Razorpay payment verification failed.");
    }
    activateMembership({ userId: user.id, planId: payment.plan_id, billing: payment.billing, sessionId: payment.provider_session_id, paymentId });
    audit(req, user.id, "payment.razorpay_succeeded", "payment", payment.id, { orderId, paymentId });
    return sendJson(res, 200, { membership: membershipView(statements.membershipByUser.get(user.id)), message: "Payment verified. Your membership is active." });
  }

  if (req.method === "POST" && url.pathname === "/api/membership/cancel") {
    const user = requireUser(req, res);
    if (!user) return;
    const membership = statements.membershipByUser.get(user.id);
    if (!membership || membership.status !== "active") return sendError(res, 404, "No active membership found.");
    statements.cancelMembership.run(user.id);
    audit(req, user.id, "membership.cancel_at_period_end", "membership", membership.id);
    return sendJson(res, 200, { membership: membershipView(statements.membershipByUser.get(user.id)) });
  }

  if (req.method === "GET" && url.pathname === "/api/admin/overview") {
    const admin = requireAdmin(req, res);
    if (!admin) return;
    return sendJson(res, 200, {
      admin: userView(admin),
      metrics: statements.adminMetrics.get(),
      users: statements.adminUsers.all(),
      leads: statements.adminLeads.all(),
      payments: statements.adminPayments.all(),
      audit: statements.adminAudit.all(),
    });
  }

  if (req.method === "PATCH" && url.pathname.match(/^\/api\/admin\/leads\/\d+$/)) {
    const admin = requireAdmin(req, res);
    if (!admin) return;
    const id = Number(url.pathname.split("/").pop());
    const body = await readBody(req);
    const status = String(body.status || "");
    if (!["new", "contacted", "qualified", "closed"].includes(status)) return sendError(res, 400, "Invalid lead status.");
    statements.updateLeadStatus.run(status, id);
    audit(req, admin.id, "lead.status_updated", "lead", id, { status });
    return sendJson(res, 200, { ok: true });
  }

  if (req.method === "POST" && url.pathname === "/api/razorpay/webhook") {
    const rawBody = await readBody(req, true);
    if (!verifyRazorpaySignature(rawBody, req.headers["x-razorpay-signature"], process.env.RAZORPAY_WEBHOOK_SECRET)) return sendError(res, 400, "Invalid Razorpay signature.");
    const event = JSON.parse(rawBody.toString("utf8"));
    const eventId = String(event.id || req.headers["x-razorpay-event-id"] || tokenHash(rawBody));
    if (statements.webhookExists.get(eventId)) return sendJson(res, 200, { received: true });
    statements.insertWebhook.run(eventId);

    if (["payment.captured", "order.paid"].includes(event.event)) {
      const entity = event.payload?.payment?.entity;
      const orderId = entity?.order_id || event.payload?.order?.entity?.id;
      const payment = statements.paymentBySession.get(orderId);
      if (payment && payment.status !== "succeeded") {
        activateMembership({ userId: payment.user_id, planId: payment.plan_id, billing: payment.billing, sessionId: payment.provider_session_id, paymentId: entity?.id || null });
        audit(req, payment.user_id, "payment.razorpay_webhook_succeeded", "payment", payment.id, { orderId, paymentId: entity?.id });
      }
    }
    if (event.event === "payment.failed") {
      const entity = event.payload?.payment?.entity;
      const payment = statements.paymentBySession.get(entity?.order_id);
      if (payment) {
        statements.failPayment.run(entity?.id || null, payment.provider_session_id);
        audit(req, payment.user_id, "payment.razorpay_failed", "payment", payment.id, { orderId: entity?.order_id, paymentId: entity?.id });
      }
    }
    return sendJson(res, 200, { received: true });
  }

  return sendError(res, 404, "API endpoint not found.");
}

const mimeTypes = {
  ".html": "text/html; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".svg": "image/svg+xml",
  ".png": "image/png",
  ".ico": "image/x-icon",
};

function serveStatic(req, res, url) {
  const requested = url.pathname === "/" ? "index.html" : decodeURIComponent(url.pathname.slice(1));
  const publicFiles = new Set([
    "index.html", "styles.css", "script.js", "favicon.ico",
    "admin.html", "admin.css", "admin.js", "legal.css", "privacy.html", "terms.html", "accessibility.html",
  ]);
  if (!publicFiles.has(requested)) return sendError(res, 404, "Not found.");
  const filePath = path.resolve(ROOT, requested);
  if (!filePath.startsWith(`${ROOT}${path.sep}`) || requested.startsWith("data/") || requested.startsWith(".")) return sendError(res, 404, "Not found.");
  if (!fs.existsSync(filePath) || !fs.statSync(filePath).isFile()) return sendError(res, 404, "Not found.");
  res.writeHead(200, {
    "Content-Type": mimeTypes[path.extname(filePath).toLowerCase()] || "application/octet-stream",
    "Cache-Control": filePath.endsWith(".html") ? "no-cache" : "public, max-age=3600",
    "X-Content-Type-Options": "nosniff",
    "X-Frame-Options": "DENY",
    "Referrer-Policy": "strict-origin-when-cross-origin",
    "Permissions-Policy": "camera=(), microphone=(), geolocation=()",
    ...(IS_PRODUCTION ? { "Strict-Transport-Security": "max-age=31536000; includeSubDomains" } : {}),
    "Content-Security-Policy": "default-src 'self'; script-src 'self' 'unsafe-inline' https://unpkg.com https://checkout.razorpay.com https://*.razorpay.com; style-src 'self' 'unsafe-inline' https://fonts.googleapis.com; font-src https://fonts.gstatic.com; img-src 'self' data: https://images.unsplash.com https://*.razorpay.com; connect-src 'self' https://*.razorpay.com; frame-src https://*.razorpay.com; frame-ancestors 'none'; base-uri 'self'; form-action 'self'",
  });
  if (req.method === "HEAD") return res.end();
  return fs.createReadStream(filePath).pipe(res);
}

const server = http.createServer(async (req, res) => {
  const url = new URL(req.url, BASE_URL);
  try {
    if (!validOrigin(req)) return sendError(res, 403, "Invalid request origin.");
    const limitBucket = url.pathname === "/api/razorpay/webhook" ? "webhook" : "global";
    const limit = url.pathname === "/api/razorpay/webhook" ? 1000 : 300;
    if (!rateLimit(req, res, limitBucket, limit, 60 * 1000)) return;
    if (url.pathname.startsWith("/api/")) return await handleApi(req, res, url);
    if (!["GET", "HEAD"].includes(req.method)) return sendError(res, 405, "Method not allowed.");
    return serveStatic(req, res, url);
  } catch (error) {
    console.error(error);
    return sendError(res, 500, process.env.NODE_ENV === "production" ? "Something went wrong." : error.message);
  }
});

if (require.main === module) {
  Promise.resolve()
    .then(validateProductionConfig)
    .then(bootstrapAdmin)
    .then(() => server.listen(PORT, () => {
      console.log(`FitNova running at ${BASE_URL}`);
      console.log(`Database: ${DATABASE_PATH}`);
      console.log(`Payments: ${process.env.RAZORPAY_KEY_ID && process.env.RAZORPAY_KEY_SECRET ? "Razorpay" : "demo mode"}`);
      console.log(`Email: ${process.env.RESEND_API_KEY ? "Resend" : "local outbox"}`);
    }))
    .catch((error) => {
      console.error("Startup failed:", error);
      process.exitCode = 1;
    });

  const shutdown = (signal) => {
    console.log(`${signal} received. Shutting down.`);
    const forceExit = setTimeout(() => process.exit(1), 10000);
    forceExit.unref();
    server.close(() => {
      db.close();
      process.exit(0);
    });
  };
  process.once("SIGTERM", () => shutdown("SIGTERM"));
  process.once("SIGINT", () => shutdown("SIGINT"));
}

setInterval(() => {
  const now = Date.now();
  for (const [key, entry] of rateLimits) if (entry.resetAt <= now) rateLimits.delete(key);
}, 10 * 60 * 1000).unref();

module.exports = { server, db, plans, bootstrapAdmin };
