# IoTClub

A marketplace for microcontrollers, sensors, modules and mini PCs in Bangladesh. Sellers are checked by a person before they can open a store. Customers can order without an account and pay the seller directly, by cash on delivery or by bKash, Nagad or Rocket.

It is one npm package and one Cloudflare Pages project: a React client, a Hono API in a Pages Function, a D1 database and two R2 buckets.

## Run it on your computer

You need Node.js 20.19 or newer. No Cloudflare account is needed.

```sh
npm ci
cp .dev.vars.example .dev.vars   # then replace the three "replace-with" values
npm run db:migrate:local
npm run db:seed:demo             # optional: stores, products, orders and reviews
npm run dev                      # http://localhost:8788
```

Without a Brevo key, verification codes are printed in the terminal.

### Demo accounts

`npm run db:seed:demo` works on an empty local database only. Every account uses the password `demo-password-1`.

| Role | Email |
| --- | --- |
| Administrator | `admin@demo.test` |
| Sellers | `circuit@demo.test`, `sensor@demo.test`, `nano@demo.test` |
| Seller waiting for approval | `applicant@demo.test` |
| Customers | `ayesha@demo.test`, `rafi@demo.test`, `mitu@demo.test`, `sabbir@demo.test`, `lamia@demo.test` |

To start again: `rm -rf .wrangler/state`, then migrate and seed.

## Commands

| Command | What it does |
| --- | --- |
| `npm run dev` | Builds, migrates and serves the whole site on port 8788 |
| `npm run dev:web` | Client with hot reload; sends `/api` and `/media` to port 8788 |
| `npm run build` | Type check and production build into `dist` |
| `npm test` | API tests against a real local D1 and R2 |
| `npm run check:migrations` | Applies every migration to an empty database and checks the result |
| `npm run db:migrate:remote` | Applies migrations to the production database |

## Where things are

| Path | Contents |
| --- | --- |
| `src` | React client: shop, account, seller centre, admin |
| `server` | API: `routes` per area, `services` for shared rules, `lib` for security and storage |
| `shared` | Types, statuses, districts and default settings used by both |
| `migrations` | Database schema; `0004` adds categories, brands and roles |
| `tests` | API tests and their harness |
| `seeds`, `scripts` | Demo data and maintenance scripts |

## More

- [Put it online](docs/DEPLOYMENT.md)
- [Run the marketplace](docs/OPERATIONS.md)
- [How it works](docs/ARCHITECTURE.md)

The product photos in `seeds/images` are generated pictures for the demo, not photos of real stock. `src/assets/taka.woff2` holds one character of Noto Sans Bengali, under the SIL Open Font License in `src/assets/taka-OFL.txt`.
