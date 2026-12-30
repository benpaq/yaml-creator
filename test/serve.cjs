// Test stand-in for the bot: serves dist/site and the rooms module on one port.
const http = require('http'), fs = require('fs'), path = require('path'), os = require('os');
const port = +process.argv[2] || 8123, root = path.join(__dirname, '..', 'dist', 'site');
process.env.YAML_SITE = `http://localhost:${port}`;
const TYPES = { '.html': 'text/html', '.js': 'text/javascript', '.mjs': 'text/javascript', '.css': 'text/css', '.json': 'application/json', '.wasm': 'application/wasm', '.png': 'image/png', '.woff2': 'font/woff2', '.zip': 'application/zip' };
const mod = require('../dist/bot-module/modules/yaml-rooms/index.js');
mod.init({ dataDir: fs.mkdtempSync(path.join(os.tmpdir(), 'yr-')) }).then(() => http.createServer((q, s) => {
  let f = path.join(root, decodeURIComponent(q.url.split('?')[0])); if (f.endsWith('/')) f += 'index.html';
  fs.readFile(f, (e, d) => { s.writeHead(e ? 404 : 200, { 'Content-Type': TYPES[path.extname(f)] || 'application/octet-stream' }); s.end(d); });
}).listen(port, () => console.log('up')));
