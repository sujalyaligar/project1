const $ = (selector) => document.querySelector(selector);
const escapeHtml = (value) => String(value ?? "").replace(/[&<>"']/g, (char) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#039;" })[char]);
const date = (value) => value ? new Date(`${value.replace(" ", "T")}Z`).toLocaleString() : "—";
const money = (paise) => new Intl.NumberFormat("en-IN", { style: "currency", currency: "INR" }).format(Number(paise || 0) / 100);

async function api(url, options = {}) {
  const response = await fetch(url, { credentials: "same-origin", ...options, headers: { "Content-Type": "application/json", ...(options.headers || {}) } });
  const data = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(data.error || "Request failed.");
  return data;
}

function pill(value, good = false) { return `<span class="pill ${good ? "good" : "warn"}">${escapeHtml(value || "—")}</span>`; }

async function load() {
  try {
    const data = await api("/api/admin/overview");
    $("#admin-email").textContent = data.admin.email;
    const m = data.metrics;
    $("#metrics").innerHTML = [
      ["Users", m.users], ["Verified", m.verified_users], ["Leads", m.leads],
      ["Active memberships", m.active_memberships], ["Revenue", money(m.revenue)],
    ].map(([label, value]) => `<article class="metric"><span>${label}</span><strong>${value}</strong></article>`).join("");
    $("#leads-body").innerHTML = data.leads.map((lead) => `<tr><td>${escapeHtml(lead.name)}</td><td>${escapeHtml(lead.email)}</td><td>${escapeHtml(lead.goal)}</td><td><select data-lead="${lead.id}">${["new","contacted","qualified","closed"].map((status) => `<option ${lead.status === status ? "selected" : ""}>${status}</option>`).join("")}</select></td><td>${date(lead.created_at)}</td></tr>`).join("");
    $("#users-body").innerHTML = data.users.map((user) => `<tr><td>${escapeHtml(user.name)}</td><td>${escapeHtml(user.email)}</td><td>${pill(user.role,user.role==="admin")}</td><td>${pill(user.email_verified_at ? "verified" : "pending",Boolean(user.email_verified_at))}</td><td>${escapeHtml(user.plan_id || "—")} ${user.membership_status ? pill(user.membership_status,user.membership_status==="active") : ""}</td><td>${date(user.created_at)}</td></tr>`).join("");
    $("#payments-body").innerHTML = data.payments.map((payment) => `<tr><td>${escapeHtml(payment.name)}<br><small>${escapeHtml(payment.email)}</small></td><td>${escapeHtml(payment.plan_id)}</td><td>${escapeHtml(payment.billing)}</td><td>${money(payment.amount)}</td><td>${escapeHtml(payment.provider)}</td><td>${pill(payment.status,payment.status==="succeeded")}</td><td>${date(payment.created_at)}</td></tr>`).join("");
    $("#audit-body").innerHTML = data.audit.map((item) => `<tr><td>${escapeHtml(item.action)}</td><td>${escapeHtml(item.user_email || "system")}</td><td>${escapeHtml(item.entity_type || "—")} ${escapeHtml(item.entity_id || "")}</td><td>${escapeHtml(item.ip_address || "—")}</td><td>${date(item.created_at)}</td></tr>`).join("");
    document.querySelectorAll("[data-lead]").forEach((select) => select.addEventListener("change", () => api(`/api/admin/leads/${select.dataset.lead}`, { method: "PATCH", body: JSON.stringify({ status: select.value }) })));
  } catch (error) {
    $("#admin-error").textContent = `${error.message} Log in with an administrator account on the main site first.`;
    $("#admin-error").classList.remove("hidden");
  }
}

document.querySelectorAll("[data-tab]").forEach((button) => button.addEventListener("click", () => {
  document.querySelectorAll("[data-tab]").forEach((item) => item.classList.toggle("active", item === button));
  document.querySelectorAll("[data-panel]").forEach((item) => item.classList.toggle("active", item.dataset.panel === button.dataset.tab));
}));
$("#refresh").addEventListener("click", load);
load();
