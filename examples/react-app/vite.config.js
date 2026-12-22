import react from '@vitejs/plugin-react';
import { defineConfig } from 'vite';

const server = { host: '127.0.0.1', port: 4173 };

export default defineConfig({ plugins: [react()], server, preview: server });
