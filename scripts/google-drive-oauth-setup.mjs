// scripts/google-drive-oauth-setup.mjs
// One-time interactive helper to mint GOOGLE_OAUTH_REFRESH_TOKEN for a personal Google Drive account
// and save GOOGLE_OAUTH_CLIENT_ID / GOOGLE_OAUTH_CLIENT_SECRET / GOOGLE_OAUTH_REFRESH_TOKEN into .env.
//
// Usage:
//   node scripts/google-drive-oauth-setup.mjs --client-id=<ID> --client-secret=<SECRET>
//   (or download Desktop OAuth JSON to C:\Users\Sherif\Downloads\client_secret_*.json and pass --json=<PATH>)

import http from 'http';
import fs from 'fs';
import path from 'path';
import { uploadBufferToGoogleDrive, loadLocalDotEnv } from '../api/_lib/googleDrive.js';

const PORT = 53682;
const REDIRECT_URI = `http://127.0.0.1:${PORT}/oauth2callback`;
const SCOPE = 'https://www.googleapis.com/auth/drive.file';

function parseArgs(argv) {
  const out = {};
  for (const arg of argv) {
    if (arg.startsWith('--client-id=')) out.clientId = arg.slice('--client-id='.length).trim();
    else if (arg.startsWith('--client-secret=')) out.clientSecret = arg.slice('--client-secret='.length).trim();
    else if (arg.startsWith('--json=')) out.jsonPath = arg.slice('--json='.length).trim();
  }
  return out;
}

function upsertEnvKeys(updates) {
  const envPath = path.join(process.cwd(), '.env');
  const existing = fs.existsSync(envPath) ? fs.readFileSync(envPath, 'utf8').split(/\r?\n/) : [];
  const updateKeys = new Set(Object.keys(updates));
  const filtered = existing.filter((line) => {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith('#')) return true;
    const key = trimmed.split('=')[0].trim();
    return !updateKeys.has(key);
  });
  for (const [k, v] of Object.entries(updates)) {
    filtered.push(`${k}=${v}`);
  }
  fs.writeFileSync(envPath, filtered.join('\n').replace(/\n+$/, '\n'), 'utf8');
}

async function main() {
  loadLocalDotEnv();
  const args = parseArgs(process.argv.slice(2));
  let clientId = args.clientId || process.env.GOOGLE_OAUTH_CLIENT_ID || '';
  let clientSecret = args.clientSecret || process.env.GOOGLE_OAUTH_CLIENT_SECRET || '';

  if (args.jsonPath) {
    const parsed = JSON.parse(fs.readFileSync(args.jsonPath, 'utf8'));
    const cfg = parsed.installed || parsed.web || parsed;
    clientId = cfg.client_id || clientId;
    clientSecret = cfg.client_secret || clientSecret;
  }

  if (!clientId || !clientSecret) {
    console.error(
      'Missing OAuth client credentials. Pass --client-id=... --client-secret=... or --json=<client_secret.json>'
    );
    process.exit(1);
  }

  const authUrl = new URL('https://accounts.google.com/o/oauth2/v2/auth');
  authUrl.searchParams.set('client_id', clientId);
  authUrl.searchParams.set('redirect_uri', REDIRECT_URI);
  authUrl.searchParams.set('response_type', 'code');
  authUrl.searchParams.set('scope', SCOPE);
  authUrl.searchParams.set('access_type', 'offline');
  authUrl.searchParams.set('prompt', 'consent');

  console.log('\nOpen this URL in your browser and approve access for your Google Drive account:\n');
  console.log(authUrl.toString());
  console.log(`\nWaiting for callback on ${REDIRECT_URI} ...\n`);

  const code = await new Promise((resolve, reject) => {
    const server = http.createServer((req, res) => {
      const reqUrl = new URL(req.url || '/', `http://127.0.0.1:${PORT}`);
      if (reqUrl.pathname !== '/oauth2callback') {
        res.statusCode = 404;
        return res.end('Not found');
      }
      const errParam = reqUrl.searchParams.get('error');
      const authCode = reqUrl.searchParams.get('code');
      if (errParam || !authCode) {
        res.statusCode = 400;
        res.end(`OAuth failed: ${errParam || 'missing code'}`);
        server.close();
        return reject(new Error(errParam || 'missing code'));
      }
      res.setHeader('Content-Type', 'text/html; charset=utf-8');
      res.end('<h2>Google Drive OAuth authorized cleanly. You may close this window.</h2>');
      server.close();
      resolve(authCode);
    });
    server.listen(PORT, '127.0.0.1');
  });

  const tokenRes = await fetch('https://oauth2.googleapis.com/token', {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({
      code,
      client_id: clientId,
      client_secret: clientSecret,
      redirect_uri: REDIRECT_URI,
      grant_type: 'authorization_code',
    }),
  });
  const tokenData = await tokenRes.json();
  if (!tokenRes.ok || !tokenData.refresh_token) {
    throw new Error(`Failed obtaining refresh_token: ${JSON.stringify(tokenData)}`);
  }

  upsertEnvKeys({
    GOOGLE_OAUTH_CLIENT_ID: clientId,
    GOOGLE_OAUTH_CLIENT_SECRET: clientSecret,
    GOOGLE_OAUTH_REFRESH_TOKEN: tokenData.refresh_token,
  });

  console.log('Saved GOOGLE_OAUTH_CLIENT_ID, GOOGLE_OAUTH_CLIENT_SECRET, GOOGLE_OAUTH_REFRESH_TOKEN to .env');

  // Immediately run a real PDF probe into the configured folder
  const probe = await uploadBufferToGoogleDrive(
    {
      buffer: Buffer.from('%PDF-1.4\n1 0 obj<<>>endobj\ntrailer<<>>\n%%EOF\n', 'utf8'),
      fileName: `ftts_oauth_probe_${Date.now()}.pdf`,
      mimeType: 'application/pdf',
    },
    {
      env: {
        ...process.env,
        GOOGLE_OAUTH_CLIENT_ID: clientId,
        GOOGLE_OAUTH_CLIENT_SECRET: clientSecret,
        GOOGLE_OAUTH_REFRESH_TOKEN: tokenData.refresh_token,
      },
    }
  );
  console.log('Live Drive Upload Test Result:', JSON.stringify(probe, null, 2));
}

main().catch((err) => {
  console.error('Setup failed:', err.message || err);
  process.exit(1);
});
