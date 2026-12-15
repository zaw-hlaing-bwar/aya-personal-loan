// Lists interface texts passed to t('...') that have no Myanmar translation in src/lib/my.ts.
// Run: node scripts/check-i18n.mjs  (exit code 1 when something is missing)
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join } from 'node:path';

const root = new URL('../src/', import.meta.url).pathname;
const files = [];
(function walk(d) {
  for (const f of readdirSync(d)) {
    const p = join(d, f);
    if (statSync(p).isDirectory()) walk(p);
    else if (p.endsWith('.tsx')) files.push(p);
  }
})(root);

const dict = readFileSync(join(root, 'lib/my.ts'), 'utf8');
const keys = new Set();
for (const m of dict.matchAll(/^\s*(?:'((?:[^'\\]|\\.)*)'|([A-Za-z][\w]*))\s*:/gm)) keys.add(m[1] ?? m[2]);

const missing = new Map();
for (const f of files) {
  const s = readFileSync(f, 'utf8');
  const used = [...s.matchAll(/\bt\('((?:[^'\\]|\\.)*)'/g)].map((m) => m[1]);
  if (f.endsWith('Layout.tsx')) used.push(...[...s.matchAll(/link\('[^']*', '([^']*)'\)/g)].map((m) => m[1]));
  for (const k of used) if (!keys.has(k)) missing.set(k, f.replace(root, ''));
}
if (missing.size) {
  console.log(`${missing.size} text(s) without a Myanmar translation:`);
  for (const [k, f] of missing) console.log(`  ${f}: ${k}`);
  process.exit(1);
}
console.log(`All ${keys.size} translations present for the texts in use.`);
