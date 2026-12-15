import tailwindcss from '@tailwindcss/vite'
import react from '@vitejs/plugin-react'
import { defineConfig } from 'vite'

// https://vite.dev/config/
export default defineConfig({
  devtools: {
    // Remove this `apply` property to enable devtools for build as well
    apply: 'serve',
  },
  plugins: [react(), tailwindcss()],
  build: {
    rolldownOptions: {
      output: {
        // supabase-js va en su propio chunk: el bundle principal queda bajo 500 kB y se cachea por separado.
        codeSplitting: {
          groups: [{ name: 'supabase', test: /node_modules.@supabase/ }],
        },
      },
    },
  },
})
