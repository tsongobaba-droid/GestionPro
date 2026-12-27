/**
 * Mode aperçu : npm run preview, puis http://localhost:8090/?as=owner (ou buyer, depot, expired, none).
 * L'application réelle avec un faux serveur local (preview/supabase.ts) : aucun compte, aucune vraie donnée.
 * Le relais ajoute les en-têtes exigés par la base locale (SQLite) dans un navigateur.
 */
import { spawn } from 'node:child_process';
import { createServer, request } from 'node:http';

const EXPO = 8091;
spawn(`npx expo start --web --port ${EXPO}`, { stdio: ['ignore', 'inherit', 'inherit'], shell: true, cwd: `${import.meta.dirname}/..`, env: { ...process.env, CACAO_PREVIEW: '1', BROWSER: 'none' } });
createServer((req, res) => {
  const out = request({ host: '127.0.0.1', port: EXPO, path: req.url, method: req.method, headers: { ...req.headers, host: `localhost:${EXPO}` } }, (r) => {
    res.writeHead(r.statusCode ?? 502, { ...r.headers, 'cross-origin-embedder-policy': 'credentialless', 'cross-origin-opener-policy': 'same-origin', 'cross-origin-resource-policy': 'same-origin' });
    r.pipe(res);
  });
  out.on('error', () => { res.writeHead(503, { 'content-type': 'text/plain; charset=utf-8', refresh: '3' }); res.end('Aperçu en préparation…'); });
  req.pipe(out);
}).listen(8090, '127.0.0.1');
