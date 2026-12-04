# Cut & Catch - Local Fish & Meat Delivery Platform

Cut & Catch is a full-stack storefront for ordering fresh fish, seafood, poultry, and mutton from a local counter. Customers can browse the catalog, choose product options, enter a delivery address, select a delivery window, and track orders. Staff use role-based pages to process orders and coordinate delivery.

## Project overview

Local food counters often take orders through disconnected channels and manage delivery availability manually. This project brings product browsing, checkout, delivery-slot reservations, and order operations into one web application.

The current catalog and delivery windows are sample data. Replace them with verified supplier, stock, service-area, and pricing information before any real customer launch.

## Features

### Customer

- Create an account and sign in or out.
- Save a phone number and default delivery address in the account page; choosing a map location in checkout also syncs it to the signed-in account for future orders.
- Browse product categories and search by name.
- View product details and choose available weights, packs, and preparation options.
- Add products to a browser-persisted cart.
- Submit a live order with an address, PIN code, delivery window, and cash-on-delivery payment.
- View order history and a status timeline.
- Request a return review for an eligible delivered online order.

### Staff operations

- Admins and managers can review orders, update allowed statuses, and assign riders after packing.
- Pickers can accept, pick, and pack assigned orders.
- Riders can see assigned deliveries, update delivery status, and confirm cash collection for COD orders.
- Dashboard metrics provide basic order counts.

### Catalog and product management

- The catalog includes sample fish, seafood, poultry, and mutton products, including farm-fresh eggs.
- Product weights or pack options, prices, images, origins, and preparation options are defined in the demo catalog and database seed.
- Product and category records cannot currently be managed through an admin CRUD screen. Update the seed/catalog and reseed during development, or implement the missing management workflow.

### Order and delivery

- Checkout validates order fields and checks item availability.
- Database-backed checkout reserves product stock and a delivery slot transactionally.
- Delivery-window lookup is PIN-code based. The sample seed creates windows for PIN 110001.
- Order status history is visible to customers and staff.

### Payments

- Cash on delivery is available for live database-backed checkout.
- A separate demo-only UPI/QR simulator is available for local development. It records test payment intents and audit events in PostgreSQL but never opens a UPI app, sends a payment request, or moves money.
- Razorpay order creation, verification, webhook, expiry, and refund routes are implemented behind server configuration.
- Provider checkout and webhook processing require test credentials and a public HTTPS webhook endpoint; they have not been verified end to end.
- Late Razorpay captures on cancelled orders need a manual refund path. Do not treat payment integration as production-ready until this case is resolved and tested.

## Technology stack

- Next.js 16 App Router and React 19
- JavaScript ES modules
- Prisma ORM 7 with PostgreSQL
- NextAuth credentials authentication and JWT sessions
- Zod request validation and bcryptjs password hashing
- `qrcode` for demo QR generation; the QR points to this app and never to a UPI payment URI
- Razorpay Standard Checkout integration
- React Three Fiber and Three.js for the homepage scene
- Motion for interface animation and Lucide React icons
- ESLint and Node.js built-in test runner
- Docker Compose with PostgreSQL 17 for local development

## Architecture

The Next.js application serves both the web UI and HTTP API. Server components and client components share the same application; route handlers call server-side auth, catalog, order, payment, and database helpers. Prisma connects the application to PostgreSQL. Razorpay is an optional external payment provider. The local demo simulator is separate and does not contact Razorpay or any UPI provider.

```mermaid
flowchart LR
  C[Customer browser] -->|Pages and API requests| N[Next.js App Router]
  S[Admin, picker, and rider browser] -->|Pages and API requests| N
  N --> U[UI components and pages]
  N --> A[Route handlers and server helpers]
  A -->|Prisma queries and transactions| P[(PostgreSQL)]
  A <-->|Checkout, verification, refunds, webhooks| R[Razorpay]
  J[Scheduled payment-expiry request] --> A
```

## Project structure

    src/app/                 App Router pages, layouts, and API routes
    src/app/api/v1/           Versioned REST endpoints
    src/components/           Storefront, cart, checkout, and operations UI
    src/lib/                  Shared catalog and pricing helpers
    src/server/               Authentication, database, orders, and payments
    prisma/schema.prisma      PostgreSQL data model
    prisma/migrations/        Database migration history
    prisma/seed.js            Sample catalog, delivery slots, and optional staff
    public/images/            Product and homepage imagery
    tests/unit/               Unit tests
    tests/integration/        PostgreSQL-backed capacity test

Generated Prisma client files are created under src/generated/prisma and are intentionally excluded from version control.

## Installation and local setup

