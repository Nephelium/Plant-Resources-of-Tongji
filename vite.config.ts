import { defineConfig, loadEnv } from 'vite'
import vue from '@vitejs/plugin-vue'

export default defineConfig(({ mode, command }) => {
  const env = loadEnv(mode, process.cwd(), 'VITE_')
  return {
    base: process.env.VITE_APP_BASE || (command === 'build' && env.VITE_APP_BASE) || '/',
    plugins: [vue()],
  }
})
