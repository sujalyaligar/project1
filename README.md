# FitNova Full-Stack Website

FitNova is a self-contained Node.js and SQLite membership website with:

- Account registration, login, secure password hashing, and cookie sessions
- Email verification and password reset
- Lead capture stored in SQLite
- Membership payments with Razorpay Standard Checkout
- Razorpay order creation, signature verification, webhooks, and membership cancellation
- Protected administrator dashboard with users, leads, payments, and audit logs
- Rate limiting, origin checks, security headers, and production config validation
- Automated SQLite backups and Docker deployment support
- A built-in demo payment mode for local development

## Run locally

Requires Node.js 22.5 or newer because the app uses Node's built-in SQLite module.

```powershell
Copy-Item .env.example .env
.\start.cmd
```

Open `http://localhost:4173`.

The database is created automatically at `data/fitnova.db`.

Local administrator credentials are configured in the ignored `.env` file. Do
not share or deploy that file. Log in on the main website and open
`http://localhost:4173/admin.html`.

`start.cmd` finds Node.js automatically, including the Node runtime bundled with
Codex on this computer. After installing Node.js system-wide, you can also run
`node server.js`.

## Enable real Razorpay payments

Create a Razorpay account, generate API keys in the Razorpay Dashboard, and add
your test credentials to `.env`:

```env
RAZORPAY_KEY_ID=rzp_test_...
RAZORPAY_KEY_SECRET=...
RAZORPAY_WEBHOOK_SECRET=choose-a-random-webhook-secret
```

In the Razorpay Dashboard, configure the webhook URL as
`https://your-domain.example/api/razorpay/webhook`, enter the same webhook secret,
and enable `payment.captured`, `order.paid`, and `payment.failed`. Razorpay
requires a public HTTPS URL for live webhooks.

Without Razorpay keys, checkout runs in demo mode and activates the selected
membership locally. No real money is charged. Razorpay payments use INR and
monthly/yearly purchases activate access for the selected paid period.

Official references:

- https://razorpay.com/docs/payments/payment-gateway/web-integration/standard/integration-steps/
- https://razorpay.com/docs/api/orders/create/
- https://razorpay.com/docs/webhooks/validate-test/

## Email verification and password reset

Set `RESEND_API_KEY` and `EMAIL_FROM` in `.env` for real email delivery. Without
them, messages and local verification/reset links are saved to the
`email_outbox` database table. Password-reset requests display a clickable local
reset link directly in the website for testing.

To send real reset emails:

1. Create a Resend account and verify your sending domain.
2. Add the API key and verified sender to `.env`.
3. Restart the server with `.\start.cmd`.

```env
RESEND_API_KEY=re_...
EMAIL_FROM=FitNova <noreply@your-verified-domain.com>
```

Set `REQUIRE_EMAIL_VERIFICATION=true` to require verification before checkout.
Production mode enables this automatically.

## Backups

Run:

```powershell
.\backup.cmd
```

Backups are written to `backups/` and old backups are removed according to
`BACKUP_RETENTION_DAYS`. Schedule `backup.cmd` daily with Windows Task Scheduler
or your hosting provider's cron system. Copy backups to a separate storage
service for disaster recovery.

## Production deployment

The included `Dockerfile` can be deployed to a container host with a persistent
volume mounted at `/app/data`. Configure every value below in the host's secret
manager:

```env
NODE_ENV=production
BASE_URL=https://your-domain.example
DATABASE_PATH=/app/data/fitnova.db
RAZORPAY_KEY_ID=rzp_live_...
RAZORPAY_KEY_SECRET=...
RAZORPAY_WEBHOOK_SECRET=a-unique-random-webhook-secret
RESEND_API_KEY=re_...
EMAIL_FROM=FitNova <noreply@your-domain.example>
ADMIN_EMAIL=your-secure-admin@example.com
ADMIN_PASSWORD=a-unique-random-password-of-at-least-12-characters
```

Production startup fails when required secrets or HTTPS are missing. Configure
Razorpay's webhook URL as `https://your-domain.example/api/razorpay/webhook`.
Use a host with HTTPS, health checks against `/api/health`, persistent disk,
off-site backups, and log/uptime monitoring.

See [HOSTING.md](HOSTING.md) for the complete release and operations checklist.

## Verification

Run the repeatable backend/security release suite:

```powershell
.\release-check.cmd
```

It verifies authentication, email verification, password reset, Razorpay
signature checks, paid membership periods, admin authorization, lead storage,
private-file protection, origin checks, and security headers, then creates a
fresh database backup.

## API routes

- `GET /api/health`
- `GET /api/plans`
- `GET /api/auth/me`
- `POST /api/auth/register`
- `POST /api/auth/login`
- `POST /api/auth/logout`
- `GET /api/auth/verify`
- `POST /api/auth/resend-verification`
- `POST /api/auth/forgot-password`
- `POST /api/auth/reset-password`
- `POST /api/leads`
- `POST /api/payments/checkout`
- `POST /api/payments/verify`
- `POST /api/membership/cancel`
- `POST /api/razorpay/webhook`
- `GET /api/admin/overview`
- `PATCH /api/admin/leads/:id`
