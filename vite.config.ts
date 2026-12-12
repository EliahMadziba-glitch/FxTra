import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'
import { derivOAuth } from './server/deriv-oauth.ts'

export default defineConfig({
  plugins: [react(), derivOAuth()],
  server: { host: '0.0.0.0', allowedHosts: ['.e2b.app'] },
  preview: { host: '0.0.0.0', allowedHosts: ['.e2b.app'] },
})
