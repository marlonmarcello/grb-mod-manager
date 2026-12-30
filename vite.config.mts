import { defineConfig } from 'vite'

export default defineConfig({
  root: 'ui',
  base: './',
  build: {
    outDir: '../dist/ui',
    emptyOutDir: true,
    rolldownOptions: {
      onLog(level, log, emit) {
        // This desktop renderer has no server components.
        if (log.code === 'MODULE_LEVEL_DIRECTIVE' && log.message.includes('use client')) return
        emit(level, log)
      },
    },
  },
})
