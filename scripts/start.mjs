// scripts/start.mjs
//
// Продакшен-запуск Loginex TMS.
//
// Почему не «next start»: проект собирается с `output: 'standalone'` (см.
// next.config.mjs — всё, кроме Vercel), а `next start` такой конфиг не
// поддерживает: Next сам об этом предупреждает и статика/роуты могут
// отвечать не так. Правильный вход после standalone-сборки —
// `node .next/standalone/server.js`.
//
// Что делает скрипт:
//   1. собирает standalone, если его нет → подсказывает команду сборки и выходит с кодом 1;
//   2. догоняет public/ и .next/static в standalone (Next кладёт туда код,
//      но не статику — без этого /login отдаёт 200, а стили/скрипты 404);
//   3. запускает server.js с HOST/PORT (0.0.0.0:3000 по умолчанию) и ждёт его код выхода.
//
// На Vercel сборка идёт без standalone — там запуск делает платформа, скрипт
// делегирует на `next start`.
import { existsSync, cpSync, mkdirSync } from "node:fs"
import { join } from "node:path"
import { spawn } from "node:child_process"
import { fileURLToPath } from "node:url"

const root = join(fileURLToPath(import.meta.url), "..", "..")
const standaloneEntry = join(root, ".next", "standalone", "server.js")

// Standalone-сервер не читает .env сам — подхватываем тем же загрузчиком,
// что и next dev (готовые значения в окружении он не перетирает).
try {
  // @next/env — CommonJS: именованный импорт из ESM может быть undefined,
  // поэтому берём через createRequire
  const { createRequire } = await import("node:module")
  const require = createRequire(join(root, "package.json"))
  const { loadEnvConfig } = require("@next/env")
  loadEnvConfig(root)
} catch {
  // нет @next/env — пусть переменные придут из окружения как есть
}

function run(command, args) {
  const child = spawn(command, args, {
    stdio: "inherit",
    env: {
      ...process.env,
      PORT: process.env.PORT ?? "3000",
      HOSTNAME: process.env.HOSTNAME ?? "0.0.0.0",
    },
  })
  for (const signal of ["SIGINT", "SIGTERM"]) {
    process.on(signal, () => child.kill(signal))
  }
  child.on("exit", (code, signal) => {
    if (signal) process.exit(1)
    process.exit(code ?? 0)
  })
}

if (!existsSync(standaloneEntry)) {
  if (process.env.VERCEL) {
    run("npx", ["next", "start", "-p", process.env.PORT ?? "3000", "-H", process.env.HOSTNAME ?? "0.0.0.0"])
  } else {
    console.error(
      [
        "✗ Не найден .next/standalone/server.js — приложение не собрано.",
        "  Соберите: npm run build:safe",
        "  и повторите: npm run start",
      ].join("\n")
    )
    process.exit(1)
  }
} else {
  // standalone-бандл не включает public/ и .next/static — кладём их рядом ровно один раз
  const publicTarget = join(root, ".next", "standalone", "public")
  if (!existsSync(publicTarget)) {
    mkdirSync(publicTarget, { recursive: true })
    cpSync(join(root, "public"), publicTarget, { recursive: true })
    console.log("• .next/standalone/public дополнен из public/")
  }
  const staticTarget = join(root, ".next", "standalone", ".next", "static")
  if (!existsSync(staticTarget)) {
    mkdirSync(join(root, ".next", "standalone", ".next"), { recursive: true })
    cpSync(join(root, ".next", "static"), staticTarget, { recursive: true })
    console.log("• .next/standalone/.next/static дополнен из .next/static/")
  }
  run("node", [standaloneEntry])
}
