// api/_lib/googleDrive.js
// Server-side Google Drive upload helper (Vercel Serverless, Express, and Vite Dev Middleware).
// Supports:
//   1. OAuth2 Refresh Token (works on consumer My Drive and Workspace drives)
//   2. Service Account RS256 JWT (works on Workspace Shared Drives or with Domain-Wide Delegation `sub`)

import crypto from 'crypto';
import fs from 'fs';
import path from 'path';

export const DEFAULT_GOOGLE_DRIVE_FOLDER_ID = '1WB6Pms2_p2d29NwIDes8xMX5qSze3TBt';
const GOOGLE_TOKEN_URI = 'https://oauth2.googleapis.com/token';
const GOOGLE_DRIVE_UPLOAD_URL =
  'https://www.googleapis.com/upload/drive/v3/files?uploadType=multipart&supportsAllDrives=true&fields=id,name,mimeType,webViewLink,webContentLink,parents';
const GOOGLE_DRIVE_FILES_URL = 'https://www.googleapis.com/drive/v3/files';

/**
 * Loads missing environment variables from local `.env` / `.env.local` in Node dev servers
 * without overwriting already-populated process.env values (e.g. Vercel / CI).
 */
export function loadLocalDotEnv(cwd = process.cwd(), targetEnv = process.env) {
  for (const fileName of ['.env.local', '.env']) {
    const fullPath = path.join(cwd, fileName);
    if (!fs.existsSync(fullPath)) continue;
    try {
      const raw = fs.readFileSync(fullPath, 'utf8');
      for (const line of raw.split(/\r?\n/)) {
        const trimmed = line.trim();
        if (!trimmed || trimmed.startsWith('#')) continue;
        const eqIdx = trimmed.indexOf('=');
        if (eqIdx <= 0) continue;
        const key = trimmed.slice(0, eqIdx).trim();
        let val = trimmed.slice(eqIdx + 1).trim();
        if (!key || (targetEnv[key] !== undefined && String(targetEnv[key]).trim() !== '')) {
          continue;
        }
        if (
          (val.startsWith('"') && val.endsWith('"')) ||
          (val.startsWith("'") && val.endsWith("'"))
        ) {
          if (val.startsWith('"')) {
            try {
              val = JSON.parse(val);
            } catch {
              val = val.slice(1, -1).replace(/\\n/g, '\n');
            }
          } else {
            val = val.slice(1, -1);
          }
        }
        targetEnv[key] = val;
      }
    } catch {
      // Ignore unreadable local env file
    }
  }
}

function stripOuterQuotes(raw) {
  let val = String(raw || '').trim();
  if (
    (val.startsWith('"') && val.endsWith('"')) ||
    (val.startsWith("'") && val.endsWith("'"))
  ) {
    val = val.slice(1, -1).trim();
  }
  return val;
}

function pickFirstEnv(env, ...keys) {
  for (const key of keys) {
    const val = stripOuterQuotes(env?.[key]);
    if (val) return val;
  }
  return '';
}

function tryParseServiceAccountJson(raw) {
  const candidate = stripOuterQuotes(raw);
  if (!candidate || !candidate.startsWith('{')) return null;
  try {
    const parsed = JSON.parse(candidate);
    if (parsed && typeof parsed === 'object') {
      return parsed;
    }
  } catch {
    // Ignore invalid JSON
  }
  return null;
}

export function normalizePrivateKey(rawKey) {
  if (!rawKey) return '';
  const maybeJson = tryParseServiceAccountJson(rawKey);
  if (maybeJson?.private_key) {
    return normalizePrivateKey(maybeJson.private_key);
  }
  return stripOuterQuotes(rawKey)
    .replace(/\\\\n/g, '\n')
    .replace(/\\n/g, '\n')
    .replace(/\r/g, '');
}

