# Put IoTClub online

Everything here is done in a web browser. You do not install anything or type commands.

GitHub holds the source code. Cloudflare Pages builds it and puts it online after every change on `main`. The database, the file storage and all private values are chosen in the Cloudflare dashboard. They never go into this repository, which is public.

## Where each setting lives

| Kind | Where you enter it | Names |
| --- | --- | --- |
| **Bindings** connect the site to its storage | Cloudflare, your Pages project, **Settings**, **Bindings** | `DB`, `STORAGE` |
| **Secrets** are private values the site uses | Cloudflare, your Pages project, **Settings**, **Variables and Secrets** | `SESSION_SECRET`, `BREVO_API_KEY`, `ADMIN_SETUP_TOKEN` |
| **Admin settings** are everything else | Your own site, **Admin**, **Settings** | Email sender, site name, support contact |

A new binding or secret works only after the next deployment. Admin settings work within seconds.

## 1. What you need

- A GitHub account with access to the repository `sa8650/IoTClub`.
- A Cloudflare account. R2 must be turned on: open **R2 object storage** once and follow the instructions. Cloudflare may ask for a payment card, also for free use.
- A Brevo account.
- An email address on your own domain, for example `orders@your-domain.com`. Brevo replaces free addresses such as Gmail with an address of its own, and those emails often land in spam.
- A password manager, to create and keep the secret values.

## 2. Create one database and one bucket

Skip this step if you already have them. The site uses exactly one of each. You can choose the names yourself.

1. In Cloudflare, open **D1 SQL database**, select **Create Database**, enter a name and select **Create**.
2. Open **R2 object storage**, then **Overview**, select **Create bucket**, enter a name and select **Create bucket**.

Do not turn on public access for the bucket and do not connect a domain to it. The site shows product photos itself and keeps private files private.

## 3. Connect GitHub to Cloudflare Pages

