// eslint.config.mjs — ESLint 9 (flat config) для Loginex TMS.
// Базовый набор — официальный next/core-web-vitals + next/typescript.
// Локальные правила — только против реальных ошибок; стилистика
// (длинные строки, кавычки) остаётся на Prettier/код-ревью.
import next from "eslint-config-next"
import tseslint from "@typescript-eslint/eslint-plugin"
import reactHooks from "eslint-plugin-react-hooks"

export default [
  ...next,
  {
    ignores: [
      ".next/**",
      ".test-build/**",
      ".test-isolation/**",
      "coverage/**",
      "out/**",
      "node_modules/**",
      "public/**",
      "next-env.d.ts",
      "audit/**",
      "**/*.d.ts",
    ],
  },
  {
    plugins: {
      "@typescript-eslint": tseslint,
      "react-hooks": reactHooks,
    },
    rules: {
      // Строгая типизация включена в tsconfig; any — осознанный escape hatch,
      // но виден в отчёте линтера.
      "@typescript-eslint/no-explicit-any": "warn",
      "react-hooks/exhaustive-deps": "warn",
      // React Compiler-ар правила из next/core-web-vitals писались под новый
      // компилятор: они отмечают массовые осознанные паттерны этой кодовой базы
      // (setState в эффекте с сокетами/опросом, Date.now() в рендере и т.п.).
      // Чинить их — отдельный рефакторинг; сейчас они предупреждения, не блокер.
      "react-hooks/set-state-in-effect": "warn",
      "react-hooks/purity": "warn",
      "react-hooks/preserve-manual-memoization": "warn",
      "react-hooks/refs": "warn",
      "react-hooks/immutability": "warn",
      // 202 мест: мёртвый код накапливался годами. Не блокируем CI,
      // но список виден каждому запуску lint — повод для постепенной чистки.
      "@typescript-eslint/no-unused-vars": [
        "warn",
        { argsIgnorePattern: "^_", varsIgnorePattern: "^_", caughtErrorsIgnorePattern: "^_" },
      ],
    },
  },
]
