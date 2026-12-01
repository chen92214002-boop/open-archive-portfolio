import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
// @ts-expect-error - dev-only helper written as plain .mjs, no type declarations
import { editServerPlugin } from './dev-server/edit-server.mjs';

export default defineConfig(({ command }) => ({
  base: process.env.VITE_BASE_PATH || './',
  plugins: [react(), ...(command === 'serve' ? [editServerPlugin()] : [])],
  server: { host: '127.0.0.1', port: 5173, strictPort: true },
  build: { target: 'es2022', sourcemap: false },
}));
