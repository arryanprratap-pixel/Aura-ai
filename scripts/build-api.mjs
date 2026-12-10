import fs from 'node:fs';
import path from 'node:path';
import { build } from 'esbuild';

const outDir = path.resolve(process.cwd(), 'api');
fs.mkdirSync(outDir, { recursive: true });
const staleMjs = path.join(outDir, 'index.mjs');
if (fs.existsSync(staleMjs)) {
  fs.unlinkSync(staleMjs);
}

fs.writeFileSync(
  path.join(outDir, 'package.json'),
  JSON.stringify({ type: 'commonjs' }, null, 2) + '\n',
  'utf-8'
);

await build({
  entryPoints: [path.resolve(process.cwd(), 'server/vercelHandler.ts')],
  bundle: true,
  platform: 'node',
  target: 'node20',
  format: 'cjs',
  outfile: path.join(outDir, 'index.js'),
  logLevel: 'info',
});
