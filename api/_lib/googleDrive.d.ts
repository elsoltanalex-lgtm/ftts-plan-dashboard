export const DEFAULT_GOOGLE_DRIVE_FOLDER_ID: string;

export interface DriveUploadResult {
  success: boolean;
  status?: number;
  code?: string;
  provider?: 'google-drive';
  fileId?: string;
  folderId?: string;
  name?: string;
  mimeType?: string;
  webViewLink?: string;
  webContentLink?: string;
  previewUrl?: string;
  downloadUrl?: string;
  permissionWarning?: string;
  error?: string;
  details?: string;
  diagnostics?: Record<string, unknown>;
}

export function inspectDriveEnvDiagnostics(env?: Record<string, string | undefined>): {
  configured: boolean;
  mode: string | null;
  folderId: string;
  vercelEnv: string;
  hasAppsScriptUrl: boolean;
  hasOAuthRefreshToken: boolean;
  hasServiceAccountEmail: boolean;
  hasServiceAccountPrivateKey: boolean;
  detectedKeys: string[];
};

export function loadLocalDotEnv(cwd?: string, targetEnv?: Record<string, string | undefined>): void;
export function normalizePrivateKey(rawKey?: string): string;
export function resolveDriveConfig(env?: Record<string, string | undefined>): {
  mode: 'apps_script' | 'oauth_refresh' | 'service_account';
  folderId: string;
  appsScriptUrl?: string;
  bridgeSecret?: string;
  clientEmail?: string;
  privateKey?: string;
  tokenUri?: string;
  subject?: string;
  oauthClientId?: string;
  oauthClientSecret?: string;
  oauthRefreshToken?: string;
} | null;

export function getGoogleAccessToken(config: ReturnType<typeof resolveDriveConfig>, fetchImpl?: typeof fetch): Promise<string>;
export function buildDriveUrls(fileId: string, webViewLink?: string, webContentLink?: string): {
  webViewLink: string;
  webContentLink: string;
  previewUrl: string;
  downloadUrl: string;
};

export function uploadBufferToGoogleDrive(
  params: {
    buffer: Buffer | Uint8Array;
    fileName: string;
    mimeType?: string;
    folderId?: string;
  },
  options?: {
    env?: Record<string, string | undefined>;
    fetchImpl?: typeof fetch;
  }
): Promise<DriveUploadResult>;