Requirements: Node.js 20.9 or newer, npm, and Docker Desktop or another PostgreSQL 17 server.

1. Clone the repository.

       git clone <your-repository-url>
       cd local-fish-meat-delivery-platform

2. Install the locked dependencies.

       npm ci

3. Create the local environment file.

       cp .env.example .env

   Set a unique AUTH_SECRET, for example with:

       openssl rand -base64 32

   The example database URL and Docker Compose credentials are for local development only. Do not reuse them in a hosted environment.

4. Start the local database.

       docker compose up -d

5. Generate the Prisma client, apply migrations, and load sample data.

       npm run db:generate
       npm run db:migrate
       npm run db:seed

   Sample live delivery windows are seeded for PIN 110001. Local development uses clearly marked demo windows for any PIN matching the six-digit Indian format, so checkout can be previewed without seeding a matching area. The seed also creates staff accounts only when their corresponding email and non-placeholder password variables are set.

6. Start the application.

       npm run dev

7. Open http://localhost:3000.

To stop the local database, run docker compose down. The named database volume is retained. Do not delete it if you need to keep local orders.

## Environment variables

Copy .env.example to .env and keep .env out of Git. Never put production secrets in a browser-visible NEXT_PUBLIC variable.

| Variable | Purpose |
|---|---|
| DATABASE_URL | PostgreSQL connection URL for the app and Prisma |
| POSTGRES_PASSWORD | Local Docker Compose database password; keep it consistent with DATABASE_URL |
| TEST_DATABASE_URL | Separate disposable PostgreSQL URL for the slot-capacity integration test |
| AUTH_SECRET | Secret used to sign authentication tokens |
| AUTH_TRUST_HOST | Enables host trust for local NextAuth setup; deploy only behind a correctly configured host/proxy |
| NEXTAUTH_URL | Base URL used by authentication callbacks |
| NEXT_PUBLIC_SITE_URL | Public site base URL |
| RESEND_API_KEY | Server-only Resend API key used to deliver password reset emails in production |
| EMAIL_FROM | Sender address configured and verified with Resend |
| NOMINATIM_BASE_URL | Optional server-side OpenStreetMap Nominatim search/reverse-geocoding endpoint; defaults to the public service |
| DEMO_ADMIN_EMAIL / DEMO_ADMIN_PASSWORD | Optional local seed credentials for an admin |
| DEMO_PICKER_EMAIL / DEMO_PICKER_PASSWORD | Optional local seed credentials for a picker |
| DEMO_RIDER_EMAIL / DEMO_RIDER_PASSWORD | Optional local seed credentials for a rider |
| DEMO_PAYMENT_MODE | Enables simulated UPI/QR payments; defaults to disabled |
| DEMO_PAYMENT_ALLOW_PRODUCTION | Explicit production opt-in for the college demo; requests are limited to the HTTPS host configured by `NEXTAUTH_URL`, `NEXT_PUBLIC_SITE_URL`, or Render |
| DEMO_PAYMENT_BASE_URL | Optional local or private LAN base URL for QR links; do not point this at a public production site |
| DEMO_PAYMENT_WEBHOOK_SECRET | Optional server-only HMAC key for simulated webhook events; falls back to `AUTH_SECRET` |
| RAZORPAY_KEY_ID | Razorpay key ID, read on the server and used to initialize checkout |
| RAZORPAY_KEY_SECRET | Server-only Razorpay API secret |
| RAZORPAY_WEBHOOK_SECRET | Server-only secret for webhook signature validation |
| PAYMENT_CLEANUP_SECRET | Bearer secret for the payment-expiry endpoint |

Use test-mode Razorpay credentials during staging. Never expose the key secret, webhook secret, or cleanup secret to client code.

### Simulated UPI and QR checkout

The payment simulator is for teaching and demos only. Start PostgreSQL, apply migrations, seed the catalog, and sign in with a customer account. In local development, enable it with `DEMO_PAYMENT_MODE=true` and a valid `AUTH_SECRET`; local requests are accepted on loopback hosts by default. Production remains disabled unless `DEMO_PAYMENT_ALLOW_PRODUCTION=true` is also set. The Render Blueprint opts in for this college demo and restricts requests to its configured HTTPS host. Do not use this setting for a live store: it can mark a demo order paid without moving money. Local sample windows for any six-digit PIN create demo-only database slots that are excluded from live delivery searches. To scan from a second device on a private network, set `DEMO_PAYMENT_BASE_URL` to the development machine's private LAN URL (for example, `http://192.168.x.x:3000`) and start Next.js bound to the LAN interface.

