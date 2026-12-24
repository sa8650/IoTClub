# IoTClub

A marketplace for microcontrollers, sensors, modules and mini PCs in Bangladesh. Sellers are checked by a person before they can open a store. Customers can order without an account and pay the seller directly, by cash on delivery or by bKash, Nagad or Rocket.

**[Put it online](docs/DEPLOYMENT.md)** in a web browser: GitHub, Cloudflare and Brevo. Nothing is installed on your computer.

## How it is built

| Part | Technology |
| --- | --- |
| Website | React 19, Vite, Tailwind CSS |
| API | Hono, in one Cloudflare Pages Function |
| Database | One Cloudflare D1 database: `iotclub`, binding `DB` |
| Files | One Cloudflare R2 bucket: `iotclub-storage`, binding `STORAGE` |
| Email | Brevo |
| Deployment | GitHub Actions to Cloudflare Pages |

The bucket holds product photos, identity documents, payment proofs and return photos. Product, store, review, banner and brand photos are public at `/media/`. Everything else is private and is sent only after a permission check. [How it works](docs/ARCHITECTURE.md) has the details.

## Where each setting lives

| Kind | Where | What |
| --- | --- | --- |
| Bindings and fixed values | `wrangler.toml` | The database, the bucket, `APP_ENVIRONMENT`, `PASSWORD_HASH_PROFILE` |
| Secrets of the site | Cloudflare Pages | `SESSION_SECRET`, `BREVO_API_KEY`, and `ADMIN_SETUP_TOKEN` until the first administrator exists |
| Secrets for deploying | GitHub Actions | `CLOUDFLARE_API_TOKEN`, `CLOUDFLARE_ACCOUNT_ID` |
| Everything else | Admin, Settings | Email sender, site name, support contact, search engine texts, periods |

`wrangler.toml` is the only source for bindings. Do not add them in the Cloudflare dashboard. The site uses whichever address it is opened on, so its own address is not a setting.

## Deployment

Every change on `main` starts the workflow in `.github/workflows/deploy.yml`. It builds and tests the site, applies new database migrations, and then deploys. If a step fails, the live site stays as it was. Pull requests run the build and the tests only.

## First administrator and email

Open `/setup` on the new site and enter `ADMIN_SETUP_TOKEN` to create the first administrator. This works once, and it does not need email. Afterwards, remove the token from Cloudflare.

The sender address and name are set in **Admin, Settings, Email configuration**, which also checks the connection to Brevo and sends a test email.

## More

- [Put it online](docs/DEPLOYMENT.md), step by step
- [Run the marketplace](docs/OPERATIONS.md)
- [How it works](docs/ARCHITECTURE.md)

## For developers

This part is only for changing the code. You need Node.js 20.19 or newer, but no Cloudflare account.

```sh
npm ci
cp .dev.vars.example .dev.vars   # then replace the "replace-with" values
npm run db:migrate:local
npm run db:seed:demo             # optional: stores, products, orders and reviews
npm run dev                      # http://localhost:8788
```

Without a Brevo key, verification codes are printed in the terminal. The demo data creates `admin@demo.test`, `circuit@demo.test` (seller) and `ayesha@demo.test` (customer), among others, all with the password `demo-password-1`.

| Command | What it does |
| --- | --- |
| `npm run dev:web` | Client with hot reload; sends `/api` and `/media` to port 8788 |
| `npm run build` | Type check and production build into `dist` |
| `npm test` | API tests against a real local D1 and R2 |
| `npm run check:migrations` | Applies every migration to an empty database and checks the result |

| Path | Contents |
| --- | --- |
| `src` | React client: shop, account, seller centre, admin |
| `server` | API: `routes` per area, `services` for shared rules, `lib` for security and storage |
| `shared` | Types, statuses, districts and default settings used by both |
| `migrations` | Database schema; `0004` adds categories, brands and roles |
| `tests` | API tests and their harness |
| `seeds`, `scripts` | Demo data and check scripts |

The product photos in `seeds/images` are generated pictures for the demo, not photos of real stock. `src/assets/taka.woff2` holds one character of Noto Sans Bengali, under the SIL Open Font License in `src/assets/taka-OFL.txt`.