export function resolveDriveConfig(env = process.env) {
  const folderId =
    pickFirstEnv(
      env,
      'GOOGLE_DRIVE_FOLDER_ID',
      'DRIVE_FOLDER_ID',
      'GDRIVE_FOLDER_ID',
      'VITE_GOOGLE_DRIVE_FOLDER_ID'
    ) || DEFAULT_GOOGLE_DRIVE_FOLDER_ID;

  // Option A1 (Free Personal Gmail, zero 7-day OAuth expiry): Apps Script Web App Bridge
  const appsScriptUrl = pickFirstEnv(
    env,
    'GOOGLE_DRIVE_APPS_SCRIPT_URL',
    'APPS_SCRIPT_URL',
    'GOOGLE_APPS_SCRIPT_URL',
    'VITE_GOOGLE_DRIVE_APPS_SCRIPT_URL'
  );
  const bridgeSecret = pickFirstEnv(
    env,
    'GOOGLE_DRIVE_BRIDGE_SECRET',
    'DRIVE_BRIDGE_SECRET',
    'VITE_GOOGLE_DRIVE_BRIDGE_SECRET'
  );
  if (appsScriptUrl) {
    return {
      mode: 'apps_script',
      folderId,
      appsScriptUrl,
      bridgeSecret: bridgeSecret || undefined,
    };
  }

  // Option B: OAuth2 Refresh Token (owner personal Google Drive)
  const oauthClientId = pickFirstEnv(
    env,
    'GOOGLE_OAUTH_CLIENT_ID',
    'GOOGLE_CLIENT_ID',
    'VITE_GOOGLE_OAUTH_CLIENT_ID'
  );
  const oauthClientSecret = pickFirstEnv(
    env,
    'GOOGLE_OAUTH_CLIENT_SECRET',
    'GOOGLE_CLIENT_SECRET',
    'VITE_GOOGLE_OAUTH_CLIENT_SECRET'
  );
  const oauthRefreshToken = pickFirstEnv(
    env,
    'GOOGLE_OAUTH_REFRESH_TOKEN',
    'GOOGLE_REFRESH_TOKEN',
    'VITE_GOOGLE_OAUTH_REFRESH_TOKEN'
  );
  if (oauthClientId && oauthClientSecret && oauthRefreshToken) {
    return {
      mode: 'oauth_refresh',
      folderId,
      oauthClientId,
      oauthClientSecret,
      oauthRefreshToken,
    };
  }

  // Option A: Service Account JSON string / file / split variables (supporting aliases & full JSON paste)
  let saEmail = pickFirstEnv(
    env,
    'GOOGLE_SERVICE_ACCOUNT_EMAIL',
    'GOOGLE_CLIENT_EMAIL',
    'GCP_SERVICE_ACCOUNT_EMAIL',
    'SERVICE_ACCOUNT_EMAIL',
    'VITE_GOOGLE_SERVICE_ACCOUNT_EMAIL'
  );
  const rawPrivateKeyInput = pickFirstEnv(
    env,
    'GOOGLE_SERVICE_ACCOUNT_PRIVATE_KEY',
    'GOOGLE_PRIVATE_KEY',
    'GCP_PRIVATE_KEY',
    'SERVICE_ACCOUNT_PRIVATE_KEY',
    'VITE_GOOGLE_SERVICE_ACCOUNT_PRIVATE_KEY'
  );
  let saPrivateKey = normalizePrivateKey(rawPrivateKeyInput);
  if (!saEmail && rawPrivateKeyInput) {
    const parsedFromKeyField = tryParseServiceAccountJson(rawPrivateKeyInput);
    if (parsedFromKeyField?.client_email) {
      saEmail = String(parsedFromKeyField.client_email).trim();
    }
  }
  if (!saPrivateKey) {
    const base64Key = pickFirstEnv(
      env,
      'GOOGLE_SERVICE_ACCOUNT_PRIVATE_KEY_BASE64',
      'GOOGLE_PRIVATE_KEY_BASE64'
    );
    if (base64Key) {
      try {
        saPrivateKey = normalizePrivateKey(Buffer.from(base64Key, 'base64').toString('utf8'));
      } catch {
        // Ignore invalid base64
      }
    }
  }
  let tokenUri =
    pickFirstEnv(env, 'GOOGLE_SERVICE_ACCOUNT_TOKEN_URI') || GOOGLE_TOKEN_URI;
  const subject = pickFirstEnv(env, 'GOOGLE_SERVICE_ACCOUNT_SUBJECT');

  const jsonEnvCandidate = pickFirstEnv(
    env,
    'GOOGLE_SERVICE_ACCOUNT_JSON',
    'GOOGLE_SERVICE_ACCOUNT_KEY',
    'GOOGLE_CREDENTIALS_JSON',
    'GOOGLE_DRIVE_CREDENTIALS'
  );
  if ((!saEmail || !saPrivateKey) && jsonEnvCandidate) {
    const parsed = tryParseServiceAccountJson(jsonEnvCandidate);
    if (parsed) {
      saEmail = saEmail || String(parsed.client_email || '').trim();
      saPrivateKey = saPrivateKey || normalizePrivateKey(parsed.private_key);
      tokenUri = String(parsed.token_uri || tokenUri).trim();
    }
  }

  if ((!saEmail || !saPrivateKey) && env.GOOGLE_APPLICATION_CREDENTIALS) {
    try {
      const fileRaw = fs.readFileSync(String(env.GOOGLE_APPLICATION_CREDENTIALS), 'utf8');
      const parsed = JSON.parse(fileRaw);
      saEmail = saEmail || String(parsed.client_email || '').trim();
      saPrivateKey = saPrivateKey || normalizePrivateKey(parsed.private_key);
      tokenUri = String(parsed.token_uri || tokenUri).trim();
    } catch {
      // Ignore unreadable credentials path
    }
  }

  if (saEmail && saPrivateKey) {
    return {
      mode: 'service_account',
      folderId,
      clientEmail: saEmail,
      privateKey: saPrivateKey,
      tokenUri,
      subject: subject || undefined,
    };
  }

  return null;
}

