/**
 * Construye el panel de reservas (panel/) y copia su salida a public/ para que esta web lo sirva en el mismo proyecto
 * de Vercel: /admin, /cot/…, /reseña, etc. La API del panel ya entra por src/app/api/* (ver panel/README.md).
 *
 *   node scripts/panel-build.mjs              construye el panel y copia
 *   node scripts/panel-build.mjs --skip-build solo copia (panel/dist ya construido)
 *
 * Lo copiado no va al repositorio (.gitignore). Nunca pisa un archivo de la web: si alguno choca, el build se detiene.
 */
import { execSync } from "node:child_process";
import { copyFileSync, mkdirSync, readFileSync, readdirSync, rmSync } from "node:fs";
import { dirname, join, relative, sep } from "node:path";

const root = process.cwd();
const dist = join(root, "panel", "dist");
const pub = join(root, "public");
// La web ya tiene los suyos: src/app/favicon.ico y src/app/robots.ts (que también cierra las rutas del panel).
const SKIP = new Set(["favicon.ico", "robots.txt"]);
// Carpetas que solo usa el panel: se vacían antes de copiar para no acumular archivos viejos.
const OWNED_DIRS = ["assets", "photos"];

const fail = (msg) => {
  console.error(`\n[panel] ${msg}\n`);
  process.exit(1);
};

// 1) Vercel solo lee el vercel.json de la raíz: sus tareas programadas deben ser las del panel.
const crons = (file) => JSON.stringify(JSON.parse(readFileSync(join(root, file), "utf8")).crons ?? []);
if (crons("vercel.json") !== crons("panel/vercel.json")) {
  fail('Las tareas programadas ("crons") de vercel.json y panel/vercel.json no coinciden. Copia las del panel a la raíz.');
}

// 2) Construir el panel (tipos de la app y de la API + Vite).
if (!process.argv.includes("--skip-build")) {
  execSync("npm run build", { cwd: join(root, "panel"), stdio: "inherit" });
}

// 3) Archivos de la web en el repositorio (si hay git): ninguno puede ser reemplazado por el panel.
let tracked = null;
try {
  tracked = new Set(execSync("git ls-files public", { cwd: root, encoding: "utf8" }).split("\n").filter(Boolean));
} catch {
  // En Vercel puede no haber historial de git: la revisión ya se hizo al construir en local.
}

const files = [];
const walk = (dir) => {
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const full = join(dir, entry.name);
    if (entry.isDirectory()) walk(full);
    else files.push(relative(dist, full).split(sep).join("/"));
  }
};
try {
  walk(dist);
} catch {
  fail("No existe panel/dist: corre primero el build del panel.");
}

const toCopy = files.filter((f) => !SKIP.has(f));
if (tracked) {
  const clash = toCopy.filter((f) => tracked.has(`public/${f}`));
  const owned = [...tracked].filter((f) => OWNED_DIRS.some((d) => f.startsWith(`public/${d}/`)));
  if (clash.length > 0) fail(`El panel pisaría archivos de la web: ${clash.join(", ")}`);
  if (owned.length > 0) fail(`public/${OWNED_DIRS.join(", public/")} es del panel, pero la web tiene ahí: ${owned.join(", ")}`);
}

for (const d of OWNED_DIRS) rmSync(join(pub, d), { recursive: true, force: true });
for (const f of toCopy) {
  const dest = join(pub, f);
  mkdirSync(dirname(dest), { recursive: true });
  copyFileSync(join(dist, f), dest);
}

// 4) Lo copiado no se sube al repositorio: avisa si falta en .gitignore.
if (tracked) {
  try {
    const out = execSync("git status --porcelain --untracked-files=all public", { cwd: root, encoding: "utf8" });
    const leaked = toCopy.filter((f) => out.includes(`public/${f}`));
    if (leaked.length > 0) console.warn(`[panel] Falta en .gitignore: ${leaked.map((f) => `public/${f}`).join(", ")}`);
  } catch {
    // Sin git no hay nada que revisar.
  }
}

console.log(`[panel] ${toCopy.length} archivos del panel copiados a public/`);
