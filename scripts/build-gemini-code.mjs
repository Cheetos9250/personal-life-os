// Bundles the app's source code into src/gemini-code.json so Gemini can read it through the Life OS Worker
// (GET /gemini/code, read-only token). The repo is private, so the Google Apps Script cannot read GitHub directly.
// Run by the deploy workflow right before `wrangler deploy`. The committed file is an empty placeholder: don't commit
// a built one. Usage: node scripts/build-gemini-code.mjs [out]
import { execSync } from "node:child_process";
import { readFileSync, writeFileSync } from "node:fs";
import { pathToFileURL } from "node:url";

export const INCLUDE = /^(public\/[^/]+\.(html|js|css|json|svg)|src\/.+\.js|migrations\/[^/]+\.sql|wrangler\.toml|package\.json|\.github\/workflows\/[^/]+\.yml|tools\/[^/]+\/[^/]+\.gs|README\.md|docs\/.+\.md|test\/[^/]+\.js|scripts\/[^/]+\.(mjs|js|py))$/;
const SKIP = /^src\/gemini-code\.json$/;

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const out = process.argv[2] || "src/gemini-code.json";
  const paths = execSync("git ls-files", { encoding: "utf8" }).split("\n").filter((p) => INCLUDE.test(p) && !SKIP.test(p)).sort();
  const files = paths.map((path) => ({ path, text: readFileSync(path, "utf8") }));
  const sha = execSync("git rev-parse HEAD", { encoding: "utf8" }).trim();
  writeFileSync(out, JSON.stringify({ sha, built: new Date().toISOString(), files }));
  console.log(`gemini code bundle: ${files.length} files, ${files.reduce((n, f) => n + f.text.length, 0)} characters → ${out}`);
}
