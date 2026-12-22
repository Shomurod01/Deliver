/* Builds the public demo into dist/: the same app, switched to sample data
   and without the address of the real database. */
import { cp, mkdir, readFile, writeFile } from 'node:fs/promises';

const swaps = [
  [/data-mode="live"/, 'data-mode="demo"'],
  [/(const SUPABASE_URL\s*=\s*)'[^']*'/, "$1''"],
  [/(const SUPABASE_ANON_KEY\s*=\s*)'[^']*'/, "$1''"],
];

let html = await readFile(new URL('index.html', import.meta.url), 'utf8');
for (const [pattern, replacement] of swaps) {
  if (!pattern.test(html)) throw new Error(`index.html no longer contains ${pattern}`);
  html = html.replace(pattern, replacement);
}
if (html.includes('.supabase.co')) throw new Error('The demo must not know the real database');

const dist = new URL('dist/', import.meta.url);
await mkdir(dist, { recursive: true });
await writeFile(new URL('index.html', dist), html);
await cp(new URL('demo.js', import.meta.url), new URL('demo.js', dist));
