import react from '@vitejs/plugin-react';
import { defineConfig } from 'vitest/config';

// 默认转发 dev-gateway；本地 8787 被其他实例占用时可用 GW_PROXY_TARGET 临时覆盖（仅开发/验证）。
const GATEWAY = process.env.GW_PROXY_TARGET || 'http://127.0.0.1:8787';

export default defineConfig({
  plugins: [react()],
  server: {
    host: '127.0.0.1',
    port: 5174,
    strictPort: true,
    proxy: {
      '/admin': { target: GATEWAY, changeOrigin: true },
      '/telemetry': { target: GATEWAY, changeOrigin: true },
      '/health': { target: GATEWAY, changeOrigin: true },
    },
  },
  preview: {
    host: '127.0.0.1',
    port: 5174,
    strictPort: true,
  },
  build: {
    outDir: 'dist',
    sourcemap: false,
  },
  test: {
    environment: 'jsdom',
    setupFiles: ['./vitest.setup.ts'],
    css: false,
    clearMocks: true,
    restoreMocks: true,
  },
});
