// Preserve the visual shell and the operational entry points across mobile roles.
import test from "node:test"
import assert from "node:assert/strict"
import { readFileSync, readdirSync } from "node:fs"
import { join } from "node:path"

const source = (path) => readFileSync(new URL(`../${path}`, import.meta.url), "utf8")
function pages(dir) {
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const path = join(dir, entry.name)
    return entry.isDirectory() ? pages(path) : entry.name === "page.tsx" ? [path] : []
  })
}

test("все страницы логиста и водителя находятся внутри общей тематической оболочки", () => {
  const logLayout = source("app/lm/layout.tsx")
  const logChrome = source("components/logist-mobile/chrome.tsx")
  const driverLayout = source("app/m/layout.tsx")
  assert.match(logLayout, /<LogistMobileChrome>\{children\}<\/LogistMobileChrome>/)
  assert.match(logChrome, /<AmbientNetwork\s*\/>/)
  assert.match(driverLayout, /driver-workspace/)
  assert.match(driverLayout, /<AmbientNetwork\s*\/>/)
  assert.match(driverLayout, /\{children\}/)
  for (const path of pages("app/m")) {
    if (path === "app/m/login/page.tsx") continue // The existing dedicated 3D login stays intact.
    assert.match(readFileSync(path, "utf8"), /driver-page/, path)
  }
})

test("навигация обеих ролей сохраняет действия, указывает активную страницу и безопасную зону", () => {
  const driver = source("components/driver-mobile/bottom-nav.tsx")
  const logist = source("components/logist-mobile/bottom-nav.tsx")
  for (const href of ["/m", "/m/orders", "/m/photo", "/m/nearby", "/m/profile"]) {
    assert.ok(driver.includes(`href: "${href}"`), href)
  }
  assert.match(driver, /aria-current=\{isActive \? "page" : undefined\}/)
  assert.match(driver, /safe-area-inset-bottom/)
  assert.match(logist, /aria-current=\{active \? "page" : undefined\}/)
  assert.match(logist, /safe-area-inset-bottom/)
})

test("декоративный фон не блокирует действия и уважает уменьшение движения", () => {
  const css = source("app/lm/mobile-polish.css")
  const network = source("components/logist-mobile/ambient-network.tsx")
  const driverCss = source("app/m/driver-polish.css")
  assert.match(network, /aria-hidden="true"/)
  assert.match(css, /\.lm-network\s*\{[^}]*pointer-events:\s*none/)
  assert.match(css, /prefers-reduced-motion: reduce/)
  assert.match(driverCss, /prefers-reduced-motion: reduce/)
  assert.match(driverCss, /focus-visible/)
})

test("шторки, камера и управление маршрутом не отключены при изменении оформления", () => {
  const sheet = source("components/logist-mobile/sheet.tsx")
  const photo = source("app/m/photo/page.tsx")
  const manual = source("app/lm/routes/manual/page.tsx")
  assert.match(sheet, /createPortal/)
  assert.match(sheet, /onClose/)
  assert.match(photo, /capture|upload/i)
  assert.match(manual, /setEstimateAttempt/)
  assert.match(manual, /operations/)
})

test("оба сборщика используют одинаковый переключатель, сохраняя отдельные режимы", () => {
  const manual = source("app/lm/routes/manual/page.tsx")
  const assistant = source("app/lm/routes/assistant/page.tsx")
  const modes = source("components/logist-mobile/builder-mode-tabs.tsx")
  assert.match(manual, /<BuilderModeTabs active="manual"/)
  assert.match(assistant, /<BuilderModeTabs active="assistant"/)
  assert.match(modes, /href: "\/lm\/routes\/manual"/)
  assert.match(modes, /href: "\/lm\/routes\/assistant"/)
  assert.match(modes, /aria-current/)
  assert.match(modes, /event.preventDefault/)
  assert.match(assistant, /confirmLeave=\{phase !== "setup"\}/)
  assert.match(manual, /onClick=\{createRoute\}|createManualRoute|saveRoute/)
  assert.match(assistant, /runBuild\(/)
})

test("липкие фильтры учитывают настоящую высоту шапки и safe area", () => {
  const css = source("app/lm/mobile-polish.css")
  assert.match(css, /--lm-header-height: calc\(69px/)
  assert.match(css, /--lm-header-height: calc\(73px/)
  assert.match(source("components/logist-mobile/app-header.tsx"), /new ResizeObserver\(update\)/)
  for (const path of pages("app/lm")) {
    const text = readFileSync(path, "utf8")
    assert.doesNotMatch(text, /top-\[calc\(57px\+env\(safe-area-inset-top\)\)\]/, path)
  }
})

test("редактируемый белый бланк сохраняется при печати без мобильной навигации", () => {
  const doc = source("app/lm/orders/[id]/doc/page.tsx")
  const chrome = source("components/logist-mobile/chrome.tsx")
  assert.match(doc, /contentEditable/)
  assert.match(doc, /window\.print\(\)/)
  assert.match(doc, /bg-white p-4 text-zinc-900/)
  assert.match(doc, /print:overflow-visible/)
  assert.match(chrome, /print:hidden/)
  assert.match(chrome, /print:pb-0/)
})