At checkout, choose **Try demo UPI / QR** and click **Continue to demo pay**. The next page lets the customer choose cash on delivery or online demo payment. Online offers PhonePe, Google Pay, Paytm, and a QR option. Choosing one creates the demo attempt and opens a separate payment page with animated waiting, success, failure, and cancellation states. A QR encodes only an app URL for the demo payment page; it does not contain a `upi://` link and cannot start a real payment. A second device can open that page on the same private network and simulate a scan. Do not enter or collect a UPI ID, PIN, OTP, or card number. Payment intents expire, can be retried, and produce a server-side audit timeline. Only the server simulator can mark a demo intent successful and the corresponding order paid. Live orders with COD or Razorpay keep their separate flows.

Admins and managers can review stored demo attempts at `/admin/payments`. The signed-in customer payment page is `/demo-payment/{id}`. A QR opens `/demo-pay/{id}?token=...` on a second device using a short-lived unguessable token; that page can report a simulated outcome to the checkout page. The Render college demo explicitly opts in to the simulator, and server routes accept it only on the exact configured HTTPS host. The simulation can mark a demo order paid without transferring money, so never enable it for a live store or use its records to claim real payment acceptance.

### Password recovery

The sign-in page includes a **Forgot password?** link. Reset links are single-use and expire after 30 minutes; the database stores only a hash of each token. Local development with `CUT_CATCH_LOCAL_DEMO=true` displays a local reset link on the page, so it does not need an email account. Production sends reset email through Resend. Create a Resend API key, verify the sender domain/address, then set `RESEND_API_KEY` and `EMAIL_FROM` in the deployment environment. Render's Blueprint declares both values for manual setup. See the [Resend send-email API](https://resend.com/docs/api-reference/emails/send-email) and [domain verification guide](https://resend.com/docs/dashboard/domains/introduction).

## Map and address selection

Checkout and saved profile addresses use MapLibre GL JS with OpenFreeMap's public vector map style. It currently requires no API key, account, or billing setup. The public map service is provided as-is without an SLA. MapLibre displays the OpenStreetMap-based attribution. Address search and reverse geocoding use a server-side proxy to public Nominatim by default; requests are cached and spaced at least 1.1 seconds apart per server process. Searches happen only after the user submits the search form. Nominatim's public service is donated infrastructure with a hard maximum of one request per second across the whole app, and is intended for moderate user-triggered use; keep this app to one server instance when using the public endpoint. For higher traffic or multiple instances, configure `NOMINATIM_BASE_URL` to a provider or instance that supports your usage. Choosing a location in checkout fills place/building name, street, area, city, state, PIN, and coordinates, then saves those details to the signed-in customer's profile. In local demo mode, the details stay in the current browser. If geocoding is unavailable, users can still click or move the map marker and enter the address and PIN manually. See the [OpenFreeMap quick start](https://openfreemap.org/quick_start/) and the [Nominatim usage policy](https://operations.osmfoundation.org/policies/nominatim/).

When local development has no database, checkout offers sample windows for every six-digit Indian PIN and keeps demo COD orders in the current browser. They do not reserve stock or arrange delivery. If `DEMO_PAYMENT_MODE=true` and a database is configured, the same local sample windows can create clearly marked demo-only delivery slots and database-backed demo orders so the payment simulator can be tried for any valid PIN; these slots are excluded from live delivery-window results. Production only offers real windows seeded for active delivery areas and available capacity; a correctly formatted PIN can still be outside configured coverage.

For a production build served locally, set `CUT_CATCH_LOCAL_DEMO=true` in `.env` to use sample windows for every valid six-digit PIN on `localhost`, `127.0.0.1`, or `::1`. The switch is restricted to loopback hosts; requests to other hosts continue to use database-backed service areas and real delivery slots. The payment simulator remains disabled in production unless the explicit production opt-in is also enabled.

## API overview

All application APIs are Next.js route handlers. Request validation and authentication rules are enforced in the handlers.

