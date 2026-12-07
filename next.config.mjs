// next.config.mjs - P0 hardened + P2-2 Sentry
import { withSentryConfig } from "@sentry/nextjs/config"

/** @type {import('next').NextConfig} */
const nextConfig = {
  // Dev-ресурсы (HMR/чанки) Next.js 16 отдаёт только разрешённым origin'ам.
  // Песочница и локальная проверка ходят на 127.0.0.1 и localhost — без этого
  // в headless-браузере не выполняется клиентский JS (нет гидратации).
  allowedDevOrigins: ["127.0.0.1", "localhost"],
  // standalone нужен для Docker: там свой сервер (node .next/standalone/server.js).
  // На Vercel он не только не нужен, но и ломает деплой: сборщик Vercel читает
  // .next/next-server.js.nft.json, который Next 16.3 в standalone-режиме больше
  // не пишет (vercel/next.js#96646). Vercel при сборке выставляет VERCEL=1.
  output: process.env.VERCEL ? undefined : 'standalone',
  typescript: {
    ignoreBuildErrors: false, // P1-1: strict - no implicit any allowed
  },
  images: {
    unoptimized: true,
  },
  reactStrictMode: true,
  // tesseract.js запускает воркер из своей папки в node_modules. Внутри
  // сборки Next (standalone/трейсинг) путь к воркеру ломается — «Cannot find
  // module .../tesseract.js/src/worker-script/node/index.js». Поэтому пакет
  // оставляем внешним: он подключается из node_modules как есть.
  serverExternalPackages: ["tesseract.js"],
  experimental: {
    optimizePackageImports: ['lucide-react', '@dnd-kit/core', '@dnd-kit/sortable'],
  },
  // Security-заголовки на все ответы. CSP осознанно допускает inline-скрипты
  // (Next.js отдаёт RSC-пакет inline; вынесение требует nonce-интеграции) и
  // любые https-картинки/соединения: карты (CARTO/OSM), Sentry, push-сервисы
  // браузера живут на чужих хостах и белый список быстро расходится с реальностью.
  // Главное, что даёт политика: object-src нет, чужой фрейм — нет,
  // base-uri/form-action только свой origin. Строгий script-src включить
  // можно будет после переноса inline-скриптов layout.tsx во внешние файлы.
  async headers() {
    const isProd = process.env.NODE_ENV === "production"
    const csp = [
      "default-src 'self'",
      // Tesseract загружает код воркера с jsDelivr; для его WASM нужен
      // wasm-unsafe-eval. Это не разрешает выполнение строк как JavaScript.
      "script-src 'self' 'unsafe-inline' 'wasm-unsafe-eval' https://cdn.jsdelivr.net",
      "style-src 'self' 'unsafe-inline'",
      "img-src 'self' data: blob: https:",
      "font-src 'self' data:",
      "connect-src 'self' https:",
      "worker-src 'self' blob:",
      "manifest-src 'self'",
      "object-src 'none'",
      "base-uri 'self'",
      "form-action 'self'",
      "frame-ancestors 'self'",
    ].join("; ")
    const headers = [
      { key: "Content-Security-Policy", value: csp },
      { key: "X-Content-Type-Options", value: "nosniff" },
      { key: "X-Frame-Options", value: "SAMEORIGIN" },
      { key: "Referrer-Policy", value: "strict-origin-when-cross-origin" },
      { key: "Permissions-Policy", value: "camera=(self), microphone=(), geolocation=(self)" },
      { key: "Cross-Origin-Opener-Policy", value: "same-origin-allow-popups" },
      ...(isProd
        ? [{ key: "Strict-Transport-Security", value: "max-age=63072000; includeSubDomains; preload" }]
        : []),
    ]
    return [{ source: "/:path*", headers }]
  },
}

const sentryWebpackPluginOptions = {
  silent: true, // Suppresses all logs
  org: process.env.SENTRY_ORG,
  project: process.env.SENTRY_PROJECT,
  // Only upload sourcemaps in production if auth token present
  authToken: process.env.SENTRY_AUTH_TOKEN,
}

export default process.env.SENTRY_DSN || process.env.NEXT_PUBLIC_SENTRY_DSN
  ? withSentryConfig(nextConfig, sentryWebpackPluginOptions)
  : nextConfig
