# Deployment Status

## Ready

- Backend APIs, SQLite migrations, authentication, admin dashboard, leads,
  Razorpay order verification/webhooks, email verification/reset flows
- Production secret validation, HTTPS/HSTS behavior, origin protection, rate
  limits, protected files, paid-period membership handling
- Responsive desktop/mobile UI and policy pages
- Dockerfile, Docker Compose, persistent volumes, health check, backup tooling
- Release checks: `release-check.cmd`
- Secret-free archive: `fitnova-hosting-ready.zip`

## Required before going live

- Choose a Node.js/Docker host with a persistent disk. Standard WAMP/PHP-only
  hosting cannot run this Node.js application.
- Configure a real HTTPS domain in `BASE_URL`.
- Add Razorpay live key ID, key secret, and webhook secret.
- Add the Razorpay webhook URL and events listed in `HOSTING.md`.
- Verify a sending domain in Resend and add its API key/from address.
- Generate a new administrator email/password in the host's secret manager.
- Replace the sample address, phone, emails, and images with approved business
  details/assets.
- Have the legal pages reviewed for the operating business and jurisdiction.
- Configure daily off-site encrypted backups and uptime/log monitoring.

Production startup intentionally fails until required external credentials and a
real HTTPS domain are configured.