export function inspectDriveEnvDiagnostics(env = process.env) {
  if (env === process.env) {
    loadLocalDotEnv();
  }
  const config = resolveDriveConfig(env);
  const detectedKeys = Object.keys(env || {})
    .filter((k) => /^(GOOGLE|GCP|GDRIVE|DRIVE|APPS_SCRIPT)_/i.test(k) && String(env[k] || '').trim() !== '')
    .sort();
  return {
    configured: Boolean(config),
    mode: config?.mode || null,
    folderId: config?.folderId || pickFirstEnv(env, 'GOOGLE_DRIVE_FOLDER_ID', 'DRIVE_FOLDER_ID') || DEFAULT_GOOGLE_DRIVE_FOLDER_ID,
    vercelEnv: String(env?.VERCEL_ENV || 'local'),
    hasAppsScriptUrl: Boolean(pickFirstEnv(env, 'GOOGLE_DRIVE_APPS_SCRIPT_URL', 'APPS_SCRIPT_URL', 'GOOGLE_APPS_SCRIPT_URL')),
    hasOAuthRefreshToken: Boolean(pickFirstEnv(env, 'GOOGLE_OAUTH_REFRESH_TOKEN', 'GOOGLE_REFRESH_TOKEN')),
    hasServiceAccountEmail: Boolean(pickFirstEnv(env, 'GOOGLE_SERVICE_ACCOUNT_EMAIL', 'GOOGLE_CLIENT_EMAIL', 'GCP_SERVICE_ACCOUNT_EMAIL', 'SERVICE_ACCOUNT_EMAIL')),
    hasServiceAccountPrivateKey: Boolean(
      pickFirstEnv(env, 'GOOGLE_SERVICE_ACCOUNT_PRIVATE_KEY', 'GOOGLE_PRIVATE_KEY', 'GCP_PRIVATE_KEY', 'SERVICE_ACCOUNT_PRIVATE_KEY', 'GOOGLE_SERVICE_ACCOUNT_JSON')
    ),
    detectedKeys,
  };
}

