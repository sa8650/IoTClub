# Put IoTClub online

Everything here is done in a web browser. You do not install anything or type commands.

Follow the steps in order. Some early steps end with a failed deployment. The guide says when that is expected.

## Four kinds of settings

| Kind | Where you enter it | Names |
| --- | --- | --- |
| **Bindings** connect the site to its storage | The file `wrangler.toml` on GitHub | `DB`, `STORAGE` |
| **Cloudflare secrets** are private values the site uses | Cloudflare, your Pages project | `SESSION_SECRET`, `BREVO_API_KEY`, `ADMIN_SETUP_TOKEN` |
| **GitHub secrets** let GitHub deploy to Cloudflare | GitHub, repository settings | `CLOUDFLARE_API_TOKEN`, `CLOUDFLARE_ACCOUNT_ID` |
| **Admin settings** are everything else | Your own site, Admin, Settings | Email sender, site name, support contact |

A new binding or Cloudflare secret works only after the next deployment. Admin settings work within seconds.

## 1. What you need

- A GitHub account that can change the settings of the repository `sa8650/IoTClub`.
- A Cloudflare account. R2 must be turned on: open **R2 object storage** once and follow the instructions. Cloudflare may ask for a payment card, also for free use.
- A Brevo account.
- An email address on your own domain, for example `orders@your-domain.com`. Brevo replaces free addresses such as Gmail with an address of its own, and those emails often land in spam.
- A password manager, to create and keep the secret values.

## 2. Connect GitHub to Cloudflare Pages

If your Cloudflare account already has a Pages project named `iotclub`, go to step 3.

