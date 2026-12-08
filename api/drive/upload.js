// api/drive/upload.js
// Vercel Serverless Function: Upload PDF/document binaries to Google Drive securely using server env credentials.

import { inspectDriveEnvDiagnostics, uploadBufferToGoogleDrive } from '../_lib/googleDrive.js';

export const config = {
  api: {
    bodyParser: false,
  },
};

function readRawRequestBody(req) {
  if (Buffer.isBuffer(req.body)) return Promise.resolve(req.body);
  if (typeof req.body === 'string') return Promise.resolve(Buffer.from(req.body, 'utf8'));
  if (req.body && typeof req.body === 'object') {
    return Promise.resolve(Buffer.from(JSON.stringify(req.body), 'utf8'));
  }
  return new Promise((resolve, reject) => {
    const chunks = [];
    req.on('data', (chunk) => chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk)));
    req.on('end', () => resolve(Buffer.concat(chunks)));
    req.on('error', reject);
  });
}

function decodeHeaderFileName(rawHeader) {
  if (!rawHeader) return '';
  try {
    return decodeURIComponent(String(rawHeader));
  } catch {
    return String(rawHeader);
  }
}

export async function handleDriveUploadRequest(req, res) {
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Allow-Methods', 'GET, POST, OPTIONS');
  res.setHeader(
    'Access-Control-Allow-Headers',
    'Content-Type, Authorization, X-File-Name, X-Drive-Folder-Id, X-Mime-Type'
  );
  res.setHeader('Cache-Control', 'no-cache, no-store, must-revalidate, max-age=0');

  if (req.method === 'OPTIONS') {
    res.statusCode = 200;
    return res.end();
  }

  if (req.method === 'GET') {
    res.statusCode = 200;
    res.setHeader('Content-Type', 'application/json; charset=utf-8');
    return res.end(JSON.stringify(inspectDriveEnvDiagnostics()));
  }

  if (req.method !== 'POST') {
    res.statusCode = 405;
    res.setHeader('Content-Type', 'application/json; charset=utf-8');
    return res.end(JSON.stringify({ success: false, error: 'Method not allowed. Use POST.' }));
  }

  try {
    const contentType = String(req.headers['content-type'] || '').toLowerCase();

    let fileBuffer;
    let fileName = decodeHeaderFileName(req.headers['x-file-name']);
    let mimeType = String(req.headers['x-mime-type'] || contentType.split(';')[0] || 'application/pdf').trim();
    let folderId = String(req.headers['x-drive-folder-id'] || '').trim();

    if (contentType.includes('application/json')) {
      let parsed = {};
      if (req.body && typeof req.body === 'object' && !Buffer.isBuffer(req.body)) {
        parsed = req.body;
      } else {
        const rawBody = await readRawRequestBody(req);
        parsed = JSON.parse(rawBody.toString('utf8') || '{}');
      }
      fileName = fileName || String(parsed.fileName || parsed.name || '').trim();
      mimeType = String(parsed.mimeType || mimeType || 'application/pdf').trim();
      folderId = folderId || String(parsed.folderId || '').trim();
      const base64 = String(parsed.base64 || parsed.data || '').replace(/^data:[^;]+;base64,/, '');
      if (!base64) {
        res.statusCode = 400;
        res.setHeader('Content-Type', 'application/json; charset=utf-8');
        return res.end(JSON.stringify({ success: false, error: 'Missing file payload.' }));
      }
      fileBuffer = Buffer.from(base64, 'base64');
    } else {
      fileBuffer = await readRawRequestBody(req);
    }

    if (!fileBuffer || fileBuffer.length === 0) {
      res.statusCode = 400;
      res.setHeader('Content-Type', 'application/json; charset=utf-8');
      return res.end(JSON.stringify({ success: false, error: 'Empty file uploaded.' }));
    }

    const result = await uploadBufferToGoogleDrive({
      buffer: fileBuffer,
      fileName: fileName || `ftts_document_${Date.now()}.pdf`,
      mimeType,
      folderId: folderId || undefined,
    });

    res.statusCode = result.success ? 200 : result.status || 500;
    res.setHeader('Content-Type', 'application/json; charset=utf-8');
    return res.end(JSON.stringify(result));
  } catch (err) {
    res.statusCode = 500;
    res.setHeader('Content-Type', 'application/json; charset=utf-8');
    return res.end(
      JSON.stringify({
        success: false,
        error: err?.message || 'Unexpected server error uploading to Google Drive.',
      })
    );
  }
}

export default async function handler(req, res) {
  return handleDriveUploadRequest(req, res);
}