export async function getGoogleAccessToken(config, fetchImpl = fetch) {
  if (!config) {
    const err = new Error(
      'Google Drive credentials are not configured in server environment variables.'
    );
    err.code = 'drive_not_configured';
    err.status = 503;
    throw err;
  }

  if (config.mode === 'oauth_refresh') {
    const res = await fetchImpl(GOOGLE_TOKEN_URI, {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({
        client_id: config.oauthClientId,
        client_secret: config.oauthClientSecret,
        refresh_token: config.oauthRefreshToken,
        grant_type: 'refresh_token',
      }),
    });
    const data = await res.json();
    if (!res.ok || !data.access_token) {
      const err = new Error(
        `Google OAuth token refresh failed: ${data.error_description || data.error || res.status}`
      );
      err.code = data.error || 'oauth_token_error';
      err.status = res.status || 401;
      throw err;
    }
    return data.access_token;
  }

  // Sign RS256 Service Account JWT assertion
  const nowSec = Math.floor(Date.now() / 1000);
  const b64url = (obj) => Buffer.from(JSON.stringify(obj)).toString('base64url');
  const claimSet = {
    iss: config.clientEmail,
    scope: 'https://www.googleapis.com/auth/drive',
    aud: config.tokenUri || GOOGLE_TOKEN_URI,
    iat: nowSec,
    exp: nowSec + 3600,
  };
  if (config.subject) {
    claimSet.sub = config.subject;
  }

  const unsigned = `${b64url({ alg: 'RS256', typ: 'JWT' })}.${b64url(claimSet)}`;
  const signer = crypto.createSign('RSA-SHA256');
  signer.update(unsigned);
  const signature = signer.sign(config.privateKey, 'base64url');
  const assertion = `${unsigned}.${signature}`;

  const tokenRes = await fetchImpl(config.tokenUri || GOOGLE_TOKEN_URI, {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({
      grant_type: 'urn:ietf:params:oauth:grant-type:jwt-bearer',
      assertion,
    }),
  });
  const tokenData = await tokenRes.json();
  if (!tokenRes.ok || !tokenData.access_token) {
    const err = new Error(
      `Google Service Account auth failed: ${tokenData.error_description || tokenData.error || tokenRes.status}`
    );
    err.code = tokenData.error || 'service_account_auth_error';
    err.status = tokenRes.status || 401;
    throw err;
  }

  return tokenData.access_token;
}

export function buildDriveUrls(fileId, webViewLink, webContentLink) {
  const safeView = webViewLink || `https://drive.google.com/file/d/${fileId}/view?usp=drivesdk`;
  const safeDownload = webContentLink || `https://drive.google.com/uc?export=download&id=${fileId}`;
  const previewUrl = `https://drive.google.com/file/d/${fileId}/preview`;
  return {
    webViewLink: safeView,
    webContentLink: safeDownload,
    previewUrl,
    downloadUrl: `https://drive.google.com/uc?export=download&id=${fileId}`,
  };
}

/**
 * Uploads a Buffer to Google Drive inside `folderId`, grants public link read permission,
 * and returns `{ success, provider, fileId, webViewLink, webContentLink, previewUrl, downloadUrl }`.
 */
