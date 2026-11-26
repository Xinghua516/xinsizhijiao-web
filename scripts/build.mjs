import { cp, mkdir, rm, writeFile } from 'node:fs/promises';
import { generateRuntimeData } from './generate-runtime.mjs';

await generateRuntimeData();
await rm(new URL('../dist/', import.meta.url), { recursive: true, force: true });
await mkdir(new URL('../dist/', import.meta.url), { recursive: true });
await cp(new URL('../public/', import.meta.url), new URL('../dist/', import.meta.url), { recursive: true });
await writeFile(new URL('../dist/.nojekyll', import.meta.url), '');
console.log('部署产物已生成：dist/（仅包含 public/ 静态资源）');
