// Builds dist/ (the website, also bundled into the Windows app) and the bot module.
//   node tools/build.mjs
import { build } from 'esbuild';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const at = (...p) => path.join(root, ...p);
const out = at('dist', 'site');
const version = process.env.BUILD_NUMBER || 'dev';
fs.rmSync(at('dist'), { recursive: true, force: true });
fs.mkdirSync(out, { recursive: true });
fs.writeFileSync(at('dist/package.json'), '{ "type": "commonjs" }\n');  // the bot is CommonJS; only matters for the tests here

if (fs.existsSync(at('site/js/app.js'))) {
  await build({
    entryPoints: { app: at('site/js/app.js'), 'reader-worker': at('site/js/reader-worker.js'), 'generate-worker': at('site/js/generate-worker.js') }, outdir: path.join(out, 'js'),
    bundle: true, format: 'esm', minify: true, sourcemap: false, target: 'es2022', legalComments: 'linked',
    external: ['node:*'], define: { __BUILD__: JSON.stringify(version) },
  });
  await build({ entryPoints: [at('site/style.css')], outfile: path.join(out, 'style.css'), bundle: true, minify: true, loader: { '.woff2': 'file', '.woff': 'file' }, assetNames: 'fonts/[name]' });
  for (const folder of ['img', 'reader']) fs.cpSync(at('site', folder), path.join(out, folder), { recursive: true });
  const python = path.join(out, 'python');
  fs.mkdirSync(python);
  for (const file of ['pyodide.mjs', 'pyodide.asm.js', 'pyodide.asm.wasm', 'python_stdlib.zip', 'pyodide-lock.json']) fs.copyFileSync(at('node_modules/pyodide', file), path.join(python, file));
  // A new address for each build, so nobody is left with half-old files from their cache.
  const html = fs.readFileSync(at('site/index.html'), 'utf8').replaceAll('__BUILD__', version);
  fs.writeFileSync(path.join(out, 'index.html'), html);
  for (const file of ['CNAME', 'credits.html']) if (fs.existsSync(at('site', file))) fs.copyFileSync(at('site', file), path.join(out, file));
}

const bot = at('dist', 'bot-module', 'modules', 'yaml-rooms');
await build({ entryPoints: [at('server/index.src.js')], outfile: path.join(bot, 'index.js'), bundle: true, platform: 'node', format: 'cjs', target: 'node20', external: ['bufferutil', 'utf-8-validate'], banner: { js: '// Built from server/ in benpaq/yaml-creator. Change it there, not here. Includes "ws" (MIT License).' } });
console.log('built', version);