export async function uploadBufferToGoogleDrive(
  {
    buffer,
    fileName,
    mimeType = 'application/pdf',
    folderId,
  },
  { env = process.env, fetchImpl = fetch } = {}
) {
  if (env === process.env) {
    loadLocalDotEnv();
  }

  const config = resolveDriveConfig(env);
  if (!config) {
    const diag = inspectDriveEnvDiagnostics(env);
    const missingHints = [];
    if (!diag.hasServiceAccountEmail) missingHints.push('GOOGLE_SERVICE_ACCOUNT_EMAIL');
    if (!diag.hasServiceAccountPrivateKey) missingHints.push('GOOGLE_SERVICE_ACCOUNT_PRIVATE_KEY');
    const seenKeys = diag.detectedKeys.length > 0 ? diag.detectedKeys.join(', ') : 'لا يوجد أي متغير GOOGLE_*';
    return {
      success: false,
      status: 503,
      code: 'drive_not_configured',
      diagnostics: diag,
      error: `إعدادات Google Drive غير مكتملة في الخادم (البيئة: ${diag.vercelEnv} | المتغيرات المقروءة: [${seenKeys}] | الناقص: [${missingHints.join(', ')}] أو أضف GOOGLE_DRIVE_APPS_SCRIPT_URL / GOOGLE_OAUTH_REFRESH_TOKEN لبيئة Production ثم نفّذ Redeploy).`,
    };
  }

  const targetFolderId = String(folderId || config.folderId || DEFAULT_GOOGLE_DRIVE_FOLDER_ID).trim();
  const safeName = String(fileName || `document_${Date.now()}.pdf`).trim() || `document_${Date.now()}.pdf`;
  const effectiveMime = String(mimeType || 'application/pdf').trim() || 'application/pdf';

  if (config.mode === 'apps_script') {
    const rawBuf = Buffer.isBuffer(buffer) ? buffer : Buffer.from(buffer);
    const base64Str = rawBuf.toString('base64');
    const bridgeRes = await fetchImpl(config.appsScriptUrl, {
      method: 'POST',
      redirect: 'follow',
      headers: {
        'Content-Type': 'application/json',
        Accept: 'application/json, text/plain, */*',
      },
      body: JSON.stringify({
        secret: config.bridgeSecret || '',
        folderId: targetFolderId,
        fileName: safeName,
        filename: safeName,
        mimeType: effectiveMime,
        base64: base64Str,
        fileBase64: base64Str,
        data: base64Str,
      }),
    });

    const bridgeText = await bridgeRes.text();
    let bridgeData = null;
    let jsonParseError = '';
    try {
      bridgeData = JSON.parse(bridgeText);
    } catch (parseErr) {
      jsonParseError = parseErr?.message || 'Invalid JSON response';
    }

    const snippet = bridgeText
      .replace(/<[^>]*>/g, ' ')
      .replace(/\s+/g, ' ')
      .trim()
      .slice(0, 250);

    if (!bridgeData || typeof bridgeData !== 'object') {
      return {
        success: false,
        status: bridgeRes.ok ? 502 : bridgeRes.status || 502,
        code: 'apps_script_invalid_json',
        error: `تعذر الرفع عبر Google Apps Script Web App (HTTP ${bridgeRes.status}): ${snippet || jsonParseError}`,
      };
    }

    const explicitFailure = bridgeData.ok === false || bridgeData.success === false;
    const rawViewOrUrl = String(
      bridgeData.viewUrl || bridgeData.webViewLink || bridgeData.url || ''
    ).trim();
    let resolvedFileId = String(bridgeData.id || bridgeData.fileId || '').trim();
    if (!resolvedFileId && rawViewOrUrl) {
      const idFromPath = rawViewOrUrl.match(/\/file\/d\/([a-zA-Z0-9_-]+)/i);
      const idFromQuery = rawViewOrUrl.match(/[?&]id=([a-zA-Z0-9_-]+)/i);
      resolvedFileId = (idFromPath && idFromPath[1]) || (idFromQuery && idFromQuery[1]) || '';
    }

    if (!bridgeRes.ok || explicitFailure || !resolvedFileId) {
      const apiErrMsg = String(
        bridgeData.error || bridgeData.message || bridgeData.msg || ''
      ).trim();
      return {
        success: false,
        status: bridgeRes.ok ? 400 : bridgeRes.status || 502,
        code: String(bridgeData.code || 'apps_script_upload_failed'),
        error: `تعذر الرفع عبر Google Apps Script Web App (HTTP ${bridgeRes.status}): ${apiErrMsg || snippet || 'لم يُرجع السكربت معرف الملف (id/fileId)'}`,
      };
    }

    const preferredWebView = rawViewOrUrl || undefined;
    const preferredWebContent =
      String(bridgeData.webContentLink || bridgeData.downloadUrl || '').trim() || undefined;
    const urls = buildDriveUrls(resolvedFileId, preferredWebView, preferredWebContent);

    return {
      success: true,
      provider: 'google-drive',
      fileId: resolvedFileId,
      folderId: targetFolderId,
      name: String(bridgeData.name || safeName),
      mimeType: String(bridgeData.mimeType || effectiveMime),
      ...urls,
    };
  }

  let accessToken;
  try {
    accessToken = await getGoogleAccessToken(config, fetchImpl);
  } catch (authErr) {
    return {
      success: false,
      status: authErr.status || 401,
      code: authErr.code || 'drive_auth_error',
      error: authErr.message || 'تعذر مصادقة حساب Google Drive.',
    };
  }

  const boundary = `ftts_drive_${crypto.randomUUID().replace(/-/g, '')}`;
  const metadataJson = JSON.stringify({
    name: safeName,
    mimeType: effectiveMime,
    parents: [targetFolderId],
  });

  const payload = Buffer.concat([
    Buffer.from(
      `--${boundary}\r\nContent-Type: application/json; charset=UTF-8\r\n\r\n${metadataJson}\r\n--${boundary}\r\nContent-Type: ${effectiveMime}\r\n\r\n`,
      'utf8'
    ),
    Buffer.isBuffer(buffer) ? buffer : Buffer.from(buffer),
    Buffer.from(`\r\n--${boundary}--\r\n`, 'utf8'),
  ]);

  const uploadRes = await fetchImpl(GOOGLE_DRIVE_UPLOAD_URL, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${accessToken}`,
      'Content-Type': `multipart/related; boundary=${boundary}`,
    },
    body: payload,
  });

  const uploadText = await uploadRes.text();
  let uploadData = {};
  try {
    uploadData = JSON.parse(uploadText);
  } catch {
    uploadData = { raw: uploadText };
  }

  if (!uploadRes.ok || !uploadData.id) {
    const apiErr = uploadData?.error;
    const reason = apiErr?.errors?.[0]?.reason || '';
    const rawMsg = apiErr?.message || uploadText || `HTTP ${uploadRes.status}`;

    if (reason === 'storageQuotaExceeded' || rawMsg.toLowerCase().includes('storage quota')) {
      return {
        success: false,
        status: 403,
        code: 'storageQuotaExceeded',
        error:
          'رفض Google Drive الرفع (403 storageQuotaExceeded): حسابات Service Account لا تمتلك مساحة تخزين داخل My Drive الشخصي. يلزم إما نقل الفولدر إلى Shared Drive على Google Workspace وإضافة الـ Service Account كـ Content Manager، أو ضبط متغيرات OAuth2 Refresh Token لحساب مالك الفولدر (GOOGLE_OAUTH_CLIENT_ID / GOOGLE_OAUTH_CLIENT_SECRET / GOOGLE_OAUTH_REFRESH_TOKEN).',
        details: rawMsg,
      };
    }

    return {
      success: false,
      status: uploadRes.status || 500,
      code: reason || 'drive_upload_failed',
      error: `تعذر رفع الملف إلى Google Drive: ${rawMsg}`,
    };
  }

  const fileId = String(uploadData.id);

  // Grant "anyone with link -> reader" permission so embedded viewer & download links work cleanly
  const permRes = await fetchImpl(
    `${GOOGLE_DRIVE_FILES_URL}/${encodeURIComponent(fileId)}/permissions?supportsAllDrives=true`,
    {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${accessToken}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        role: 'reader',
        type: 'anyone',
      }),
    }
  );

  let permissionWarning;
  if (!permRes.ok) {
    const permText = await permRes.text().catch(() => '');
    permissionWarning = `Uploaded file ${fileId}, but public reader permission failed (${permRes.status}): ${permText}`;
  }

  const urls = buildDriveUrls(fileId, uploadData.webViewLink, uploadData.webContentLink);

  return {
    success: true,
    provider: 'google-drive',
    fileId,
    folderId: targetFolderId,
    name: uploadData.name || safeName,
    mimeType: uploadData.mimeType || effectiveMime,
    ...urls,
    ...(permissionWarning ? { permissionWarning } : {}),
  };
}
