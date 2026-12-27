import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'
import tailwindcss from '@tailwindcss/vite'
import { fileURLToPath, URL } from 'node:url'

function vendorChunkName(id: string) {
  if (!id.includes('/node_modules/')) return undefined
  if (id.includes('/node_modules/@base-ui/') || id.includes('/node_modules/lucide-react/')) return 'ui-vendor'
  if (id.includes('/node_modules/react/') || id.includes('/node_modules/react-dom/') || id.includes('/node_modules/scheduler/')) return 'react-vendor'
  if (id.includes('/@tanstack/react-query/') || id.includes('/@tanstack/query-core/')) return 'query-vendor'
  if (id.includes('/lightweight-charts/')) return 'charts-vendor'
  if (id.includes('/react-markdown/') || id.includes('/remark-') || id.includes('/micromark') || id.includes('/unified/')) return 'markdown-vendor'
  return undefined
}

export default defineConfig({
  plugins: [react(), tailwindcss()],
  optimizeDeps: {
    include: ['@base-ui/react/alert-dialog'],
  },
  resolve: {
    alias: {
      '@': fileURLToPath(new URL('./src', import.meta.url)),
    },
  },
  build: {
    rollupOptions: {
      output: {
        manualChunks: vendorChunkName,
      },
    },
  },
  server: {
    fs: {
      allow: ['.', '../../packages/contracts/src', '../../node_modules'].map(path =>
        fileURLToPath(new URL(path, import.meta.url))),
    },
  },
})
