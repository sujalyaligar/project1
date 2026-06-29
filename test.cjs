process.env.PORT = "4198";
process.env.BASE_URL = "http://localhost:4198";
process.env.DATABASE_PATH = "./data/test-release.db";
process.env.ADMIN_EMAIL = "admin@test.local";
process.env.ADMIN_PASSWORD = "Strong-Admin-Password-123";
process.env.REQUIRE_EMAIL_VERIFICATION = "true";
process.env.RAZORPAY_KEY_ID = "rzp_test_fake";
process.env.RAZORPAY_KEY_SECRET = "fake-key-secret";
process.env.RAZORPAY_WEBHOOK_SECRET = "fake-webhook-secret";
delete process.env.RESEND_API_KEY;

const fs = require("node:fs");
const crypto = require("node:crypto");
for (const suffix of ["", "-shm", "-wal"]) {
  try { fs.unlinkSync(`./data/test-release.db${suffix}`); } catch {}
}

const { server, db, bootstrapAdmin } = require("./server");
const checks = [];
const check = (name, condition) => {
  checks.push({ name, passed: Boolean(condition) });
  if (!condition) throw new Error(`Failed: ${name}`);
};
const sign = (message, secret) => crypto.createHmac("sha256", secret).update(message).digest("hex");
const jar = () => {
  let cookie = "";
  return async (route, options = {}) => {
    const response = await fetch(`http://localhost:4198${route}`, {
      redirect: options.redirect || "follow",
      ...options,
      headers: { "Content-Type": "application/json", Cookie: cookie, ...(options.headers || {}) },
    });
    const setCookie = response.headers.get("set-cookie");
    if (setCookie) cookie = setCookie.split(";")[0];
    const type = response.headers.get("content-type") || "";
    return { status: response.status, headers: response.headers, body: type.includes("json") ? await response.json() : await response.text() };
  };
};

(async () => {
  await bootstrapAdmin();
  await new Promise((resolve) => server.listen(4198, resolve));
  const member = jar();
  const admin = jar();

  const health = await member("/api/health");
  check("health endpoint", health.status === 200 && health.body.database === "sqlite");
  const register = await member("/api/auth/register", { method: "POST", body: JSON.stringify({ name: "Release Member", email: "member@test.local", password: "StrongPass123" }) });
  check("registration", register.status === 201 && register.body.verificationUrl);
  const blockedCheckout = await member("/api/payments/checkout", { method: "POST", body: JSON.stringify({ planId: "momentum", billing: "monthly" }) });
  check("unverified checkout blocked", blockedCheckout.status === 403);
  const verificationToken = new URL(register.body.verificationUrl).searchParams.get("token");
  const verify = await member(`/api/auth/verify?token=${verificationToken}`, { redirect: "manual" });
  check("email verification", verify.status === 302);
  const lead = await member("/api/leads", { method: "POST", body: JSON.stringify({ name: "Release Lead", email: "lead@test.local", goal: "Build strength" }) });
  check("lead capture", lead.status === 201);
  const forgot = await member("/api/auth/forgot-password", { method: "POST", body: JSON.stringify({ email: "member@test.local" }) });
  check("local reset fallback", Boolean(forgot.body.resetUrl));
  const resetToken = new URL(forgot.body.resetUrl).searchParams.get("reset_token");
  const reset = await member("/api/auth/reset-password", { method: "POST", body: JSON.stringify({ token: resetToken, password: "NewStrongPass123" }) });
  check("password reset", reset.status === 200);
  const login = await member("/api/auth/login", { method: "POST", body: JSON.stringify({ email: "member@test.local", password: "NewStrongPass123" }) });
  check("login after reset", login.status === 200);

  const userId = login.body.user.id;
  db.prepare("INSERT INTO payments (user_id, plan_id, billing, amount, provider, provider_session_id, status) VALUES (?, ?, ?, ?, ?, ?, ?)").run(userId, "momentum", "monthly", 199900, "razorpay", "order_release", "pending");
  const paymentId = "pay_release";
  const payment = await member("/api/payments/verify", { method: "POST", body: JSON.stringify({ razorpay_order_id: "order_release", razorpay_payment_id: paymentId, razorpay_signature: sign(`order_release|${paymentId}`, process.env.RAZORPAY_KEY_SECRET) }) });
  check("Razorpay signature verification", payment.status === 200 && payment.body.membership.status === "active");
  const forged = await member("/api/payments/verify", { method: "POST", body: JSON.stringify({ razorpay_order_id: "missing", razorpay_payment_id: "bad", razorpay_signature: "bad" }) });
  check("forged payment blocked", forged.status === 400);
  db.prepare("INSERT INTO payments (user_id, plan_id, billing, amount, provider, provider_session_id, status) VALUES (?, ?, ?, ?, ?, ?, ?)").run(userId, "essential", "monthly", 99900, "razorpay", "order_failed", "pending");
  const failedWebhookBody = JSON.stringify({ event: "payment.failed", payload: { payment: { entity: { id: "pay_failed", order_id: "order_failed" } } } });
  const failedWebhook = await member("/api/razorpay/webhook", { method: "POST", body: failedWebhookBody, headers: { "x-razorpay-signature": sign(failedWebhookBody, process.env.RAZORPAY_WEBHOOK_SECRET), "x-razorpay-event-id": "event_failed" } });
  check("failed Razorpay payment recorded", failedWebhook.status === 200 && db.prepare("SELECT status FROM payments WHERE provider_session_id = ?").get("order_failed").status === "failed");
  const cancel = await member("/api/membership/cancel", { method: "POST", body: "{}" });
  check("paid period preserved on cancel", cancel.body.membership.status === "active" && cancel.body.membership.cancelAtPeriodEnd);
  const memberAdmin = await member("/api/admin/overview");
  check("admin authorization", memberAdmin.status === 403);
  const adminLogin = await admin("/api/auth/login", { method: "POST", body: JSON.stringify({ email: "admin@test.local", password: "Strong-Admin-Password-123" }) });
  check("admin login", adminLogin.body.user.role === "admin");
  const overview = await admin("/api/admin/overview");
  check("admin overview", overview.status === 200 && overview.body.metrics.users === 2);
  const status = await admin(`/api/admin/leads/${lead.body.id}`, { method: "PATCH", body: JSON.stringify({ status: "qualified" }) });
  check("lead status update", status.status === 200);
  const privateFile = await admin("/server.js");
  check("private file blocked", privateFile.status === 404);
  const badOrigin = await member("/api/leads", { method: "POST", headers: { Origin: "https://evil.example" }, body: JSON.stringify({ name: "Bad", email: "bad@test.local", goal: "Bad" }) });
  check("cross-origin request blocked", badOrigin.status === 403);
  const policy = await admin("/privacy.html");
  check("security headers", policy.headers.get("x-frame-options") === "DENY" && policy.headers.get("content-security-policy"));

  console.log(JSON.stringify({ passed: checks.length, checks }));
  await new Promise((resolve) => server.close(resolve));
  db.close();
  for (const suffix of ["", "-shm", "-wal"]) {
    try { fs.unlinkSync(`./data/test-release.db${suffix}`); } catch {}
  }
})().catch((error) => {
  console.error(error);
  server.close();
  process.exitCode = 1;
});
