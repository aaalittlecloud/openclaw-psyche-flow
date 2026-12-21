// Remove stale JS under dist/ without deleting the whole directory at once.
// A JS file is removed only when its matching TS source no longer exists; tsc
// overwrites the rest on build. Non-JS files in dist/ are left untouched.
import { existsSync, readdirSync, rmSync, statSync } from "node:fs";
import { fileURLToPath } from "node:url";
import path from "node:path";

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), "..");
const outDir = path.join(root, "dist");
if (!existsSync(outDir)) process.exit(0);

function walk(dir, out = []) {
  for (const name of readdirSync(dir)) {
    const full = path.join(dir, name);
    if (statSync(full).isDirectory()) walk(full, out);
    else out.push(full);
  }
  return out;
}

for (const file of walk(outDir)) {
  if (!file.endsWith(".js")) continue;
  const rel = path.relative(outDir, file).replace(/\.js$/, ".ts");
  const src = path.join(root, rel);
  if (!existsSync(src)) rmSync(file, { force: true });
}

// Prune directories that became empty. Never removes a non-empty directory.
function pruneEmpty(dir) {
  for (const name of readdirSync(dir)) {
    const full = path.join(dir, name);
    if (statSync(full).isDirectory()) pruneEmpty(full);
  }
  if (readdirSync(dir).length === 0) rmSync(dir, { force: true });
}
pruneEmpty(outDir);
