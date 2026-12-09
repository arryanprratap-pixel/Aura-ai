import fs from 'node:fs';
import path from 'node:path';
import { build } from 'esbuild';

const outDir = path.resolve(process.cwd(), 'api');
fs.mkdirSync(outDir, { recursive: true });
const staleMjs = path.join(outDir, 'index.mjs');
if (fs.existsSync(staleMjs)) {
  fs.unlinkSync(staleMjs);
}

await build({
  entryPoints: [path.resolve(process.cwd(), 'server/vercelHandler.ts')],
  bundle: true,
  platform: 'node',
  target: 'node20',
  format: 'esm',
  packages: 'external',
  outfile: path.join(outDir, 'index.js'),
  logLevel: 'info',
});
