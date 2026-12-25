import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'

// https://vite.dev/config/
export default defineConfig(({ mode }) => ({
  plugins: [react()],
  // An allowlist also protects code that reads import.meta.env as an object:
  // legacy/private VITE_* values must never be serialized into public bundles.
  envPrefix: mode === 'production' ? [
    'VITE_SUPABASE_URL', 'VITE_SUPABASE_ANON_KEY', 'VITE_STRIPE_PUBLISHABLE_KEY',
    'VITE_PAYWALL_VERSION', 'VITE_SERVERLESS_API_URL', 'VITE_ACTIVE_PROVIDER',
    'VITE_VOLCENGINE_CHAT_MODEL',
  ] : 'VITE_',
  // Note: Environment variables with VITE_ prefix are automatically loaded from .env.local by Vite.
  // Only use `define` to override with non-VITE prefixed vars when they're actually set (e.g., in Vercel production).
  define: {
    // Legacy local .env files may contain provider secrets prefixed VITE_. Never
    // embed those values in a production JavaScript bundle, even in direct mode.
    ...(mode === 'production' ? Object.fromEntries([
      'VITE_OPENAI_API_KEY', 'VITE_DEEPSEEK_API_KEY', 'VITE_GEMINI_API_KEY',
      'VITE_VOLCENGINE_LLM_API_KEY', 'VITE_VOLCENGINE_VISUAL_API_KEY',
      'VITE_SUPABASE_SERVICE_KEY',
    ].map(key => [`import.meta.env.${key}`, JSON.stringify('')])) : {}),
    // Only override if the non-VITE prefixed var is actually set (for Vercel production compatibility)
    ...(process.env.SUPABASE_URL && { 'import.meta.env.VITE_SUPABASE_URL': JSON.stringify(process.env.SUPABASE_URL) }),
    ...(process.env.SUPABASE_ANON_KEY && { 'import.meta.env.VITE_SUPABASE_ANON_KEY': JSON.stringify(process.env.SUPABASE_ANON_KEY) }),
    ...(process.env.STRIPE_PUBLISHABLE_KEY && { 'import.meta.env.VITE_STRIPE_PUBLISHABLE_KEY': JSON.stringify(process.env.STRIPE_PUBLISHABLE_KEY) }),
    ...(process.env.PAYWALL_VERSION && { 'import.meta.env.VITE_PAYWALL_VERSION': JSON.stringify(process.env.PAYWALL_VERSION) }),
  },
  build: {
    rollupOptions: {
      output: {
        manualChunks: {
          'vendor-react': ['react', 'react-dom', 'react-router-dom'],
          'vendor-mui': ['@mui/material', '@mui/system', '@mui/icons-material', '@mui/lab', '@emotion/react', '@emotion/styled'],
          'vendor-i18n': ['i18next', 'react-i18next', 'i18next-browser-languagedetector'],
          'vendor-data': ['@supabase/supabase-js', 'zustand', 'zod'],
          'vendor-markdown': ['react-markdown'],
        },
      },
    },
    // Enable dead code elimination
    minify: 'terser',
    terserOptions: {
      compress: {
        // Remove console.log and console.debug in production, but keep console.warn and console.error
        drop_console: false, // Don't drop all console methods
        pure_funcs: ['console.log', 'console.debug'], // Only drop specific console methods
        drop_debugger: true,
      },
    },
  },
  esbuild: {
    // Only remove console.log and console.debug during development builds, keep console.warn and console.error
    drop: process.env.NODE_ENV === 'production' ? ['debugger'] : [],
  },
}))
