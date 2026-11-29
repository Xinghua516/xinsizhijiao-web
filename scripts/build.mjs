import { createHash } from 'node:crypto';
import { cp, mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import { generateRuntimeData } from './generate-runtime.mjs';

await generateRuntimeData();
await rm(new URL('../dist/', import.meta.url), { recursive: true, force: true });
await mkdir(new URL('../dist/', import.meta.url), { recursive: true });
await cp(new URL('../public/', import.meta.url), new URL('../dist/', import.meta.url), { recursive: true });
const indexUrl = new URL('../dist/index.html', import.meta.url);
let html = await readFile(indexUrl, 'utf8');
let versioned = 0;
for (const [full, attr, relative] of html.matchAll(/(src|href)="(assets\/[^"?]+)"/g)) {
  const content = await readFile(new URL(`../dist/${relative}`, import.meta.url));
  const version = createHash('sha256').update(content).digest('hex').slice(0, 10);
  html = html.replace(full, `${attr}="${relative}?v=${version}"`);
  versioned += 1;
}
await writeFile(indexUrl, html);
await writeFile(new URL('../dist/.nojekyll', import.meta.url), '');
console.log(`部署产物已生成：dist/（静态资源版本化 ${versioned} 项）`);
