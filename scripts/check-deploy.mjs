// Runs in GitHub Actions before anything is changed on Cloudflare. It turns a setup
// mistake into an instruction, and makes sure that only this workflow deploys the live site.
import { readFileSync } from "node:fs";

const toml = readFileSync("wrangler.toml", "utf8");
const value = (key) => new RegExp(`^${key}\\s*=\\s*"(.*)"`, "m").exec(toml)?.[1] ?? "";
const [project, database, databaseId] = ["name", "database_name", "database_id"].map(value);
const { CLOUDFLARE_API_TOKEN: token = "", CLOUDFLARE_ACCOUNT_ID: account = "" } = process.env;

const stop = (message) => { console.log(`::error title=Deployment stopped::${message}`); process.exit(1); };
const warn = (message) => console.log(`::warning title=Check this::${message}`);

if (!token || !account) stop("Add the repository secrets CLOUDFLARE_API_TOKEN and CLOUDFLARE_ACCOUNT_ID on GitHub (Settings, Secrets and variables, Actions). See docs/DEPLOYMENT.md, step 8.");
if (!/^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/.test(databaseId) || /^[0-]+$/.test(databaseId)) stop(`Put the ID of your D1 database "${database}" into database_id in wrangler.toml. See docs/DEPLOYMENT.md, step 6.`);

async function read(path, what, missing) {
  const res = await fetch(`https://api.cloudflare.com/client/v4/accounts/${account}/${path}`, { headers: { authorization: `Bearer ${token}` } }).catch(() => stop("Cloudflare could not be reached. Run this workflow again."));
  if (res.ok) return (await res.json()).result;
  if (res.status === 404) stop(missing);
  if (res.status >= 500 || res.status === 429) stop(`Cloudflare answered with an error (${res.status}). Run this workflow again.`);
  return stop(`Cloudflare did not allow access to ${what} (${res.status}). Check CLOUDFLARE_ACCOUNT_ID, and that the API token has the permissions Cloudflare Pages: Edit and D1: Edit. See docs/DEPLOYMENT.md, step 8.`);
}

const pages = await read(`pages/projects/${project}`, "the Pages project", `There is no Pages project named "${project}" in this Cloudflare account. See docs/DEPLOYMENT.md, step 2.`);
await read(`d1/database/${databaseId}`, "the D1 database", "database_id in wrangler.toml does not belong to a D1 database in this Cloudflare account. See docs/DEPLOYMENT.md, step 6.");

// A Git build by Cloudflare would go live without waiting for the migrations.
const git = pages.source?.config;
const branch = "On Cloudflare, open the Pages project, then Settings, Build, Branch control.";
if (git && git.production_deployments_enabled !== false) stop(`Cloudflare also deploys this branch by itself, before the database is ready. ${branch} Turn off automatic production deployments, then run this workflow again.`);
if (git && git.preview_deployment_setting !== "none") warn(`Cloudflare builds other branches too, and those previews use the live database. ${branch} Set Preview branch to None.`);

const secrets = pages.deployment_configs?.production?.env_vars ?? {};
for (const name of ["SESSION_SECRET", "BREVO_API_KEY"]) if (!secrets[name]) warn(`The secret ${name} is not set in the Pages project. The site opens without it, but it is not complete. See docs/DEPLOYMENT.md, step 7.`);

console.log(`Ready to deploy "${project}" with the database "${database}".`);
