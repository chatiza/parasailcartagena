#!/usr/bin/env node
import { readFileSync, readdirSync, existsSync, appendFileSync } from "node:fs";
import { join } from "node:path";

const dir = process.argv[2] ?? "supabase/migrations";

if (!existsSync(dir)) {
  console.log(`No migrations directory found at ${dir}`);
  process.exit(0);
}

const files = readdirSync(dir)
  .filter((f) => f.endsWith(".sql"))
  .sort();

const CREATE_RE = /create\s+table\s+(?:if\s+not\s+exists\s+)?([a-zA-Z0-9_."]+)/gi;
const RLS_RE =
  /alter\s+table\s+(?:if\s+exists\s+)?(?:only\s+)?([a-zA-Z0-9_."]+)\s+enable\s+row\s+level\s+security/gi;

const normalize = (raw) => raw.replace(/"/g, "").trim().toLowerCase();

const tables = new Map();

for (const file of files) {
  const sql = readFileSync(join(dir, file), "utf8");
  for (const match of sql.matchAll(CREATE_RE)) {
    const name = normalize(match[1]);
    if (!tables.has(name)) tables.set(name, { file, rls: false });
  }
}

for (const file of files) {
  const sql = readFileSync(join(dir, file), "utf8");
  for (const match of sql.matchAll(RLS_RE)) {
    const entry = tables.get(normalize(match[1]));
    if (entry) entry.rls = true;
  }
}

const missing = [...tables.entries()]
  .filter(([, value]) => !value.rls)
  .map(([name, value]) => ({ name, file: value.file }));

const lines = ["## Supabase RLS audit", ""];

if (tables.size === 0) {
  lines.push("No `CREATE TABLE` statements found.");
} else {
  lines.push(
    `Tables found: **${tables.size}** — without an explicit \`ENABLE ROW LEVEL SECURITY\`: **${missing.length}**`,
  );
  lines.push("");
  if (missing.length > 0) {
    lines.push("| Table | First migration |");
    lines.push("| --- | --- |");
    for (const item of missing) {
      lines.push(`| \`${item.name}\` | \`${item.file}\` |`);
    }
    lines.push("");
    lines.push(
      "> Revisar cada tabla: si se accede con la anon key de Supabase y no tiene RLS, podría quedar legible/escribible públicamente.",
    );
  } else {
    lines.push("Todas las tablas creadas habilitan RLS explícitamente.");
  }
}

const report = lines.join("\n");
console.log(report);

const summaryPath = process.env.GITHUB_STEP_SUMMARY;
if (summaryPath) appendFileSync(summaryPath, report + "\n");
