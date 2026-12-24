import { readdirSync, readFileSync } from "node:fs";
import { DatabaseSync } from "node:sqlite";

// Replays every migration on an empty SQLite database and enforces the repository
// rules: sequential numbering, and nothing that the D1 Console could split wrongly
// when a file is pasted there (comments, or a semicolon inside a text value).
const dir = new URL("../migrations/", import.meta.url);
const files = readdirSync(dir).filter((f) => f.endsWith(".sql")).sort();
const problems = [];

/** Removes string literals so quoted dashes or slashes are not mistaken for comments. */
const stripStrings = (sql) => sql.replace(/'(?:[^']|'')*'/g, "''");

files.forEach((file, i) => {
  if (!file.startsWith(String(i + 1).padStart(4, "0") + "_")) problems.push(`${file}: numbering is not sequential`);
  const sql = readFileSync(new URL(file, dir), "utf8");
  const bare = stripStrings(sql);
  if (/--|\/\*|\*\//.test(bare)) problems.push(`${file}: contains an SQL comment`);
  if (sql.split(";").length !== bare.split(";").length) problems.push(`${file}: contains a semicolon inside a text value`);
});

const db = new DatabaseSync(":memory:");
db.exec("PRAGMA foreign_keys = ON");
for (const file of files) {
  try {
    db.exec(readFileSync(new URL(file, dir), "utf8"));
  } catch (err) {
    problems.push(`${file}: ${err.message}`);
  }
}
const broken = db.prepare("PRAGMA foreign_key_check").all();
if (broken.length) problems.push(`foreign_key_check reported ${broken.length} violation(s)`);

if (problems.length) {
  console.error(problems.join("\n"));
  process.exit(1);
}
const { n } = db.prepare("SELECT COUNT(*) n FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%'").get();
console.log(`${files.length} migrations applied cleanly, ${n} tables, no SQL comments.`);
