import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'

// https://vite.dev/config/
export default defineConfig({
  plugins: [react()],
  server: {
    port: 5173,
    // In local dev, read the Firebase web config from the hosted site (Firebase
    // Hosting serves it at /__/firebase/init.json) unless VITE_FIREBASE_* is set.
    proxy: {
      '/__': {
        target: 'https://astrokarma-c03bb.web.app',
        changeOrigin: true,
      },
    },
  },
})
