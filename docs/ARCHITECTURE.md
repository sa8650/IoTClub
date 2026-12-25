# How it works

```
Browser ── Cloudflare Pages ──┬─ /assets, /icons, sw.js      static files
                              └─ functions/[[path]].ts       server/app.ts (Hono)
                                    ├─ /api/*                JSON
                                    ├─ /media/*              public photos from the bucket
                                    └─ every other address   app shell with title, share data and JSON-LD
```

Unknown addresses return a real 404 with the app shell.

## Storage

There is one D1 database (`DB`) and one R2 bucket (`STORAGE`). Which ones is chosen in the Cloudflare Pages settings; the code only uses these two binding names. The first part of a file's key decides who may read it:

| Folder | Contents | Who can read it |
| --- | --- | --- |
| `product`, `store`, `review`, `banner`, `brand` | Photos | Everyone, at `/media/` |
| `kyc` | Identity documents, encrypted | Staff with the identity permission; every view is logged |
| `delivery_proof`, `evidence` | Payment, delivery, return and support files | The people in that order, return or conversation, and staff who handle it |

`servePublicMedia` in `server/lib/media.ts` lists the public folders. Every other folder, also a new one, is private. The bucket itself has no public address.

## Settings and secrets

`platform_settings` holds one JSON value per group: site, email, seo, policy, verification, announcements, pages and ranking. Defaults are in `shared/settings.ts`, so a new setting needs no migration. Instances cache settings for up to 15 seconds. The `pages` group also carries the editable copy of the public pages: a draft and, once published, the copy visitors see.

Secrets are never settings. `SESSION_SECRET` keys the hashes of sessions and codes. The key for identity data is derived from it separately with HKDF. A site that ran an earlier version with its own `NID_ENCRYPTION_KEY` must keep that secret: it is only used to read data that was stored with it.

The site takes its own address from each request, so links and share data are right on every domain.

## Deployment

Cloudflare Pages builds and deploys `main`. `.github/workflows/checks.yml` only builds and tests.

`wrangler.toml` is for local development and tests. Pages skips it because it has no `pages_build_output_dir`. With that key, the file would replace the bindings and variables from the dashboard.

A Pages build has no access to the database, so it cannot run migrations. They are pasted into the D1 Console, before the code that needs them is merged. Rules for a new one:

- It runs while the previous version is still live. Add columns and tables first, and remove old ones in a later release.
- Never change a file that has already run. Add a new one.
- Add a line to `server/lib/migrations.ts`. The setup pages use it to report files that have not run, and a test fails without it.
- No comments, and no semicolon inside a text value. `npm run check:migrations` checks both.

## Rules worth knowing before you change something

**Prices.** `quoteCart` in `server/services/cart.ts` is the only place that works out a price. The cart, checkout and order all use it. Checkout also receives the total the customer saw and refuses the order when it has changed.

**Orders.** Placing an order is one D1 batch: the order, its items, reserved stock, coupon use and the payment succeed or fail together. A database constraint (`reserved <= on_hand`) rejects the whole batch when two customers want the last item, and status changes are refused when someone else changed the order first. An idempotency key makes a repeated click return the first order.

**Money and time.** Amounts are integers in poisha. Times are milliseconds since 1970, shown in Dhaka time.

**Permissions.** Each admin route asks for one permission from `shared/domain.ts`. The menu hides what a role cannot open, but the server decides. Nobody can grant a permission they do not have.

**Statuses.** `ORDER_TRANSITIONS` and `PAYMENT_TRANSITIONS` in `shared/domain.ts` list every allowed step. The client reads the same lists to choose its buttons.

**Search.** SQLite FTS5 with extra joined forms, so `hcsr04` finds `HC-SR04`. Synonyms are data, edited in Admin. A search without results tries a corrected spelling, then fewer words.

## Security

| Area | How |
| --- | --- |
| Passwords | Argon2id, upgraded at sign-in when the setting gets stronger |
| Sessions | Random token, stored only as a keyed hash, 14 days, can be ended per device |
| Forged requests | Same-origin check, custom header and a token tied to the session |
| Codes and sign-in | Attempt limits per address and per account; answers do not reveal whether an account exists |
| Identity data | AES-256-GCM with its own derived key, tied to the store and the field |
| Uploads | Type read from the file contents, SVG refused, private files served only after a check |
| Page | Strict content security policy: no inline scripts and no other origins |

## Client

Pages load on demand from `src/routes.tsx`. Everything visual is built from `src/components/ui.tsx`, and all colours are tokens in `src/styles.css` with a dark set. Toasts and dialogs must stay inside the router, because they contain links.

The service worker keeps hashed files and photos. It never stores API answers or pages, so prices, stock and account data always come from the server.

## Tests

`npm test` runs the real app against a local D1 and R2 for each file. Time is controlled by the tests, so expiry and limits are checked without waiting. The tests cover the API. There are no automated browser tests.
