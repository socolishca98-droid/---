// Guard the main entry points through the mobile visual refresh.
import test from "node:test"
import assert from "node:assert/strict"
import { readFileSync } from "node:fs"

const source = (path) => readFileSync(new URL(`../${path}`, import.meta.url), "utf8")

test("orders keeps creation, exchange, search and both filter levels", () => {
  const page = source("app/lm/orders/page.tsx")
  assert.match(page, /href="\/lm\/orders\/new"/)
  assert.match(page, /href="\/lm\/search"/)
  assert.match(page, /Посмотреть на АТИ\.СУ/)
  assert.match(page, /setQuery\(event\.target\.value\)/)
  assert.match(page, /ORDER_VIEWS\.map/)
  assert.match(page, /<StageStrip/)
  assert.match(page, /resetFilters/)
})

test("routes has one assistant entry and retains history and route tabs", () => {
  const page = source("app/lm/routes/page.tsx")
  assert.equal((page.match(/href="\/lm\/routes\/assistant"/g) ?? []).length, 1)
  assert.match(page, /href="\/lm\/history"/)
  assert.match(page, /TABS\.map/)
  assert.match(page, /href=\{`\/lm\/routes\/\$\{route\.id\}`\}/)
  assert.match(page, /href=\{tel\}/)
})

test("bottom navigation retains every section and identifies the current page", () => {
  const nav = source("components/logist-mobile/bottom-nav.tsx")
  for (const href of ["/lm", "/lm/orders", "/lm/routes", "/lm/map", "/lm/more"]) {
    assert.ok(nav.includes(`href: "${href}"`), href)
  }
  assert.match(nav, /aria-current=\{active \? "page" : undefined\}/)
})

test("ambient motion and navigation transitions respect reduced motion", () => {
  const css = source("app/lm/mobile-polish.css")
  const chrome = source("components/logist-mobile/chrome.tsx")
  const nav = source("components/logist-mobile/bottom-nav.tsx")
  assert.match(chrome, /key=\{pathname\}/)
  assert.match(chrome, /lm-ambient--warm/)
  assert.match(nav, /lm-dock-indicator/)
  assert.match(css, /prefers-reduced-motion: reduce/)
  assert.match(css, /\.lm-ambient,\s*\.lm-screen\s*\{\s*animation: none;/)
  assert.match(css, /\.lm-dock-indicator[\s\S]*transition: none;/)
})

test("drivers and clients retain search, filters, details and contact actions", () => {
  const drivers = source("app/lm/drivers/page.tsx")
  const clients = source("app/lm/clients/page.tsx")
  assert.match(drivers, /FILTERS\.map/)
  assert.match(drivers, /aria-pressed=\{filter === item\.id\}/)
  assert.match(drivers, /href=\{tel\}/)
  assert.match(drivers, /href=\{wa\}/)
  assert.match(clients, /setQuery\(event\.target\.value\)/)
  assert.match(clients, /href=\{`\/lm\/clients\/\$\{client\.id\}`\}/)
  assert.match(clients, /href=\{tel\}/)
})

test("payments and exchange preserve their controls during the redesign", () => {
  const payments = source("app/lm/payments/page.tsx")
  const exchange = source("app/lm/search/page.tsx")
  assert.match(payments, /setPeriod\(key\)/)
  assert.match(payments, /setTab\(key\)/)
  assert.doesNotMatch(payments, /markPaid\(/)
  assert.match(payments, /#payment-ledger/)
  assert.match(exchange, /setTab\("base"\)/)
  assert.match(exchange, /setTab\("live"\)/)
  assert.match(exchange, /runHarvester\(/)
  assert.match(exchange, /runLiveSearch\(/)
  assert.match(exchange, /takeLoad\(/)
})

test("fleet and notifications keep their operations", () => {
  const fleet = source("app/lm/fleet/page.tsx")
  const notifications = source("app/lm/notifications/page.tsx")
  assert.match(fleet, /setTab\(item\.id\)/)
  assert.match(fleet, /setVehicleDialogOpen\(true\)/)
  assert.match(fleet, /setRepairOpen\(true\)/)
  assert.match(fleet, /href="\/lm\/fuel"/)
  assert.match(notifications, /void open\(item\)/)
  assert.match(notifications, /void markAll\(\)/)
  assert.match(notifications, /void clearAll\(\)/)
})

test("order cards retain key information without forcing unrelated facts into one row", () => {
  const card = source("components/logist-mobile/order-card.tsx")
  assert.match(card, /orderTitle\(order\)/)
  assert.match(card, /shortCity\(order\.routeFrom\)/)
  assert.match(card, /shortCity\(order\.routeTo\)/)
  assert.match(card, /formatMoney\(price\)/)
  assert.match(card, /deadline\.text/)
  assert.match(card, /paymentTypeLabel\(order\.paymentType\)/)
  assert.match(card, /hint\.text/)
  assert.match(card, /flex-wrap/)
})

test("operational counters show their real initial value", () => {
  const number = source("components/visual/animated-number.tsx")
  const home = source("app/lm/page.tsx")
  const ui = source("components/logist-mobile/ui.tsx")
  assert.match(number, /startFromValue && Number\.isFinite\(value\) \? value : 0/)
  assert.match(home, /value=\{action\.count\}[^>]*startFromValue/)
  assert.match(ui, /value=\{value\} startFromValue/)
})

test("the decorative transport network is noninteractive and respects reduced motion", () => {
  const network = source("components/logist-mobile/ambient-network.tsx")
  const chrome = source("components/logist-mobile/chrome.tsx")
  const css = source("app/lm/mobile-polish.css")
  assert.match(chrome, /<AmbientNetwork\s*\/>/)
  assert.match(network, /aria-hidden="true"/)
  assert.match(network, /focusable="false"/)
  assert.match(css, /\.lm-network\s*\{[^}]*pointer-events:\s*none/)
  assert.match(css, /@media \(prefers-reduced-motion: reduce\)\s*\{\s*\.lm-network-flow,[\s\S]*?animation:\s*none/)
})

test("chat keeps search and driver links; manual assembly keeps both modes", () => {
  const chat = source("app/lm/chat/page.tsx")
  const manual = source("app/lm/routes/manual/page.tsx")
  assert.match(chat, /setQuery\(event\.target\.value\)/)
  assert.match(chat, /href=\{`\/lm\/chat\/\$\{driver\.id\}`\}/)
  assert.match(manual, /<BuilderModeTabs active="manual"/)
  assert.match(source("components/logist-mobile/builder-mode-tabs.tsx"), /href: "\/lm\/routes\/assistant"/)
  assert.match(manual, /createRoute|createManualRoute|saveRoute/)
})

test("fleet matches assignments by id and manual planning explains unknown coordinates", () => {
  const fleet = source("app/lm/fleet/page.tsx")
  const manual = source("app/lm/routes/manual/page.tsx")
  const detail = source("app/lm/routes/[id]/page.tsx")
  assert.match(fleet, /driverByVehicleId\.get\(vehicle\.id\)/)
  assert.match(fleet, /map\.set\(driver\.vehicleId, driver\)/)
  assert.match(manual, /setUnresolvedPlaces\(failure\.unresolved \?\? \[\]\)/)
  assert.match(manual, /place\.raw/)
  assert.match(manual, /ориентировочные точки/)
  assert.match(manual, /driverForSelectedVehicle\(vehicle\.id, current, drivers\)/)
  assert.match(manual, /if \(vehicleOccupant && driverId\)/)
  assert.match(manual, /window\.confirm/)
  assert.match(detail, /driver\.vehicleId !== vehicleId/)
})
