# PlayCircuit 2.0 — Vercel + Supabase

The same HTML/CSS/JavaScript sports booking site, with a serverless Node.js API
and persistent Postgres data. There are 150 venue directory entries across
Ahmedabad, Mumbai, Delhi, Bengaluru and Pune, multiple-slot booking requests,
email OTP, customer accounts, admin approval, cancellation, and an optional
future online Razorpay checkout. Prices and generic sports images are illustrative.
Real third-party venue availability is not verified and no affiliation is implied.

## Quick setup

Read **START_HERE.txt** first. Create a private Supabase project, run the full
`supabase/schema.sql` in its SQL Editor, and obtain the Transaction pooler
connection URI (port 6543) from Connect. Configure the project in Vercel with
`DATABASE_URL`, a valid Brevo credential and verified sender, an OTP secret and
the verified admin account email. Never publish the database URI or API secrets.
The API uses a small TLS connection pool and does not use prepared statements
with the shared transaction pooler. The private schema is not browser-accessible.

### Vercel settings

- Root Directory: repository root, where package.json and vercel.json are located
- Framework: Other (no preset), since vercel.json supplies the routing/build settings
- Node.js: 24.x
- Install: npm ci
- Build: npm run build
- Output Directory: public
- One Node.js serverless function at /api/pc handles the website API
- /admin rewrites to the administrator page

The static site only calls its own server-side /api/pc endpoint. There is no
database credential in browser JavaScript. Configure PUBLIC_ORIGIN as the exact
HTTPS URL used by customers (e.g. https://your-project.vercel.app); no localhost
origin in production. Changes to environment variables require redeployment.
If omitted, the production Vercel system domain is used where available.
For Preview deployments, use a separate database and secrets if testing.

### Generate OTP secret if necessary

```cmd
node -e "console.log(require('crypto').randomBytes(32).toString('hex'))"
```

Keep the value private. OTP records in Postgres contain a keyed code hash, attempt
counts and expiry, not a plaintext OTP. Client login requires the existing
password plus a real Brevo email code. Server-side sessions, password hashes,
rate limits and booking records persist across serverless instances.

### Administrator

Set ADMIN_EMAILS to your exact, verified PlayCircuit email (comma-separated if
multiple staff accounts). Register a user with that email and verify via Brevo;
then sign in at /admin. All admin data APIs check the verified authenticated
account email against the configured allowlist on every request. Approve
directory requests only after the venue operator accepts the slots and the
customer agrees to the final rate. Admin actions are stored in the database.

### Optional: migrate your previous local account and booking database

By default the Supabase database is empty, so local accounts do NOT automatically
move to the cloud. If you need to retain existing usernames/passwords and bookings:

1. Stop the OLD local server. Back up the entire old data directory and .env,
   especially data/playcircuit.sqlite. Do not put any of these files on GitHub.
2. Create the Supabase schema first, before any user registers on the cloud site.
3. Extract this new ZIP in a separate folder. Use Node 24+ and run npm ci locally.
4. Create a local .env based on .env.example, with the private DATABASE_URL
   pointing to the new, EMPTY cloud database, and your Brevo/OTP settings.
5. Run from the new folder, using the actual full path of the previous SQLite
   file:
   ```cmd
   npm run migrate -- "C:\path\to\old\data\playcircuit.sqlite" --confirm
   ```
   This copies accounts (existing salted password hashes), bookings, reserved
   slots, listing requests, game joins and admin action history in a single
   transaction. It refuses to import if target application tables already
   contain records. It does not copy sessions, credentials or OTP challenges;
   users must sign in again with their original password and a fresh OTP.
   No source database data is modified.
6. Test the cloud website and secure/delete temporary backups only after verifying
   the migration, in accordance with your data retention policy.

## Local development with Supabase

Copy .env.example to .env (never commit it), fill in DATABASE_URL and the other
private values, set PUBLIC_ORIGIN=http://localhost:3000, and run:

```cmd
npm ci
npm start
```

Open http://localhost:3000 and http://localhost:3000/admin. This version uses
Supabase even locally; it does not silently fall back to SQLite. For local
development, use a separate database where possible.

## Public venue and payment behavior

- Unverified directory listings: preferred slots can be requested without
  payment, then admin confirms only after real venue/customer verification.
- The bundled data contains no verified bookable inventory. For a venue that
  you operate or have permission to book, set published, bookingEnabled and
  priceConfirmed true with genuine pricing and confirmed inventory; managed
  pay-at-venue booking can then confirm immediately.
- Unpaid or offline cancellations do not deduct money. Cancelled bookings are
  removed from user active lists and retained in admin history for audit.
- PAYMENTS_ENABLED=false until KYC is complete. Razorpay code remains available
  for future activation with secure HTTPS, a verified merchant account, provider
  testing, agreement with venue owners, and appropriate customer disclosures.
  Paid online booking cancellations use the existing 30% fee / 70% refund flow.
  No online payment occurs when the provider is disabled. Provider uncertainty
  preserves held slots rather than pretending to accept payment/refunds.
- Pending provider operations are reconciled on user bookings/slot refresh.
  Uncertain provider operations need merchant dashboard review. The dashboard
  does not let administrators mark online payments as paid manually.
- Before commercial public launch, verify legal business requirements, provider
  policy, privacy policy, actual venue access and price, database backups,
  full live acceptance tests, and incident monitoring.

## Health check and troubleshooting

Open /api/pc?route=/health after deploy. databaseReady verifies a table can be
queried; emailConfigured checks that expected Brevo/secret values are present,
not whether an email is deliverable. Attempt a real registration to check that.

- databaseReady false: check connection pooler URI, database password, schema.sql
  execution and Supabase network availability.
- Email verification unavailable: check DATABASE_URL, BREVO_API_KEY,
  BREVO_SENDER_EMAIL, OTP_SECRET. A disabled or revoked Brevo key must be replaced.
- Request origin not allowed: set PUBLIC_ORIGIN to your exact current custom
  or Vercel HTTPS origin, then redeploy.
- No admin access: ADMIN_EMAILS must match the verified login email.
- A venue request is not a confirmed reservation; staff must approve after
  obtaining consent. Do not travel until confirmed.
- If deployment cannot run, verify Node 24.x and repository root settings.

Official references:
- https://supabase.com/docs/guides/database/connecting-to-postgres
- https://vercel.com/docs/functions/runtimes/node-js/advanced-node-configuration
- https://vercel.com/docs/environment-variables
- https://vercel.com/docs/plans/hobby

## Testing

The package was tested against a local PostgreSQL-compatible engine with
mocked email/payment calls for schema, cross-instance OTP, session login,
multi-slot requests, duplicate protection, admin access, approval and
cancellation. Deployment and real credentials on your own Supabase and
Vercel accounts have not been exercised. Online payments are disabled by default.
