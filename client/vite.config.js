import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import tailwindcss from '@tailwindcss/vite';

const LANDING_MEDIA_DIR = fileURLToPath(new URL('./public/landing-media', import.meta.url));
const IMAGE_EXTS = new Set(['.png', '.jpg', '.jpeg', '.webp', '.avif']);
const VIDEO_EXTS = new Set(['.mp4', '.webm', '.mov']);

/**
 * Scans client/public/landing-media at build/dev time so custom images or videos
 * dropped into that folder activate automatically without broken-asset 404 errors.
 */
function landingMediaManifestPlugin() {
  const virtualId = 'virtual:landing-media';
  const resolvedId = '\0' + virtualId;

  const listFiles = (dir, allowedExts) => {
    if (!fs.existsSync(dir)) return [];
    return fs
      .readdirSync(dir, { withFileTypes: true })
      .filter((entry) => entry.isFile() && allowedExts.has(path.extname(entry.name).toLowerCase()))
      .map((entry) => entry.name);
  };

  return {
    name: 'aegisops-landing-media-manifest',
    resolveId(id) {
      if (id === virtualId) return resolvedId;
      return null;
    },
    load(id) {
      if (id !== resolvedId) return null;
      const images = listFiles(LANDING_MEDIA_DIR, IMAGE_EXTS);
      const videos = listFiles(path.join(LANDING_MEDIA_DIR, 'videos'), VIDEO_EXTS);
      return `export const landingMedia = ${JSON.stringify({ images, videos })};`;
    },
  };
}

export default defineConfig({
  plugins: [react(), tailwindcss(), landingMediaManifestPlugin()],
  server: {
    port: 5173,
    proxy: {
      // Proxy REST calls to Express API without browser CORS issues
      '/api': {
        target: 'http://localhost:5000',
        changeOrigin: true,
      },
      // Proxy Socket.io WebSocket upgrades + polling to the same backend HTTP server
      '/socket.io': {
        target: 'http://localhost:5000',
        ws: true,
        changeOrigin: true,
      },
    },
  },
});