1. In Cloudflare, open [**Workers & Pages**](https://dash.cloudflare.com/?to=/:account/workers-and-pages).
2. Select **Create application**.
3. At the bottom of the page, select the link to Cloudflare Pages (**Get started** or **Continue to Pages**). Do not create a Worker.
4. Select **Import an existing Git repository**, then **GitHub**, and allow access to `sa8650/IoTClub`.
5. Select the repository, then **Begin setup**.
6. Enter the values below and select **Save and Deploy**.

| Field | Value |
| --- | --- |
| Project name | `iotclub` |
| Production branch | `main` |
| Framework preset | None |
| Build command | `npm run build` |
| Build output directory | `dist` |

**This first deployment fails.** That is expected, because the database does not exist yet. The project is still created.

## 3. Let only GitHub Actions deploy

Cloudflare would now deploy every change by itself, before the database is ready for it. Turn that off. GitHub Actions does it in the right order instead.

1. In Cloudflare, open **Workers & Pages**, then `iotclub`.
2. Open **Settings**, then **Build**, then **Branch control**.
3. Turn off **Enable automatic production branch deployments**.
4. Set **Preview branch** to **None**.
5. Save.

Redeploy now: no.

## 4. Create the database

1. In Cloudflare, open **D1 SQL database** under Storage and databases.
2. Select **Create Database**.
3. Name: `iotclub`. Leave the location as it is, then select **Create**.
4. Copy the **Database ID**. It looks like `1a2b3c4d-1111-2222-3333-444455556666`. You need it in step 6.

Create only this one database. Do not create tables. Redeploy now: no.

## 5. Create the bucket

1. In Cloudflare, open **R2 object storage**, then **Overview**.
2. Select **Create bucket**.
3. Name: `iotclub-storage`. Leave the other fields as they are, then select **Create bucket**.

Create only this one bucket. Do not turn on public access and do not connect a domain to it. The site shows product photos itself and keeps private files private. Redeploy now: no.

## 6. Enter the database ID

1. On GitHub, open [`wrangler.toml` for editing](https://github.com/sa8650/IoTClub/edit/main/wrangler.toml).
2. Replace `REPLACE_WITH_D1_DATABASE_ID` with the Database ID from step 4. Keep the quotation marks.
3. Select **Commit changes**, choose **Commit directly to the main branch**, and confirm.

Change nothing else. `DB`, `iotclub`, `STORAGE` and `iotclub-storage` are already correct. Do not add bindings in the Cloudflare dashboard, because this file decides. The ID is not a secret.

GitHub now starts a deployment. If you have not done step 8 yet, it stops with the message "Add the repository secrets". That is expected.

## 7. Add the Cloudflare secrets

First get the values:

| Name | Needed | Value |
| --- | --- | --- |
| `SESSION_SECRET` | Always | Let your password manager create at least 40 random letters and digits |
| `BREVO_API_KEY` | Always | In Brevo, open **Settings**, **SMTP & API**, **API keys**, then **Generate a new API key**. It starts with `xkeysib-`. A key that starts with `xsmtpsib-` does not work. |
| `ADMIN_SETUP_TOKEN` | Until step 11 | At least 20 random letters and digits |

**Save `SESSION_SECRET` in your password manager and never change it.** It protects sign-ins and the identity documents of sellers. After a change everyone is signed out, and stored identity data cannot be opened until you put the old value back.

Then add each one:

1. In Cloudflare, open **Workers & Pages**, then `iotclub`.
2. Open **Settings**, then **Variables and Secrets**. Make sure that **Production** is selected.
3. Select **Add**, enter the name exactly as above, paste the value, and select **Encrypt**.
4. Save.

Redeploy now: no. Step 9 does it. Whenever you change a secret later, deploy again as in step 9.

## 8. Add the GitHub secrets

These two values allow GitHub to update your database and your site.

**Account ID.** In Cloudflare, open **Workers & Pages** and copy the **Account ID** under Account Details.

**API token.**

1. In Cloudflare, open [**Account API tokens**](https://dash.cloudflare.com/?to=/:account/api-tokens) and select **Create Token**.
2. Next to **Custom Token**, select **Get started**. Name it `iotclub-github`.
3. Under **Permissions**, add two rows: **Account**, **Cloudflare Pages**, **Edit** and **Account**, **D1**, **Edit**.
4. Select **Continue to summary**, then **Create Token**. Copy the token. Cloudflare shows it once.

**Enter both on GitHub.**

1. Open the repository, then **Settings**, **Secrets and variables**, **Actions**.
2. Select **New repository secret**. Name: `CLOUDFLARE_ACCOUNT_ID`. Paste the Account ID and save.
3. Select **New repository secret** again. Name: `CLOUDFLARE_API_TOKEN`. Paste the token and save.

## 9. Deploy

1. On GitHub, open **Actions**, then [**Deploy**](https://github.com/sa8650/IoTClub/actions/workflows/deploy.yml).
2. Select **Run workflow**, keep the branch `main`, and confirm.
3. Open the new run and wait until every step has a green mark.

The site is now at the address Cloudflare shows in **Workers & Pages**, `iotclub`. That is usually `https://iotclub.pages.dev`.

From now on, every change on `main` is deployed by itself. Use **Run workflow** only after you changed a Cloudflare secret.

## 10. Database tables

There is nothing to do here. The workflow creates and updates the tables in its step **Apply database migrations**, always before it deploys. If that step fails, the live site stays as it was. Existing data is kept.

To check it, open the run on GitHub and look for a green mark next to that step. In Cloudflare, your D1 database now has tables such as `users` and `products`.

## 11. Create the first administrator

1. Open your site and add `/setup` to the address, for example `https://iotclub.pages.dev/setup`.
2. Every line under **Configuration** should say Ready.
3. Under **First administrator**, enter the value of `ADMIN_SETUP_TOKEN`, your name, your email address and a password. No email is sent, so check the address for typing mistakes.
4. Select **Create administrator**. You are signed in and see **Setup status**.
5. In Cloudflare, open **Settings**, **Variables and Secrets**, delete `ADMIN_SETUP_TOKEN` and deploy again as in step 9.

This works only once. You add more administrators in **Admin**, **Roles and access**: the person registers a normal account first, then you choose a role. Add a second super administrator soon, so that one lost account does not lock you out.

## 12. Set up email

Nobody can register or reset a password until this is done.

**In Brevo**

1. Open **Settings**, **Senders, Domains, IPs**, **Domains**, add your domain and follow the instructions to authenticate it. This can take up to 48 hours.
2. In the same place, open **Senders**, select **Add a sender** and add the address that should send your emails.
3. Open **Settings**, **Security**, **Authorized IPs** and deactivate blocking for API keys. Cloudflare has no fixed address, so Brevo would block your site.

**On your site**

1. Open **Admin**, **Settings**, **Email configuration**.
2. **Sender email**: the address from Brevo. **Sender name**: what customers should see. The site name is used when it is empty.
3. Select **Save email settings**.

Both **Brevo connection** and **Sender address** should say Ready. Redeploy: no. You can change the sender at any time. The API key is never shown here, because it stays a Cloudflare secret.

## 13. Send a test email

In the same panel, select **Send a test email**. It goes to the address of your own administrator account and uses the saved settings. If Brevo refuses it, the panel says why. If it was accepted but does not arrive, look in the spam folder.

## 14. Check the site

| Check | Expected |
| --- | --- |
| **Admin**, **Setup status** | Every service and every setting is ready |
| Register a second account | The code arrives by email |
| **Admin**, **Homepage**: add a banner with a picture | The picture is visible on the home page |
| Open the home page in a private window | It loads without an error |
| Place a test order once a store is approved | The order appears for the customer and the seller |

Before you open the shop, have a lawyer read the terms, privacy, shipping and return pages. They describe what the software does. They are not legal advice.

## 15. If something goes wrong

The Deploy run on GitHub names the problem at the bottom of its summary page.

| Message or problem | What to do |
| --- | --- |
| Add the repository secrets | Step 8. The names must match exactly. |
| Put the ID of your D1 database | Step 6. |
| Cloudflare also deploys this branch by itself | Step 3, then run the workflow again. |
| Cloudflare did not allow access | The token needs both permissions from step 8, and the Account ID must belong to the same account. |
| There is no Pages project named "iotclub" | Step 2. |
| **Apply database migrations** fails | The failed migration is undone and the site is not deployed. Open the step to read the message. |
| **Deploy to Cloudflare Pages** fails and names R2 or a bucket | Step 5. The name must be exactly `iotclub-storage`. |
| "This shop is not set up yet" on the site | `SESSION_SECRET` is missing, or it was added after the last deployment. Do steps 7 and 9. |
| "New accounts and password recovery are unavailable" | Step 12. If the panel says that the key is missing, do steps 7 and 9. |
| The setup page says the token is not correct | Copy it from your password manager again. If you changed it in Cloudflare, deploy again. After five attempts, wait an hour. |
| "Saved identity details cannot be opened" | `SESSION_SECRET` was changed. Put the old value back and deploy again. |
| A red mark "Cloudflare Pages" on a commit | Cloudflare still builds by itself. Do step 3. |

## Later

**Your own domain.** In the Pages project, open **Custom domains** and select **Set up a custom domain**. The site needs no other change. The `pages.dev` address keeps working. To send its visitors to your domain, use [a Cloudflare redirect](https://developers.cloudflare.com/pages/how-to/redirect-to-custom-domain/).

**Undo a release.** In the Pages project, open **Deployments**, find the last good one, and in its menu select **Rollback to this deployment**. The database is not rolled back with it. Cloudflare keeps a history of the database for 7 days on the free plan and 30 days on a paid plan, but documents restoring it only for its command line tool.

**Paid Workers plan.** The free plan allows very little processing time per request, so passwords use a lighter protection there (Argon2id with 4 MiB). On a paid plan, change `PASSWORD_HASH_PROFILE` in `wrangler.toml` to `"standard"` (19 MiB, as OWASP recommends). Existing passwords are upgraded when people sign in.
