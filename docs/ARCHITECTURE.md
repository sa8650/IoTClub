# How it works

```
Browser ── Cloudflare Pages ──┬─ /assets, /icons, sw.js      static files
                              └─ functions/[[path]].ts       server/app.ts (Hono)
                                    ├─ /api/*                JSON
                                    ├─ /media/*              public photos from PRODUCT_MEDIA
                                    └─ every other address   app shell with title, share data and JSON-LD
```

Unknown addresses return a real 404 with the app shell.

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
| Identity data | AES-256-GCM, tied to the store and the field |
| Uploads | Type read from the file contents, SVG refused, private files served only after a check |
| Page | Strict content security policy: no inline scripts and no other origins |

## Client

Pages load on demand from `src/routes.tsx`. Everything visual is built from `src/components/ui.tsx`, and all colours are tokens in `src/styles.css` with a dark set. Toasts and dialogs must stay inside the router, because they contain links.

The service worker keeps hashed files and photos. It never stores API answers or pages, so prices, stock and account data always come from the server.

## Tests

`npm test` runs the real app against a local D1 and R2 for each file. Time is controlled by the tests, so expiry and limits are checked without waiting. The tests cover the API. There are no automated browser tests.
