import react from '@vitejs/plugin-react'
import tailwindcss from '@tailwindcss/vite'
import { defineConfig, type Plugin } from 'vite'

function driveUploadDevPlugin(): Plugin {
  return {
    name: 'ftts-google-drive-dev-api',
    configureServer(server) {
      server.middlewares.use('/api/drive/upload', async (req, res, next) => {
        if (!req || (req.method !== 'GET' && req.method !== 'POST' && req.method !== 'OPTIONS')) {
          return next();
        }
        try {
          const uploadModulePath = './api/drive/upload.js';
          const mod = (await import(uploadModulePath)) as {
            handleDriveUploadRequest: (r: unknown, s: unknown) => Promise<unknown>;
          };
          await mod.handleDriveUploadRequest(req, res);
        } catch (err) {
          res.statusCode = 500;
          res.setHeader('Content-Type', 'application/json; charset=utf-8');
          res.end(
            JSON.stringify({
              success: false,
              error: err instanceof Error ? err.message : 'Drive upload dev handler error',
            })
          );
        }
      });
    },
  };
}

// https://vite.dev/config/
export default defineConfig({
  plugins: [
    react(),
    tailwindcss(),
    driveUploadDevPlugin(),
  ],
  build: {
    chunkSizeWarningLimit: 20000,
  },
})