| Method | Endpoint | Purpose |
|---|---|---|
| GET | /api/v1/catalog | Return active products and variants |
| GET, PATCH | /api/v1/profile | Read or update the signed-in customer's own phone and saved delivery details |
| GET | /api/v1/geocode?q=... or /api/v1/geocode?lat=...&lon=... | Search or reverse-geocode an Indian address through the configured Nominatim endpoint |
| POST | /api/v1/auth/register | Register a customer account |
| GET | /api/v1/delivery-slots?postalCode=110001 | List available delivery windows for a PIN |
| POST | /api/v1/checkout | Validate and create a live order; reserves stock and slot capacity |
| GET | /api/v1/orders/{id} | Retrieve an order visible to the signed-in customer or authorized staff |
| POST | /api/v1/orders/{id}/demo-cod | Convert a local pending demo order to cash on delivery before an online attempt starts |
| POST | /api/v1/orders/{id}/return | Request review for an eligible delivered online order |
| POST | /api/v1/admin/orders/{id}/transition | Apply an allowed staff order-status transition |
| POST | /api/v1/admin/orders/{id}/assignment | Assign a rider to an eligible order |
| POST | /api/v1/admin/orders/{id}/refund | Initiate an eligible full Razorpay refund |
| POST | /api/v1/payments/razorpay/verify | Verify a Razorpay payment callback |
| POST | /api/v1/payments/razorpay/webhook | Receive signed Razorpay events |
| POST | /api/v1/payments/demo/intents | Create an idempotent local demo payment attempt for an order |
| GET | /api/v1/payments/demo/intents/{id} | Read a customer-owned intent or token-authorized QR attempt |
| GET | /api/v1/payments/demo/intents/{id}/qr | Generate the demo payment URL and QR image |
| POST | /api/v1/payments/demo/intents/{id}/simulate | Simulate success, failure, or cancellation; never initiates a real payment |
| POST | /api/v1/payments/demo/webhook | Process an internally signed, deduplicated simulator event |
| GET | /api/v1/admin/payments | List database-backed payment attempts for authorized staff |
| GET | /api/v1/admin/payments/{id} | Read a payment attempt and its audit timeline |
| POST | /api/v1/admin/payments/{id}/simulate | Admin-only simulation action for a demo payment |
| POST | /api/v1/payments/expire | Release expired payment reservations; requires the cleanup bearer secret |
| GET, POST | /api/auth/[...nextauth] | NextAuth authentication handlers |

## Checks

Run the available project checks with:

    npm run lint
    npm test
    npm run build

The test script generates the Prisma client before running Node tests. The delivery-slot concurrency integration test requires TEST_DATABASE_URL to point to a separate migrated, disposable database. It is skipped when that variable is unset. Never point it at production data.

The build script generates the Prisma client and runs the Next.js production build.
The current layout downloads DM Sans and Playfair Display through next/font/google during the build, so the build environment needs access to fonts.googleapis.com. Self-host licensed font files if offline or hermetic builds are required.

## Screenshots

No application screenshots are included in the repository. Add genuine screenshots under docs/screenshots/ before release, for example:

- Storefront and category browsing
- Product detail and cart
- Checkout with a seeded delivery window
- Customer order tracking
- Admin order operations
- Picker and rider views

Do not use product imagery as a substitute for application screenshots.

## Deployment

### Render free college-project deployment

The root `render.yaml` is a Render Blueprint for this full-stack Next.js app. It provisions a Node web service and PostgreSQL database in Singapore, generates `AUTH_SECRET`, applies Prisma migrations, seeds the sample catalog and delivery windows, and starts the app. `NEXTAUTH_URL` and `NEXT_PUBLIC_SITE_URL` are linked to Render's assigned HTTPS URL. Local demo mode stays off on the hosted site.

To deploy, push the repository to GitHub, open Render's Dashboard, choose **New > Blueprint**, connect this repository, and deploy the Blueprint. Set `RESEND_API_KEY` and `EMAIL_FROM` in the service environment to enable password recovery email. Render then automatically deploys later commits to the linked branch.

This uses Render's free instances for a college/demo project. The web service sleeps after 15 minutes without traffic and can take about a minute to wake. The free PostgreSQL database is limited to 1 GB and expires after 30 days; after its grace period Render deletes its data. Do not use this free database for durable customer/order data. The sample seed currently enables checkout delivery windows only for PIN `110001`; configure actual zones before presenting live delivery coverage. Razorpay is not configured, so checkout uses cash on delivery.

Render free-tier limits can change; see [Render's free instance details](https://render.com/docs/free). A real customer launch needs durable managed PostgreSQL, verified delivery areas and operating data, payment credentials, backups, monitoring, and a scheduled call to the payment-expiry endpoint.

## Known limitations and future improvements

- Add admin product, category, customer, inventory, and delivery-slot management.
- Add saved customer profiles and addresses, customer cancellation, and order notifications.
- Add product filtering and sorting.
- Revalidate staff roles promptly and restrict order data to the minimum required for each staff role.
- Add a refund path for late payment captures on cancelled orders.
- Configure and acceptance-test Razorpay test-mode checkout and webhook handling.
- Add automated browser journeys, mobile viewport checks, performance measurements, and deployment monitoring.
- Replace sample prices, stock, product origins, delivery PINs, and delivery policies with verified operating data.

## Author and license

Author details and license preference have not been supplied. Add the project owner's name and profile links, and choose a license, before presenting this repository as an open-source release.
