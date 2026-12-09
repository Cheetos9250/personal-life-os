// Fails when a tracked file holds something that looks like a real secret or private address.
// Test files use obviously fake values (me@example.com, "s".repeat(40)) and never match these patterns.
import { execSync } from "node:child_process";
import { readFileSync } from "node:fs";
const RULES = [
  ["Notion token", /\b(secret_|ntn_)[A-Za-z0-9]{40,}\b/],
  ["Anthropic key", /\bsk-ant-[A-Za-z0-9_-]{20,}/],
  ["OpenAI key", /\bsk-(proj-)?[A-Za-z0-9]{32,}/],
  ["Google API key", /\bAIza[0-9A-Za-z_-]{35}\b/],
  ["Telegram bot token", /\b\d{8,10}:AA[A-Za-z0-9_-]{30,}\b/],
  ["GitHub token", /\b(ghp_|gho_|github_pat_)[A-Za-z0-9_]{30,}/],
  ["Cloudflare API token", /\bCLOUDFLARE_API_TOKEN\s*[:=]\s*["']?[A-Za-z0-9_-]{30,}/],
  ["Private key", /-----BEGIN [A-Z ]*PRIVATE KEY-----/],
  ["Personal email", /\b[A-Za-z0-9._%+-]+@(gmail\.com|hotmail\.com|outlook\.com|icloud\.com|lamduan\.mfu\.ac\.th)\b/i],
];
const files = execSync("git ls-files", { encoding: "utf8" }).split("\n").filter((f) => f && !/\.(png|jpg|jpeg|gif|ico|webp|woff2?)$/i.test(f) && f !== "package-lock.json");
const hits = [];
for (const f of files) {
  let text; try { text = readFileSync(f, "utf8"); } catch { continue; }
  text.split("\n").forEach((line, i) => { for (const [name, re] of RULES) if (re.test(line)) hits.push(`${f}:${i + 1}  ${name}`); });
}
if (hits.length) { console.error("Possible secrets or private data (values not printed):\n" + hits.join("\n")); process.exit(1); }
console.log(`secret scan: ${files.length} files clean`);
