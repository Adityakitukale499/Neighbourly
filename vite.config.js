import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'

// The app always talks to its own origin. In production the API serves the
// built files; in development these proxies forward to the local API.
const API_TARGET = 'http://localhost:3000'

export default defineConfig({
  plugins: [react()],
  server: {
    proxy: {
      '/api': API_TARGET,
      '/socket.io': { target: API_TARGET, ws: true },
    },
  },
})
