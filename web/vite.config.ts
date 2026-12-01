import react from '@vitejs/plugin-react';
import { defineConfig } from 'vite';

export default defineConfig({
  plugins: [react()],
  server: {
    port: 5173,
    // 서버 PORT 를 바꾸면 이 주소도 바꾼다.
    proxy: { '/api': 'http://127.0.0.1:8787' },
  },
});
