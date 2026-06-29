# FitNova Hosting Checklist

The application is ready to deploy as a Docker container. Production startup
intentionally fails until all required secrets and a real HTTPS domain are set.

## Before deployment

1. Copy `.env.production.example` to `.env.production`.
2. Replace every placeholder with production values.
3. Use a new random administrator password. Do not reuse the local password.
4. Create Razorpay live API keys and a random webhook secret.
5. Verify your sending domain in Resend and create an API key.
6. Point your domain DNS to the hosting provider and enable HTTPS.
7. Have the privacy policy and terms reviewed for your business/jurisdiction.

## Deploy with Docker Compose

```bash
docker compose up -d --build
docker compose ps
```

The compose file mounts persistent volumes for the SQLite database and backups.
Put an HTTPS reverse proxy or load balancer in front of port `4173`.

## Required integrations

Razorpay webhook:

```text
https://your-domain.com/api/razorpay/webhook
```

Enable:

- `payment.captured`
- `order.paid`
- `payment.failed`

Health check:

```text
GET https://your-domain.com/api/health
```

It must return `ok: true`, `payments: razorpay`, `email: resend`, and
`environment: production`.

## Release checks

Run before each deployment:

```powershell
.\release-check.cmd
```

Use `npm test` and `npm run check` on machines where Node is installed globally.

## Operations

- Schedule `backup.cmd` or `node backup.cjs` daily.
- Run `node db-check.cjs` during maintenance to verify integrity and checkpoint WAL.
- Copy backups to separate encrypted storage.
- Monitor `/api/health`, application logs, Razorpay webhook failures, and Resend
  delivery errors.
- Rotate administrator, Razorpay, Resend, and webhook secrets periodically.
- Never deploy the local `.env`, `data/`, or `backups/` folders.
- Use one application instance with SQLite. Move to PostgreSQL before horizontal
  scaling or high traffic.
- Replace the sample address, phone number, email addresses, and Unsplash images
  with your real business details and approved assets before launch.