1. In Cloudflare, open [**Workers & Pages**](https://dash.cloudflare.com/?to=/:account/workers-and-pages) and select **Create application**.
2. At the bottom of the page, select the link to Cloudflare Pages. Do not create a Worker.
3. Select **Import an existing Git repository**, then **GitHub**, and allow access to `sa8650/IoTClub`.
4. Select the repository, then **Begin setup**.
5. Enter the values below and select **Save and Deploy**.

| Field | Value |
| --- | --- |
| Project name | Your choice. It becomes the address `https://<project name>.pages.dev` |
| Production branch | `main` |
| Framework preset | None |
| Build command | `npm run build` |
| Build output directory | `dist` |

The site is now online, but it says that the shop is not set up yet. That is expected.

Then open **Settings**, **Build**, **Branch control**:

- **Enable automatic production branch deployments** must be on.
- Set **Preview branch** to **None**. Otherwise Cloudflare also puts unfinished changes online, and if the preview environment has the same bindings, they work on your real data.

## 4. Add the bindings

1. In your Pages project, open **Settings**, then **Bindings**. Make sure that **Production** is selected.
2. Select **Add**, then **D1 database**. Variable name: `DB`. Choose your database and save.
3. Select **Add**, then **R2 bucket**. Variable name: `STORAGE`. Choose your bucket and save.

The names `DB` and `STORAGE` must be exactly like this. The site finds its storage by these names, whatever the database and the bucket are called.

## 5. Add the secrets

First get the values:

| Name | Needed | Value |
| --- | --- | --- |
| `SESSION_SECRET` | Always | Let your password manager create at least 40 random letters and digits |
| `BREVO_API_KEY` | Always | In Brevo, open **Settings**, **SMTP & API**, **API keys**, then **Generate a new API key**. It starts with `xkeysib-`. A key that starts with `xsmtpsib-` does not work. |
| `ADMIN_SETUP_TOKEN` | Until step 8 | At least 20 random letters and digits |

**Save `SESSION_SECRET` in your password manager and never change it.** It protects sign-ins and the identity documents of sellers. After a change everyone is signed out, and stored identity data cannot be opened until you put the old value back.

Then add each one:

1. In your Pages project, open **Settings**, then **Variables and Secrets**. Make sure that **Production** is selected.
2. Select **Add**, enter the name exactly as above, paste the value, and select **Encrypt**.
3. Save.

Nothing else is needed here. The site uses whichever address it is opened on, and the sender of its emails is chosen in Admin.

## 6. Deploy again

Bindings and secrets reach the site only with a new deployment.

1. In your Pages project, open **Deployments**.
2. In the menu (three dots) of the newest deployment on `main`, select **Retry deployment**.
3. Wait until it says that the deployment succeeded.

A successful deployment means that the code was built. It does not mean that the database has its tables. That is the next step.

## 7. Create the database tables

The tables are described by numbered files, called migrations, in the folder `migrations`. You run them in Cloudflare's own database console. This needs no password or key outside Cloudflare.

1. Open your site and add `/setup` to the address. Under **Database tables are missing** it lists the files that still have to run. If `DB` says Ready and that message is not there, the database is complete: go to step 8.
2. On GitHub, open the first file on that list and select **Copy raw file** (the icon with two squares above the text):
   [`0001_core_schema.sql`](https://github.com/sa8650/IoTClub/blob/main/migrations/0001_core_schema.sql),
   [`0002_orders_and_interaction.sql`](https://github.com/sa8650/IoTClub/blob/main/migrations/0002_orders_and_interaction.sql),
   [`0003_discovery_and_platform.sql`](https://github.com/sa8650/IoTClub/blob/main/migrations/0003_discovery_and_platform.sql),
   [`0004_reference_data.sql`](https://github.com/sa8650/IoTClub/blob/main/migrations/0004_reference_data.sql),
   [`0005_seller_banners_and_categories.sql`](https://github.com/sa8650/IoTClub/blob/main/migrations/0005_seller_banners_and_categories.sql),
   [`0006_cod_advance.sql`](https://github.com/sa8650/IoTClub/blob/main/migrations/0006_cod_advance.sql),
   [`0007_banner_overlay_and_sensor_categories.sql`](https://github.com/sa8650/IoTClub/blob/main/migrations/0007_banner_overlay_and_sensor_categories.sql)
3. In Cloudflare, open **D1 SQL database**, then your database, then **Console**. Paste the whole file and select **Execute**.
4. Reload `/setup`. The file must be gone from the list. Only then continue with the next one, always in this order.

When `/setup` no longer shows the message, run this once in the Console. It writes the files into Cloudflare's own list of finished migrations, so that its tools never run them a second time:

```sql
CREATE TABLE IF NOT EXISTS d1_migrations (id INTEGER PRIMARY KEY AUTOINCREMENT, name TEXT UNIQUE, applied_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP NOT NULL);
INSERT INTO d1_migrations (name) VALUES ('0001_core_schema.sql'), ('0002_orders_and_interaction.sql'), ('0003_discovery_and_platform.sql'), ('0004_reference_data.sql'), ('0005_seller_banners_and_categories.sql'), ('0006_cod_advance.sql'), ('0007_banner_overlay_and_sensor_categories.sql');
```

**If a file shows an error,** do not delete anything and do not start the file again from the top. Look at the first words of the statement that failed. Everything above it in the file may already be done. Paste the file again from that statement to its end, then reload `/setup`. The message "table … already exists" means that this part has run before.

## 8. Create the first administrator

1. Open `/setup` on your site. Every line under **Configuration** should say Ready.
2. Under **First administrator**, enter the value of `ADMIN_SETUP_TOKEN`, your name, your email address and a password. No email is sent, so check the address for typing mistakes.
3. Select **Create administrator**. You are signed in and see **Setup status**.
4. In Cloudflare, open **Settings**, **Variables and Secrets**, delete `ADMIN_SETUP_TOKEN` and deploy again as in step 6.

This works only once. You add more administrators in **Admin**, **Roles and access**: the person registers a normal account first, then you choose a role. Add a second super administrator soon, so that one lost account does not lock you out.

## 9. Set up email

Nobody can register or reset a password until this is done.

**In Brevo**

1. Open **Settings**, **Senders, Domains, IPs**, **Domains**, add your domain and follow the instructions to authenticate it. This can take up to 48 hours.
2. In the same place, open **Senders**, select **Add a sender** and add the address that should send your emails.
3. Open **Settings**, **Security**, **Authorized IPs** and deactivate blocking for API keys. Cloudflare has no fixed address, so Brevo would block your site.

**On your site**

1. Open **Admin**, **Settings**, **Email configuration**.
2. **Sender email**: the address from Brevo. **Sender name**: what customers should see. The site name is used when it is empty.
3. Select **Save email settings**. Both **Brevo connection** and **Sender address** should say Ready.
4. Select **Send a test email**. It goes to the address of your own administrator account. If Brevo refuses it, the panel says why. If it was accepted but does not arrive, look in the spam folder.

You can change the sender at any time, without a new deployment.

## 10. Check the site

| Check | Expected |
| --- | --- |
| **Admin**, **Setup status** | Every service and every setting is ready |
| Register a second account | The code arrives by email |
| **Admin**, **Homepage**: add a banner with a picture | The picture is visible on the home page |
| Open the home page in a private window | It loads without an error |
| Place a test order once a store is approved | The order appears for the customer and the seller |

Before you open the shop, have a lawyer read the terms, privacy, shipping and return pages. They describe what the software does. They are not legal advice.

## Update the site

Merge or commit a change to `main` on GitHub. Cloudflare Pages builds it and puts it online. You see the progress in **Deployments**. If the build fails, the previous version stays online. GitHub also runs the tests (**Actions**, **Checks**), but it does not deploy anything and does not stop a deployment. So merge a pull request only when its checks are green.

**When a change adds a file to `migrations`,** Cloudflare Pages does not run it for you. Do this in order:

1. Before you merge, open the new file in the pull request and run it in the D1 Console as in step 7. The site that is online keeps working, because new migrations only add things.
2. Add it to the list of finished migrations, with its own name: `INSERT INTO d1_migrations (name) VALUES ('0005_example.sql');`
3. Merge the pull request.
4. After the deployment, open **Admin**, **Setup status**. **D1 database** should say "All migrations are applied". Otherwise it names the missing file.

## If something goes wrong

| Message or problem | What to do |
| --- | --- |
| The build fails in Cloudflare | Open the deployment and read the end of its log. Check the build command and the output directory in step 3. |
| The build log says that `wrangler.toml` "does not appear to be valid" and is skipped | That is intended. The file is only for local development. |
| "This shop is not set up yet" on the site | Open `/setup`. It says what is missing. |
| `/setup` says that `DB` or `STORAGE` is not connected | Steps 4 and 6. |
| `/setup` says that a secret is missing, but you added it | Check that it was added for **Production**, then do step 6. |
| "Database tables are missing" | Step 7. |
| "New accounts and password recovery are unavailable" | Step 9. If the panel says that the key is missing, do steps 5 and 6. |
| The setup page says the token is not correct | Copy it from your password manager again. If you changed it in Cloudflare, deploy again. After five attempts, wait an hour. |
| "Saved identity details cannot be opened" | `SESSION_SECRET` was changed. Put the old value back and deploy again. |

## Later

**Your own domain.** In the Pages project, open **Custom domains** and select **Set up a custom domain**. The site needs no other change. The `pages.dev` address keeps working. To send its visitors to your domain, use [a Cloudflare redirect](https://developers.cloudflare.com/pages/how-to/redirect-to-custom-domain/).

**Undo a release.** In the Pages project, open **Deployments**, find the last good one, and in its menu select **Rollback to this deployment**. The database is not rolled back with it. Cloudflare keeps a history of the database for 7 days on the free plan and 30 days on a paid plan, but documents restoring it only for its command line tools.

**Paid Workers plan.** The free plan allows very little processing time per request, so passwords use a lighter protection there (Argon2id with 4 MiB). On a paid plan, add the variable `PASSWORD_HASH_PROFILE` with the value `standard` in **Variables and Secrets** (19 MiB, as OWASP recommends) and deploy again. Existing passwords are upgraded when people sign in.
