import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'
import tailwindcss from '@tailwindcss/vite'

export default defineConfig({
  plugins: [react(), tailwindcss()],
  // Vercel sets VERCEL while it builds; visits are counted only on copies built there.
  define: { 'import.meta.env.VITE_ON_VERCEL': JSON.stringify(process.env.VERCEL ?? '') },
})
