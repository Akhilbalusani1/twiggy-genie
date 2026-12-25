import tailwindcss from '@tailwindcss/vite';
import react from '@vitejs/plugin-react';
import { defineConfig } from 'vite';
const target = process.env.API_PROXY ?? 'http://localhost:3000';
export default defineConfig({
  plugins: [react(), tailwindcss()],
  server: { proxy: { '/api': target, '/mcp': target } },
});
