import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'
import { VitePWA } from 'vite-plugin-pwa'

// https://vite.dev/config/
export default defineConfig({
  plugins: [
    react(),
    VitePWA({
      registerType: 'autoUpdate',
      includeAssets: ['favicon.ico', 'icon-192.png', 'icon-512.png'],
      manifest: {
        name: '말메 AI',
        short_name: '말메',
        description: '음성으로 쓰는 세컨드 브레인 — 말하면 메모가 됩니다',
        lang: 'ko',
        start_url: '/',
        display: 'standalone',
        orientation: 'portrait',
        background_color: '#1A1A2E',
        theme_color: '#7c3aed',
        icons: [
          {
            src: '/icon-192.png',
            sizes: '192x192',
            type: 'image/png',
          },
          {
            src: '/icon-512.png',
            sizes: '512x512',
            type: 'image/png',
          },
          {
            src: '/icon-512.png',
            sizes: '512x512',
            type: 'image/png',
            purpose: 'maskable',
          },
        ],
      },
      workbox: {
        // 정적 자산(앱 셸)만 캐싱. Firebase API/Firestore 요청은 캐싱에서 제외.
        globPatterns: ['**/*.{js,css,html,ico,png,svg,woff2}'],
        navigateFallback: '/index.html',
        navigateFallbackDenylist: [
          // Firebase 관련 외부 엔드포인트는 SW 인터셉트 제외
          /^\/api\//,
        ],
        runtimeCaching: [
          {
            // Firebase Auth / Firestore / Storage 등 외부 API: NetworkOnly
            urlPattern: /^https:\/\/(firestore|identitytoolkit|securetoken)\.googleapis\.com\//,
            handler: 'NetworkOnly',
          },
          {
            // Firebase Storage
            urlPattern: /^https:\/\/firebasestorage\.googleapis\.com\//,
            handler: 'NetworkOnly',
          },
          {
            // Google Fonts (옵션)
            urlPattern: /^https:\/\/fonts\.(googleapis|gstatic)\.com\//,
            handler: 'CacheFirst',
            options: {
              cacheName: 'google-fonts',
              expiration: { maxEntries: 20, maxAgeSeconds: 60 * 60 * 24 * 365 },
            },
          },
        ],
      },
      devOptions: {
        // dev 서버에서도 SW 동작 확인 가능
        enabled: false,
      },
    }),
  ],
})
