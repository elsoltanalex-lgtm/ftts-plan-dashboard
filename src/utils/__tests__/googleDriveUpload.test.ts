import { describe, it, expect, vi, afterEach } from 'vitest';
import crypto from 'crypto';
import {
  DEFAULT_GOOGLE_DRIVE_FOLDER_ID,
  inspectDriveEnvDiagnostics,
  resolveDriveConfig,
  uploadBufferToGoogleDrive,
} from '../../../api/_lib/googleDrive.js';
import { extractGoogleDriveFileId, getSiteProofDocument } from '../proofDocument';
import { awaitUploadWithGrace, uploadAttachment } from '../../lib/supabase';

describe('Google Drive PDF upload & viewer integration', () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('extracts Drive fileId and generates previewUrl and downloadUrl cleanly', () => {
    const webViewLink = 'https://drive.google.com/file/d/1AbCdEfGhIjKlMnOpQrStUvWxYz/view?usp=drivesdk';
    expect(extractGoogleDriveFileId(webViewLink)).toBe('1AbCdEfGhIjKlMnOpQrStUvWxYz');

    const doc = getSiteProofDocument({
      siteCode: 'LALXN100',
      documentUrl: webViewLink,
      documentName: 'acceptance_signed.pdf',
      driveFileId: '1AbCdEfGhIjKlMnOpQrStUvWxYz',
    });

    expect(doc).not.toBeNull();
    expect(doc?.isGoogleDrive).toBe(true);
    expect(doc?.isPdf).toBe(true);
    expect(doc?.fileId).toBe('1AbCdEfGhIjKlMnOpQrStUvWxYz');
    expect(doc?.url).toBe(webViewLink);
    expect(doc?.previewUrl).toBe('https://drive.google.com/file/d/1AbCdEfGhIjKlMnOpQrStUvWxYz/preview');
    expect(doc?.downloadUrl).toBe('https://drive.google.com/uc?export=download&id=1AbCdEfGhIjKlMnOpQrStUvWxYz');
  });

  it('uploads PDF buffer into target folder, sets anyone reader permission, and returns webViewLink & fileId', async () => {
    const { privateKey } = crypto.generateKeyPairSync('rsa', {
      modulusLength: 2048,
      publicKeyEncoding: { type: 'spki', format: 'pem' },
      privateKeyEncoding: { type: 'pkcs8', format: 'pem' },
    });

    const calls: Array<{ url: string; method?: string; body?: unknown }> = [];
    const fakeFetch = vi.fn(async (url: string, init?: RequestInit) => {
      calls.push({ url, method: init?.method, body: init?.body });
      if (url.includes('oauth2.googleapis.com/token')) {
        return new Response(JSON.stringify({ access_token: 'mock-access-token', expires_in: 3600 }), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        });
      }
      if (url.includes('/upload/drive/v3/files')) {
        const bodyText = Buffer.isBuffer(init?.body) ? init.body.toString('utf8') : String(init?.body || '');
        expect(bodyText).toContain(`"parents":["${DEFAULT_GOOGLE_DRIVE_FOLDER_ID}"]`);
        expect(bodyText).toContain('"name":"site_LALXN100.pdf"');
        return new Response(
          JSON.stringify({
            id: '1MockUploadedFileId999',
            name: 'site_LALXN100.pdf',
            mimeType: 'application/pdf',
            webViewLink: 'https://drive.google.com/file/d/1MockUploadedFileId999/view?usp=drivesdk',
            webContentLink: 'https://drive.google.com/uc?id=1MockUploadedFileId999&export=download',
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        );
      }
      if (url.includes('/permissions')) {
        expect(JSON.parse(String(init?.body))).toEqual({ role: 'reader', type: 'anyone' });
        return new Response(JSON.stringify({ id: 'anyoneWithLink', role: 'reader', type: 'anyone' }), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        });
      }
      throw new Error(`Unexpected URL: ${url}`);
    }) as unknown as typeof fetch;

    const env = {
      GOOGLE_DRIVE_FOLDER_ID: DEFAULT_GOOGLE_DRIVE_FOLDER_ID,
      GOOGLE_SERVICE_ACCOUNT_EMAIL: 'fiber-uploader@fiber-tracking-drive.iam.gserviceaccount.com',
      GOOGLE_SERVICE_ACCOUNT_PRIVATE_KEY: privateKey,
    };

    const config = resolveDriveConfig(env);
    expect(config?.mode).toBe('service_account');
    expect(config?.folderId).toBe('1WB6Pms2_p2d29NwIDes8xMX5qSze3TBt');

    const res = await uploadBufferToGoogleDrive(
      {
        buffer: Buffer.from('%PDF-1.4\n%%EOF\n', 'utf8'),
        fileName: 'site_LALXN100.pdf',
        mimeType: 'application/pdf',
      },
      { env, fetchImpl: fakeFetch }
    );

    expect(res.success).toBe(true);
    expect(res.fileId).toBe('1MockUploadedFileId999');
    expect(res.webViewLink).toBe('https://drive.google.com/file/d/1MockUploadedFileId999/view?usp=drivesdk');
    expect(res.previewUrl).toBe('https://drive.google.com/file/d/1MockUploadedFileId999/preview');
    expect(res.downloadUrl).toBe('https://drive.google.com/uc?export=download&id=1MockUploadedFileId999');
    expect(calls).toHaveLength(3);
  });

  it('routes PDF uploadAttachment calls to /api/drive/upload and surfaces clear Drive quota errors without Supabase Storage upload', async () => {
    const fetchSpy = vi
      .spyOn(globalThis, 'fetch')
      .mockResolvedValueOnce(
        new Response(
          JSON.stringify({
            success: true,
            provider: 'google-drive',
            fileId: '1DriveFileXYZ',
            webViewLink: 'https://drive.google.com/file/d/1DriveFileXYZ/view?usp=drivesdk',
            previewUrl: 'https://drive.google.com/file/d/1DriveFileXYZ/preview',
            downloadUrl: 'https://drive.google.com/uc?export=download&id=1DriveFileXYZ',
            mimeType: 'application/pdf',
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        )
      )
      .mockResolvedValueOnce(
        new Response(
          JSON.stringify({
            success: false,
            code: 'storageQuotaExceeded',
            error: 'رفض Google Drive الرفع (403 storageQuotaExceeded)',
          }),
          { status: 403, headers: { 'Content-Type': 'application/json' } }
        )
      );

    const pdfFile = new File(['%PDF-1.4'], 'proof.pdf', { type: 'application/pdf' });
    const okRes = await uploadAttachment(pdfFile, 'documents');
    expect(okRes.success).toBe(true);
    expect(okRes.storageProvider).toBe('google-drive');
    expect(okRes.fileId).toBe('1DriveFileXYZ');
    expect(okRes.url).toBe('https://drive.google.com/file/d/1DriveFileXYZ/view?usp=drivesdk');

    const failRes = await uploadAttachment(pdfFile, 'documents');
    expect(failRes.success).toBe(false);
    expect(failRes.error).toContain('403 storageQuotaExceeded');
    expect(fetchSpy).toHaveBeenCalledTimes(2);
    expect(String(fetchSpy.mock.calls[0][0])).toBe('/api/drive/upload');
    const firstBody = JSON.parse(String((fetchSpy.mock.calls[0][1] as RequestInit).body));
    expect(firstBody.fileName).toBe('proof.pdf');
    expect(Buffer.from(firstBody.base64, 'base64').toString('utf8')).toBe('%PDF-1.4');
  });

  it('supports OAuth2 Refresh Token and Apps Script Web App bridge modes for personal My Drive folders', async () => {
    const oauthFetch = vi.fn(async (url: string) => {
      if (url.includes('oauth2.googleapis.com/token')) {
        return new Response(JSON.stringify({ access_token: 'oauth-access-token' }), { status: 200 });
      }
      if (url.includes('/upload/drive/v3/files')) {
        return new Response(
          JSON.stringify({
            id: '1OAuthUploadedFile',
            name: 'oauth_test.pdf',
            mimeType: 'application/pdf',
            webViewLink: 'https://drive.google.com/file/d/1OAuthUploadedFile/view?usp=drivesdk',
          }),
          { status: 200 }
        );
      }
      if (url.includes('/permissions')) {
        return new Response(JSON.stringify({ id: 'anyoneWithLink' }), { status: 200 });
      }
      throw new Error(`Unexpected URL: ${url}`);
    }) as unknown as typeof fetch;

    const oauthRes = await uploadBufferToGoogleDrive(
      { buffer: Buffer.from('%PDF-1.4\n%%EOF\n'), fileName: 'oauth_test.pdf', mimeType: 'application/pdf' },
      {
        env: {
          GOOGLE_DRIVE_FOLDER_ID: DEFAULT_GOOGLE_DRIVE_FOLDER_ID,
          GOOGLE_OAUTH_CLIENT_ID: 'cid',
          GOOGLE_OAUTH_CLIENT_SECRET: 'csec',
          GOOGLE_OAUTH_REFRESH_TOKEN: 'rtok',
        },
        fetchImpl: oauthFetch,
      }
    );
    expect(oauthRes.success).toBe(true);
    expect(oauthRes.fileId).toBe('1OAuthUploadedFile');

    const appsScriptFetch = vi.fn(async (_url: string, init?: RequestInit) => {
      const body = JSON.parse(String(init?.body));
      expect(body.folderId).toBe(DEFAULT_GOOGLE_DRIVE_FOLDER_ID);
      expect(body.secret).toBe('my-secret');
      return new Response(
        JSON.stringify({
          success: true,
          fileId: '1AppsScriptFile',
          name: 'apps_test.pdf',
          mimeType: 'application/pdf',
          webViewLink: 'https://drive.google.com/file/d/1AppsScriptFile/view?usp=drivesdk',
        }),
        { status: 200 }
      );
    }) as unknown as typeof fetch;

    const bridgeRes = await uploadBufferToGoogleDrive(
      { buffer: Buffer.from('%PDF-1.4\n%%EOF\n'), fileName: 'apps_test.pdf', mimeType: 'application/pdf' },
      {
        env: {
          GOOGLE_DRIVE_FOLDER_ID: DEFAULT_GOOGLE_DRIVE_FOLDER_ID,
          GOOGLE_DRIVE_APPS_SCRIPT_URL: 'https://script.google.com/macros/s/demo/exec',
          GOOGLE_DRIVE_BRIDGE_SECRET: 'my-secret',
        },
        fetchImpl: appsScriptFetch,
      }
    );
    expect(bridgeRes.success).toBe(true);
    expect(bridgeRes.fileId).toBe('1AppsScriptFile');
    expect(bridgeRes.previewUrl).toBe('https://drive.google.com/file/d/1AppsScriptFile/preview');
  });

  it('awaitUploadWithGrace returns null cleanly on slow/hanging uploads and surfaces rejection as error without throwing', async () => {
    const slowPromise = new Promise<any>(() => {
      // intentionally hangs past grace window
    });
    const graceResult = await awaitUploadWithGrace(slowPromise, 25);
    expect(graceResult).toBeNull();

    const rejected = Promise.reject(new Error('network timeout'));
    const caught = await awaitUploadWithGrace(rejected, 100);
    expect(caught).toEqual({ success: false, error: 'network timeout' });
  });

  it('resolves alias env names, full JSON inside private key field, and reports safe env diagnostics', async () => {
    const aliasCfg = resolveDriveConfig({
      GOOGLE_DRIVE_FOLDER_ID: `"${DEFAULT_GOOGLE_DRIVE_FOLDER_ID}"`,
      GOOGLE_CLIENT_EMAIL: 'fiber-uploader@fiber-tracking-drive.iam.gserviceaccount.com',
      GOOGLE_PRIVATE_KEY: '"-----BEGIN PRIVATE KEY-----\\nabc\\n-----END PRIVATE KEY-----"',
    });
    expect(aliasCfg?.mode).toBe('service_account');
    expect(aliasCfg?.clientEmail).toBe('fiber-uploader@fiber-tracking-drive.iam.gserviceaccount.com');
    expect(aliasCfg?.privateKey).toContain('\nabc\n');

    const jsonInKeyCfg = resolveDriveConfig({
      GOOGLE_SERVICE_ACCOUNT_PRIVATE_KEY: JSON.stringify({
        client_email: 'json-sa@test.iam.gserviceaccount.com',
        private_key: '-----BEGIN PRIVATE KEY-----\nxyz\n-----END PRIVATE KEY-----\n',
      }),
    });
    expect(jsonInKeyCfg?.mode).toBe('service_account');
    expect(jsonInKeyCfg?.clientEmail).toBe('json-sa@test.iam.gserviceaccount.com');
    expect(jsonInKeyCfg?.privateKey).toContain('\nxyz\n');

    const diag = inspectDriveEnvDiagnostics({
      VERCEL_ENV: 'production',
      GOOGLE_DRIVE_FOLDER_ID: DEFAULT_GOOGLE_DRIVE_FOLDER_ID,
      GOOGLE_SERVICE_ACCOUNT_EMAIL: 'fiber-uploader@fiber-tracking-drive.iam.gserviceaccount.com',
    });
    expect(diag.configured).toBe(false);
    expect(diag.hasServiceAccountEmail).toBe(true);
    expect(diag.hasServiceAccountPrivateKey).toBe(false);
    expect(diag.detectedKeys).toEqual(['GOOGLE_DRIVE_FOLDER_ID', 'GOOGLE_SERVICE_ACCOUNT_EMAIL']);

    const failRes = await uploadBufferToGoogleDrive(
      { buffer: Buffer.from('%PDF-1.4'), fileName: 'test.pdf' },
      {
        env: {
          VERCEL_ENV: 'production',
          GOOGLE_DRIVE_FOLDER_ID: DEFAULT_GOOGLE_DRIVE_FOLDER_ID,
          GOOGLE_SERVICE_ACCOUNT_EMAIL: 'fiber-uploader@fiber-tracking-drive.iam.gserviceaccount.com',
        },
      }
    );
    expect(failRes.success).toBe(false);
    expect(failRes.error).toContain('GOOGLE_SERVICE_ACCOUNT_PRIVATE_KEY');
    expect(failRes.error).toContain('production');
  });

  it('supports Apps Script { ok, id, name, url, viewUrl } schema, outbound fileBase64 alias, and 250-char raw error snippets', async () => {
    const okSchemaFetch = vi.fn(async (_url: string, init?: RequestInit) => {
      expect(init?.redirect).toBe('follow');
      const sent = JSON.parse(String(init?.body));
      expect(sent.base64).toBeTruthy();
      expect(sent.fileBase64).toBe(sent.base64);
      expect(sent.fileName).toBe('we_site.pdf');
      expect(sent.mimeType).toBe('application/pdf');
      return new Response(
        JSON.stringify({
          ok: true,
          id: '1OkSchemaFileId99',
          name: 'we_site.pdf',
          url: 'https://drive.google.com/uc?export=download&id=1OkSchemaFileId99',
          viewUrl: 'https://drive.google.com/file/d/1OkSchemaFileId99/view?usp=drivesdk',
        }),
        { status: 200 }
      );
    }) as unknown as typeof fetch;

    const okRes = await uploadBufferToGoogleDrive(
      { buffer: Buffer.from('%PDF-1.4\n%%EOF\n'), fileName: 'we_site.pdf', mimeType: 'application/pdf' },
      {
        env: {
          GOOGLE_DRIVE_FOLDER_ID: DEFAULT_GOOGLE_DRIVE_FOLDER_ID,
          GOOGLE_DRIVE_APPS_SCRIPT_URL: 'https://script.google.com/macros/s/demo/exec',
        },
        fetchImpl: okSchemaFetch,
      }
    );
    expect(okRes.success).toBe(true);
    expect(okRes.fileId).toBe('1OkSchemaFileId99');
    expect(okRes.webViewLink).toBe('https://drive.google.com/file/d/1OkSchemaFileId99/view?usp=drivesdk');
    expect(okRes.downloadUrl).toBe('https://drive.google.com/uc?export=download&id=1OkSchemaFileId99');

    // HTTP 200 with HTML login/permission page should surface snippet instead of bare (HTTP 200)
    const htmlFetch = vi.fn(async () => {
      return new Response(
        '<!DOCTYPE html><html><title>Sign in - Google Accounts</title><body>Access denied for script deployment</body></html>',
        { status: 200 }
      );
    }) as unknown as typeof fetch;

    const htmlErr = await uploadBufferToGoogleDrive(
      { buffer: Buffer.from('%PDF-1.4'), fileName: 'we_site.pdf' },
      {
        env: { GOOGLE_DRIVE_APPS_SCRIPT_URL: 'https://script.google.com/macros/s/demo/exec' },
        fetchImpl: htmlFetch,
      }
    );
    expect(htmlErr.success).toBe(false);
    expect(htmlErr.error).toContain('HTTP 200');
    expect(htmlErr.error).toContain('Sign in - Google Accounts');

    // HTTP 200 with { ok: false, error: '...' }
    const okFalseFetch = vi.fn(async () => {
      return new Response(JSON.stringify({ ok: false, error: 'Folder permission denied for script' }), { status: 200 });
    }) as unknown as typeof fetch;
    const okFalseErr = await uploadBufferToGoogleDrive(
      { buffer: Buffer.from('%PDF-1.4'), fileName: 'we_site.pdf' },
      {
        env: { GOOGLE_DRIVE_APPS_SCRIPT_URL: 'https://script.google.com/macros/s/demo/exec' },
        fetchImpl: okFalseFetch,
      }
    );
    expect(okFalseErr.success).toBe(false);
    expect(okFalseErr.error).toContain('Folder permission denied for script');
  });
});
