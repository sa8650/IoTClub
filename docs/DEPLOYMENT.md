# Put it online

You need a Cloudflare account with R2 turned on, and a Brevo account for email.

## 1. Create the storage

```sh
npx wrangler login
npx wrangler d1 create iotclub
npx wrangler r2 bucket create iotclub-product-media
npx wrangler r2 bucket create iotclub-private-documents
```

Copy the `database_id` that the first command prints into `wrangler.toml`. The file has zeros there now, and nothing works in production until you replace them.

Keep both buckets private. The site serves product photos itself at `/media/`. Identity documents, payment proofs and return photos are only served after a permission check.

## 2. Create the tables

```sh
npm run db:migrate:remote
```

Run this before every deployment that adds a file to `migrations`.

## 3. Create the project

In Cloudflare, open Workers & Pages and connect this repository. Name the project `iotclub`.

| Setting | Value |
| --- | --- |
| Build command | `npm run build` |
| Output directory | `dist` |
| Node.js version | 20.19 or newer |

You can also deploy from your computer with `npm run build && npx wrangler pages deploy`.

## 4. Add the secrets

Add each one with `npx wrangler pages secret put NAME`, or in the dashboard under Settings, Variables and Secrets. Deploy again afterwards.

| Name | Needed | Value |
| --- | --- | --- |
| `SESSION_SECRET` | Yes | `openssl rand -base64 48` |
| `NID_ENCRYPTION_KEY` | Yes | `openssl rand -hex 32` |
| `BREVO_API_KEY` | Yes | Brevo, SMTP & API, API keys |
| `BREVO_SENDER_EMAIL` | Yes | An address you verified in Brevo |
| `ADMIN_SETUP_TOKEN` | Once | At least 16 random characters |
| `APP_BASE_URL` | Recommended | `https://your-domain`, used in emails and by search engines |
| `BREVO_SENDER_NAME` | No | The site name is used when it is empty |

**Keep a copy of `NID_ENCRYPTION_KEY` in a password manager.** Without it, stored identity details and documents cannot be read again. Do not change it while applications are stored.

Changing `SESSION_SECRET` signs everyone out.

## 5. Create the first administrator

1. Register a normal account on the site and confirm its email address.
2. Open `/setup` and enter the setup token. This works once.
3. Delete `ADMIN_SETUP_TOKEN` and deploy again.
4. In Admin, open Roles and access and add a second super administrator, so that one lost account does not lock you out.

Admin, Setup status then shows what is still missing and can send a test email.

## 6. Before you open

- Have a lawyer read the terms, privacy, shipping and return pages. They describe what the software does, but they are not legal advice.
- Set the support email, phone and address in Admin, Settings.
- Send a test email and place a test order.

## Free plan and paid plan

The Workers free plan allows very little processing time per request. `PASSWORD_HASH_PROFILE = "free"` in `wrangler.toml` therefore uses Argon2id with 4 MiB of memory, which is weaker than the 19 MiB that OWASP recommends. On a paid plan, set it to `"standard"`. Existing passwords are upgraded when people next sign in.

## Undo a release

In Cloudflare Pages, open Deployments and roll back to the older one. Migrations are not rolled back with it. To restore data, use D1 Time Travel: `npx wrangler d1 time-travel info iotclub`.
