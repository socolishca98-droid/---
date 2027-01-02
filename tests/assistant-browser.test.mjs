// Opt-in browser smoke test. A local Next server must use this test-only secret;
// browser API responses are fixtures, not real ATI or a production database.
// ASSISTANT_BROWSER_URL=http://127.0.0.1:3000 CHROMIUM_EXECUTABLE_PATH=/path/to/chromium node --test tests/assistant-browser.test.mjs
import test from "node:test"
import assert from "node:assert/strict"
import { createHmac } from "node:crypto"
import { createRequire } from "node:module"
import { mkdirSync } from "node:fs"
import { join } from "node:path"
import { chromium } from "playwright"
const require = createRequire(import.meta.url)
const url = process.env.ASSISTANT_BROWSER_URL
const executablePath = process.env.CHROMIUM_EXECUTABLE_PATH

function testToken() {
  const enc = (v) => Buffer.from(JSON.stringify(v)).toString("base64url")
  const now = Math.floor(Date.now() / 1000)
  const data = `${enc({ alg: "HS256", typ: "JWT" })}.${enc({ sub: "test-user", jti: "test-session", role: "logist", kind: "staff", iat: now, exp: now + 600 })}`
  return `${data}.${createHmac("sha256", "local-interface-test-secret-0123456789abcdef").update(data).digest("base64url")}`
}

async function assertMobileLayout(target) {
  await target.locator(".welcome-splash").waitFor({ state: "hidden", timeout: 10000 })
  // Check actual controls in both normal and enlarged layouts, not just
  // document width. A fixed header/dock must not cover route controls.
  for (const width of [320, 360, 390]) {
    await target.setViewportSize({ width, height: 844 })
    for (const zoom of [1, 1.25]) {
      await target.evaluate((value) => {
        document.body.style.zoom = String(value)
      }, zoom)
      const problems = await target.evaluate(() => {
        const elements = [...document.querySelectorAll("button, input, select, textarea, a")].filter((el) => {
          const style = getComputedStyle(el),
            r = el.getBoundingClientRect()
          if (el.closest("details:not([open])") || el.closest("[data-lm-bottom-nav]")) return false
          return (
            style.display !== "none" &&
            style.visibility !== "hidden" &&
            r.width > 0 &&
            r.height > 0 &&
            el.getClientRects().length > 0
          )
        })
        const overlap = []
        for (let i = 0; i < elements.length; i++)
          for (let j = i + 1; j < elements.length; j++) {
            const a = elements[i],
              b = elements[j]
            if (a.contains(b) || b.contains(a)) continue
            const x = a.getBoundingClientRect(),
              y = b.getBoundingClientRect()
            if (
              Math.min(x.right, y.right) - Math.max(x.left, y.left) > 2 &&
              Math.min(x.bottom, y.bottom) - Math.max(x.top, y.top) > 2
            )
              overlap.push(`${a.textContent?.trim().slice(0, 30)} / ${b.textContent?.trim().slice(0, 30)}`)
          }
        return {
          width: document.documentElement.scrollWidth,
          viewport: window.innerWidth,
          overlap,
          overflow: [...document.querySelectorAll("body *")]
            .filter((el) => el.getBoundingClientRect().right > window.innerWidth + 1)
            .slice(0, 12)
            .map((el) => [
              el.tagName,
              el.className?.toString().slice(0, 120),
              Math.round(el.getBoundingClientRect().right),
            ]),
        }
      })
      assert.ok(
        problems.width <= problems.viewport + 1,
        `${width}/${zoom}: horizontal overflow ${problems.width} ${JSON.stringify(problems.overflow)}`
      )
      assert.deepEqual(problems.overlap, [], `${width}/${zoom}: controls overlap`)
    }
  }
  await target.evaluate(() => {
    document.body.style.zoom = "1"
  })
  await target.setViewportSize({ width: 390, height: 844 })
}

test(
  "экран помощника: реальные согласованные ставки, выбор водителя и подтверждение перед отправкой",
  { skip: !url || !executablePath, timeout: 180000 },
  async () => {
    const parsed = new URL(url)
    assert.ok(
      ["127.0.0.1", "localhost", "::1", "[::1]"].includes(parsed.hostname),
      "Only a local test server is allowed"
    )
    const R = require("../.test-build/lib/routing/index.js")
    const city = (id, lat, lng) => ({ id, city: id, region: null, timeZone: "Europe/Moscow", point: { lat, lng } })
    const base = city("Ярославль", 57.626, 39.884),
      nn = city("Нижний Новгород", 56.3269, 44.0059),
      kazan = city("Казань", 55.7963, 49.1088)
    const vehicle = {
      id: "truck",
      organisationId: "org-a",
      plate: "ТЕСТ",
      homeBase: base,
      capacityKg: 10000,
      capacityM3: 40,
      body: ["tent"],
      consumptionLPer100: 22,
      status: "available",
      cost: {
        fuelPricePerL: 65,
        driverPay: { kind: "perShift", perShift: 6000 },
        maintenancePerKm: 5,
        tiresPerKm: 2,
        tollsPerKm: 0,
        otherPerKm: 1,
        fixedPerDay: 0,
      },
    }
    const makeOrder = (id, pickup, delivery, weightKg, volumeM3, amount) => ({
      id,
      organisationId: "org-a",
      pickup,
      delivery,
      weightKg,
      volumeM3,
      bodyRequired: ["tent"],
      rate: { amount, status: "CONFIRMED" },
      window: { pickup: {}, delivery: {} },
      exchangeKm: null,
    })
    const orders = [
      makeOrder("nn", base, nn, 4000, 15, 70000),
      makeOrder("kzn", base, kazan, 5000, 20, 110000),
      makeOrder("return", kazan, base, 8000, 30, 120000),
    ]
    const settings = {
      ...R.DEFAULT_SETTINGS,
      maxRouteHours: 180,
      startRadiusKm: 100,
      pickupDetourKm: 150,
      maxConcurrentOrders: 2,
      minContributionPerKm: 0,
      returnMode: "preferred",
    }
    const result = await R.planVehicle({ orders, vehicles: [vehicle], settings, regions: [], now: new Date() }, vehicle)
    const plan = result.variants.find(
      (p) => p.orderIds.length === 3 && p.capacity.some((s) => s.items.includes("nn") && s.items.includes("kzn"))
    )
    assert.ok(plan, "fixture route exists")
    const routeWarnings = Array.from({ length: 12 }, (_, index) => `Тестовое предупреждение маршрута ${index + 1}`)
    const planWithWarnings = { ...plan, warnings: routeWarnings }
    const replacement = makeOrder("replacement", kazan, base, 8000, 30, 118000)
    const replacementOrders = [orders[0], orders[1], replacement]
    const replacementResult = await R.planVehicle(
      { orders: replacementOrders, vehicles: [vehicle], settings, regions: [], now: new Date() },
      vehicle
    )
    const replacementPlan = replacementResult.variants.find(
      (p) => p.orderIds.length === 3 && p.orderIds.includes("replacement")
    )
    assert.ok(replacementPlan, "fixture replacement route exists")
    const anotherOutbound = makeOrder("extra", base, nn, 3000, 10, 60000)
    const allOrders = [...orders, replacement, anotherOutbound]
    const rows = allOrders.map((o) => ({
      id: o.id,
      atiLoadId: o.id,
      routeFrom: o.pickup.city,
      routeTo: o.delivery.city,
      weight: o.weightKg,
      volume: o.volumeM3,
      cargoType: "Тестовый груз",
      price: o.rate.amount,
      vatIncluded: false,
      distance: 400,
      loadingDate: o.id === "nn" ? "2035-01-15T08:30:00.000Z" : null,
      truckType: o.id === "nn" ? "тент" : null,
      firmName: `Компания ${o.id}`,
      contactPhone: null,
      scannedAt: "2026-11-20T09:15:00.000Z",
      status: "new",
      fromPoint: o.pickup.point,
      toPoint: o.delivery.point,
    }))
    const points = Object.fromEntries(
      allOrders.map((o) => [`order-${o.id}`, { fromPoint: o.pickup.point, toPoint: o.delivery.point }])
    )
    const patches = []
    const planRequests = []
    const contactRequests = []
    let replacementAttempts = 0
    let forceOpen = false
    let fleetStatus = "available"
    let delayPlan = false
    let delayPoints = false
    let failContact = false
    let dispatched = null
    let lastEstimate = null
    let serverDraft = null
    let serverRevision = null
    let revisionCounter = 0
    const browser = await chromium.launch({
      executablePath,
      headless: true,
      args: ["--no-sandbox", "--disable-dev-shm-usage"],
    })
    const context = await browser.newContext({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 1 })
    const page = await context.newPage()
    const errors = []
    page.on("pageerror", (error) => errors.push(error.message))
    await context.addCookies([
      { name: "loginex_staff_session", value: testToken(), domain: parsed.hostname, path: "/", httpOnly: true },
    ])
    if (process.env.ASSISTANT_CAPTURE_DIR) {
      // No maps, telemetry, ATI or other internet requests during capture.
      await context.route("**/*", async (route) => {
        const target = new URL(route.request().url())
        if (target.origin === parsed.origin) await route.continue()
        else await route.abort()
      })
    }
    await context.route("**/api/**", async (request) => {
      const path = new URL(request.request().url()).pathname
      const method = request.request().method()
      let body = {}
      let responseStatus = 200
      if (path === "/api/auth/session")
        body = {
          success: true,
          session: {
            user: { id: "test-user", name: "Логист", role: "logist" },
            organization: { id: "org-a", name: "Тест" },
          },
        }
      else if (path === "/api/auth/csrf") body = { success: true, token: "test" }
      else if (path === "/api/fleet/settings")
        body = {
          settings: {
            baseAddress: base.city,
            baseLat: base.point.lat,
            baseLng: base.point.lng,
            operatingCostPerKm: 20,
          },
        }
      else if (path === "/api/ati/loads") body = { items: rows, total: rows.length, stale: false }
      else if (path === "/api/vehicles")
        body = {
          vehicles: [
            {
              id: "truck",
              plate: "ТЕСТ",
              type: "тент",
              capacity: 10000,
              volume: 40,
              status: fleetStatus,
              fuelConsumptionPer100: 22,
            },
          ],
        }
      else if (path === "/api/drivers")
        body = { drivers: [{ id: "driver", name: "Иван", status: "available", vehicleId: "truck" }] }
      else if (path === "/api/orders" && method === "GET") body = { orders: [] }
      else if (path === "/api/ati/cities/points") {
        if (delayPoints) await new Promise((resolve) => setTimeout(resolve, 8000))
        body = { points: { ярославль: base.point, "нижний новгород": nn.point, казань: kazan.point } }
      } else if (path === "/api/logist/routing/draft") {
        if (method === "GET") body = { draft: serverDraft, revision: serverRevision }
        else {
          const payload = request.request().postDataJSON()
          if (payload.revision !== serverRevision) {
            responseStatus = 409
            body = { error: "Черновик изменён в другом окне", code: "draft_conflict" }
          } else if (method === "DELETE") {
            serverDraft = null
            serverRevision = null
            body = { success: true }
          } else {
            serverDraft = payload.draft
            serverRevision = `revision-${++revisionCounter}`
            body = { revision: serverRevision }
          }
        }
      } else if (path === "/api/logist/routing/plan") {
        if (delayPlan) await new Promise((resolve) => setTimeout(resolve, 2000))
        const payload = request.request().postDataJSON()
        planRequests.push(payload)
        if (payload.excludeIds.includes("return")) replacementAttempts++
        const openPlan = { ...planWithWarnings, returned: { ...planWithWarnings.returned, kind: "none" } }
        body = forceOpen
          ? { ok: true, perVehicle: [{ ...result, recommended: openPlan, variants: [openPlan], rejected: [] }] }
          : payload.contactableOnly && planRequests.length === 1
            ? { ok: false, message: "Нет грузов с известным телефоном. Откройте контакт в ATI и повторите подбор." }
            : payload.excludeIds.includes("return") && replacementAttempts === 1
              ? { ok: true, perVehicle: [{ ...result, recommended: null, variants: [], rejected: [] }] }
              : payload.excludeIds.includes("return")
                ? {
                    ok: true,
                    perVehicle: [
                      { ...replacementResult, recommended: replacementPlan, variants: [replacementPlan], rejected: [] },
                    ],
                  }
                : {
                    ok: true,
                    perVehicle: [
                      {
                        ...result,
                        recommended: planWithWarnings,
                        variants: [planWithWarnings, replacementPlan],
                        rejected: [],
                      },
                    ],
                  }
        if (body.ok) body.contactPhones = allOrders.map((order) => ({ id: order.id, phone: "+79161234567" }))
      } else if (path === "/api/logist/routing/draft-loads") {
        const { ids } = request.request().postDataJSON()
        body = {
          loads: rows
            .filter((row) => ids.includes(row.id))
            .map((row) => ({
              id: row.id,
              loadId: row.atiLoadId,
              fromCity: row.routeFrom,
              toCity: row.routeTo,
              weightKg: row.weight,
              volumeM3: row.volume,
              cargoType: row.cargoType,
              truckType: row.truckType,
              priceRub: row.price,
              priceWithNds: null,
              distanceKm: row.distance,
              firmName: row.firmName,
              firmUrl: null,
              contactPhone: contactRequests.some((item) => item.cacheId === row.id) ? "+79161234567" : null,
              scannedAt: row.scannedAt,
              loadingDate: row.loadingDate,
              status: row.status,
              fromPoint: row.fromPoint,
              toPoint: row.toPoint,
            })),
        }
      } else if (path === "/api/ati/loads/contacts") {
        contactRequests.push(request.request().postDataJSON())
        const stored = rows.find((row) => row.id === contactRequests.at(-1).cacheId)
        if (failContact) {
          responseStatus = 422
          body = { success: false, error: "ATI не передала контакт этого груза." }
        } else {
          if (stored) stored.contactPhone = "+79161234567"
          body = { success: true, phone: "+79161234567", name: "Фрахтователь" }
        }
      } else if (path === "/api/routes/prepare") {
        const { items } = request.request().postDataJSON()
        patches.push(...items)
        body = {
          success: true,
          orders: items.map((item) => ({ id: `order-${item.id}`, updatedAt: new Date().toISOString() })),
        }
      } else if (path === "/api/routes/estimate") {
        lastEstimate = request.request().postDataJSON()
        body = {
          success: true,
          ok: true,
          orderPlaces: points,
          plan: {
            warnings: [
              "Предупреждение один.",
              "Предупреждение два.",
              "Предупреждение три.",
              "Проверьте требуемый кузов.",
            ],
            economics: {
              revenue: patches.slice(-3).reduce((sum, item) => sum + item.agreedPrice, 0),
              knownCostRub: 120000,
              netCommittedRub: patches.slice(-3).reduce((sum, item) => sum + item.agreedPrice, 0) - 120000,
              totalKm: 2000,
              status: "preliminary",
            },
          },
        }
      } else if (path === "/api/routes" && method === "POST") {
        dispatched = request.request().postDataJSON()
        body = { success: true, route: { id: "new-route" } }
      }
      await request.fulfill({ status: responseStatus, contentType: "application/json", body: JSON.stringify(body) })
    })
    try {
      if (process.env.ASSISTANT_CAPTURE_DIR) {
        const directory = process.env.ASSISTANT_CAPTURE_DIR
        mkdirSync(directory, { recursive: true })
        const capture = (name) =>
          page.screenshot({ path: join(directory, `${name}.png`), fullPage: true, animations: "disabled" })
        await page.goto(`${url}/lm/routes/assistant`, { waitUntil: "domcontentloaded" })
        await page.getByRole("button", { name: "Собрать маршрут" }).waitFor({ timeout: 90000 })
        // Explicit synthetic start: do not depend on the base-settings request
        // completing before a still-hydrating page exposes its button.
        await page.getByLabel("Адрес или город старта").fill("Ярославль")
        await page.locator(".welcome-splash").waitFor({ state: "hidden", timeout: 10000 })
        await capture("01-setup")
        await page.getByRole("button", { name: "Собрать маршрут" }).click()
        await page.getByText("Маршрут по плечам").waitFor({ timeout: 30000 })
        await capture("02-result")
        const breakdown = page
          .locator("details.assistant-breakdown")
          .filter({ hasText: "Доход, расходы и точность расчёта" })
        await breakdown.locator("summary").click()
        await breakdown.getByText(/километры: дорожные/).waitFor()
        await capture("03-details")
        await breakdown.locator("summary").click()
        const legs = page.locator("section").filter({ hasText: "Маршрут по плечам" })
        await legs.getByRole("button", { name: "Отказ", exact: true }).nth(2).click()
        await page
          .getByText(/Не удалось подобрать замену/)
          .first()
          .waitFor({ timeout: 30000 })
        await capture("04-declined")
        rows.length = 0
        serverDraft = null
        serverRevision = null
        const empty = await context.newPage()
        await empty.goto(`${url}/lm/routes/assistant`, { waitUntil: "domcontentloaded" })
        await empty.getByText(/Нет свежих грузов со ставкой/).waitFor({ timeout: 90000 })
        await empty.locator(".welcome-splash").waitFor({ state: "hidden", timeout: 10000 })
        await empty.screenshot({ path: join(directory, "05-empty.png"), fullPage: true, animations: "disabled" })
        await empty.close()
        assert.deepEqual(errors, [])
        return
      }
      // An unpriced listing stays visible before a route exists. It becomes a
      // planning input only after an explicit agreement, never an automatic quote.
      rows.push({
        ...rows[0],
        id: "unpriced",
        atiLoadId: "unpriced",
        price: 0,
        priceStatus: "NEGOTIATION_REQUIRED",
        priceDisplay: {
          headline: "≈ 95 000 ₽",
          statusLabel: "Расчёт по аналогам",
          details: ["основание: 4 аналога"],
          confirmed: false,
          hasAmount: true,
        },
        loadingDate: null,
        firmName: "Оченьдлинноеназваниефрахтователя".repeat(4),
      })
      const unpriced = await context.newPage()
      await unpriced.goto(`${url}/lm/routes/assistant`, { waitUntil: "domcontentloaded" })
      await unpriced.getByRole("button", { name: "Собрать маршрут" }).waitFor({ timeout: 90000 })
      await unpriced.locator(".assistant-setup-extra > summary").click()
      const unpricedPanel = unpriced
        .locator(".assistant-setup-unpriced details")
        .filter({ hasText: "Грузы без ставки" })
      const unpricedActionBox = await unpriced.getByRole("button", { name: "Собрать маршрут" }).boundingBox()
      const unpricedBox = await unpricedPanel.boundingBox()
      assert.ok(unpricedBox.y > unpricedActionBox.y, "грузы без ставки не перекрывают настройки и основное действие")
      await unpricedPanel.locator(":scope > summary").click()
      await assertMobileLayout(unpriced)
      await unpricedPanel.getByText(/Ориентир: ≈ 95 000 ₽ — не подтверждён/).waitFor()
      await unpricedPanel.getByText(/Оценка не входит в подтверждённую выручку/).waitFor()
      await unpricedPanel.getByText("Основание оценки").click()
      await unpricedPanel.getByText("основание: 4 аналога").waitFor()
      await unpricedPanel.getByRole("button", { name: "Ввести согласованную ставку" }).click()
      const rateDialog = unpriced.getByRole("dialog")
      await rateDialog.getByLabel("Сумма за рейс, ₽").fill("125000")
      await rateDialog.getByRole("button", { name: "Подтвердить договорённость" }).click()
      await unpricedPanel.getByText(/согласовано 125/).waitFor()
      const unpricedPlan = unpriced.waitForResponse((response) => response.url().includes("/api/logist/routing/plan"))
      await unpricedPanel.getByRole("button", { name: "Построить с согласованными ставками" }).click()
      await unpricedPlan
      assert.deepEqual(planRequests.at(-1).agreedPrices, [{ id: "unpriced", amount: 125000 }])
      assert.ok(planRequests.at(-1).keepIds.includes("unpriced"))
      await unpriced.close()
      rows.pop()
      serverDraft = null
      serverRevision = null
      planRequests.length = 0

      // A busy vehicle is never silently presented as the selected truck.
      fleetStatus = "in_use"
      const busyFleet = await context.newPage()
      await busyFleet.goto(`${url}/lm/routes/assistant`, { waitUntil: "domcontentloaded" })
      await busyFleet.getByText(/Все машины заняты или на ТО/).waitFor({ timeout: 90000 })
      assert.equal(await busyFleet.getByRole("button", { name: "Собрать маршрут" }).isDisabled(), true)
      await busyFleet.close()
      fleetStatus = "available"

      // A deliberately open fixture: an explicit one-way choice survives a
      // rebuild and remains visibly open. API replies are mocked here.
      forceOpen = true
      const open = await context.newPage()
      await open.goto(`${url}/lm/routes/assistant`, { waitUntil: "domcontentloaded" })
      await open.getByRole("button", { name: "Собрать маршрут" }).waitFor({ timeout: 90000 })
      await open.waitForFunction(() =>
        Array.from(document.querySelectorAll("input")).some((input) => input.value === "Ярославль")
      )
      await open.getByRole("button", { name: "Собрать маршрут" }).click()
      await open.getByRole("button", { name: "Рассмотреть рейс без возврата" }).click({ timeout: 30000 })
      await open.getByText(/Открытый рейс: возврат машины не включён/).waitFor({ timeout: 30000 })
      assert.equal(planRequests.at(-1).allowOneWay, true)
      const openRebuild = open.waitForResponse(
        (response) => new URL(response.url()).pathname === "/api/logist/routing/plan"
      )
      await open.getByRole("button", { name: "Пересобрать маршрут" }).click()
      await openRebuild
      await open.getByText(/Открытый рейс: возврат машины не включён/).waitFor({ timeout: 30000 })
      assert.equal(planRequests.at(-1).allowOneWay, true, "пересборка не отменяет выбор открытого рейса")
      assert.equal(planRequests.at(-1).horizonHours, 72)
      await open.close()
      forceOpen = false
      planRequests.length = 0
      // Browser contract: a distinct destination is sent to planning; the
      // fixture API does not itself prove the destination calculation.
      const preview = await context.newPage()
      await preview.goto(`${url}/lm/routes/assistant`, { waitUntil: "domcontentloaded" })
      await preview.getByRole("button", { name: "Собрать маршрут" }).waitFor({ state: "visible", timeout: 90000 })
      await preview.waitForFunction(() =>
        Array.from(document.querySelectorAll("input")).some((input) => input.value === "Ярославль")
      )
      await preview.locator(".assistant-setup-extra > summary").click()
      const nearby = preview.locator(".assistant-setup-loads")
      await nearby.locator("button").first().click()
      const loadSheet = preview.getByRole("dialog")
      await loadSheet.getByText(/Пробег и расходы, включая подъезд/).waitFor()
      assert.equal(await loadSheet.getByText(/Останется после топлива/).count(), 0)
      await loadSheet.getByRole("button", { name: "Закрыть", exact: true }).click()
      const deadlineBox = await preview.getByLabel("Вернуть машину не позднее (необязательно)").boundingBox()
      const actionBox = await preview.getByRole("button", { name: "Собрать маршрут" }).boundingBox()
      const listBox = await preview.getByText("Грузы рядом со стартом").boundingBox()
      assert.ok(actionBox.y > deadlineBox.y && listBox.y > actionBox.y, "на телефоне действие следует за настройками")
      await preview.setViewportSize({ width: 1440, height: 900 })
      const wideDeadline = await preview.getByLabel("Вернуть машину не позднее (необязательно)").boundingBox()
      const wideAction = await preview.getByRole("button", { name: "Собрать маршрут" }).boundingBox()
      assert.ok(
        wideAction.x >= wideDeadline.x + wideDeadline.width,
        "на компьютере действие расположено рядом с настройками"
      )
      await preview.setViewportSize({ width: 390, height: 844 })
      await preview.getByLabel("Куда вернуть машину").fill("Казань")
      delayPlan = true
      await preview.getByRole("button", { name: "Собрать маршрут" }).click()
      await preview.getByText("Строим маршрут", { exact: true }).waitFor()
      const dock = preview.locator("[data-lm-bottom-nav]")
      const firstDock = await dock.boundingBox()
      await preview.evaluate(() => window.scrollTo(0, 300))
      await preview.waitForTimeout(600)
      const nextDock = await dock.boundingBox()
      assert.ok(
        Math.abs(firstDock.y - nextDock.y) < 1,
        `навигация не двигается во время построения и прокрутки: ${JSON.stringify({ firstDock, nextDock })}`
      )
      await preview.getByText("Маршрут по плечам").waitFor({ timeout: 30000 })
      delayPlan = false
      await preview.getByText("Остаток после известных расходов").waitFor()
      await preview.getByText(/Это не итоговая прибыль/).waitFor()
      assert.match(
        await preview.locator(".assistant-result-summary").innerText(),
        /[+−].*₽/,
        "сумма видна, но не названа прибылью"
      )
      const resultSummaryBox = await preview.locator(".assistant-result-summary").boundingBox()
      const routeMapBox = await preview.locator(".assistant-result-map").boundingBox()
      const routeLegsBox = await preview.locator(".assistant-result-legs").boundingBox()
      assert.ok(
        resultSummaryBox.y < routeMapBox.y && routeMapBox.y < routeLegsBox.y,
        "план поездки перед карточками грузов"
      )
      await preview.setViewportSize({ width: 1440, height: 900 })
      const wideSummaryBox = await preview.locator(".assistant-result-summary").boundingBox()
      const wideMapBox = await preview.locator(".assistant-result-map").boundingBox()
      assert.ok(
        wideMapBox.x >= wideSummaryBox.x + wideSummaryBox.width,
        "карта находится рядом с расчётом на компьютере"
      )
      await preview.setViewportSize({ width: 390, height: 844 })
      const itinerary = preview.getByRole("list", { name: "Последовательность маршрута" })
      assert.equal(
        await itinerary.locator("li").count(),
        plan.stops.filter((stop) => stop.kind !== "return").length + 2
      )
      assert.match(await itinerary.locator("li").first().innerText(), /Старт\s+Ярославль/)
      assert.match(await itinerary.locator("li").last().innerText(), /Возврат\s+Казань/)
      assert.equal(planRequests.at(-1).start.city, "Ярославль")
      assert.deepEqual(planRequests.at(-1).destination, { city: "Казань", point: kazan.point })
      await preview.getByText(/Возврат в Казань ≈/).waitFor()
      await preview.getByText(/Время приблизительное, показано по часовому поясу вашего устройства/).waitFor()
      const breakdown = preview.locator("details.assistant-breakdown")
      await breakdown.locator("summary").click()
      await breakdown.getByText(/километры: дорожные/).waitFor()
      await breakdown.locator("summary").click()
      await assertMobileLayout(preview)
      await preview.close()
      planRequests.length = 0
      await page.goto(`${url}/lm/routes/assistant`, { waitUntil: "domcontentloaded" })
      await page.getByRole("button", { name: "Собрать маршрут" }).waitFor({ state: "visible", timeout: 90000 })
      await page.waitForFunction(() =>
        Array.from(document.querySelectorAll("input")).some((input) => input.value === "Ярославль")
      )
      const deadlineLocal = await page.evaluate(() => {
        const d = new Date(Date.now() + 72 * 3600000)
        const p = (v) => String(v).padStart(2, "0")
        return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}T${p(d.getHours())}:${p(d.getMinutes())}`
      })
      await page.getByLabel("Вернуть машину не позднее (необязательно)").fill(deadlineLocal)
      const deadlineIso = await page.evaluate((value) => new Date(value).toISOString(), deadlineLocal)
      await page.getByRole("button", { name: "Собрать маршрут" }).click()
      await page.getByText("Маршрут по плечам").waitFor({ timeout: 30000 })
      assert.equal(contactRequests.length, 0, "подбор не открывает контакты автоматически")
      assert.equal(planRequests[0].returnBy, deadlineIso)
      assert.equal(planRequests[0].contactableOnly, false, "неизвестные контакты не исключают груз")
      await page.getByText("Предварительная цепочка", { exact: false }).first().waitFor()
      await page.getByText(/Телефоны указаны: 0 из 3/).waitFor()
      await page.getByText(/Ограничения дорог для грузовика и фактическое время отдыха водителя не проверены/).waitFor()
      assert.equal(
        await page.getByText(/Получен 20\.11\.2026, 12:15 МСК/).count(),
        3,
        "видно время каждого наблюдения, а не обещание наличия"
      )
      const reload = page.waitForResponse((response) => new URL(response.url()).pathname === "/api/ati/loads")
      await page.getByRole("button", { name: "Обновить", exact: true }).click()
      await reload
      await page.waitForTimeout(1000)
      assert.equal(planRequests.length, 1, "обновление списка не пересобирает по таймеру со старыми данными")
      await page.getByText("Другие варианты этого выезда").waitFor()
      await page.getByRole("button", { name: /Сборная перевозка/ }).click()
      await page.getByText("Компания replacement").first().waitFor()
      await page.getByRole("button", { name: /Рекомендация/ }).click()
      await page.getByText("Компания return").first().waitFor()
      const legs = page.locator("section").filter({ hasText: "Маршрут по плечам" })
      await page.getByRole("button", { name: "Отправить машину" }).click()
      await page.getByText("Сначала проверьте телефон для каждого груза").waitFor()
      assert.equal(patches.length, 0, "нельзя отправить цепочку с неизвестными телефонами")
      const calls = page.locator(".assistant-result-calls")
      assert.equal(
        await calls.getByRole("button", { name: "Контакты", exact: true }).count(),
        3,
        "кнопка контакта доступна и без ссылки на фирму"
      )
      failContact = true
      const failedContact = page.waitForResponse((r) => r.url().includes("/api/ati/loads/contacts"))
      await legs.getByRole("button", { name: "Контакты", exact: true }).first().click()
      await failedContact
      await legs.getByRole("alert").filter({ hasText: "ATI не передала контакт этого груза" }).waitFor()
      await legs
        .getByText(/Номер можно ввести вручную/)
        .first()
        .waitFor()
      failContact = false
      for (let i = 0; i < 3; i++) {
        const response = page.waitForResponse((r) => r.url().includes("/api/ati/loads/contacts"))
        await legs.getByRole("button", { name: "Контакты", exact: true }).first().click()
        await response
        await page.waitForFunction((n) => document.body.innerText.includes(`Телефоны указаны: ${n} из 3`), i + 1)
      }
      assert.equal(contactRequests.length, 4, "каждое нажатие запрашивает один контакт")
      assert.equal(
        await legs.getByRole("link", { name: "+79161234567" }).count(),
        3,
        "полученный номер виден, а не спрятан за кнопкой звонка"
      )
      assert.equal(planRequests.length, 1, "контакты открываются без повторной сборки")
      const lookup = page.locator("details").filter({ hasText: "Открыть контакты других грузов" })
      await lookup.locator(":scope > summary").click()
      const oneContact = page.waitForResponse((response) => response.url().includes("/api/ati/loads/contacts"))
      await lookup.getByRole("button", { name: "Показать контакт" }).first().click()
      await oneContact
      assert.equal(contactRequests.length, 5, "отдельный груз — только по отдельному нажатию")
      const manual = lookup.locator("details").filter({ hasText: "Ввести номер вручную" }).first()
      await manual.locator("summary").click()
      await manual.getByRole("textbox").fill("+7 916 111-22-33")
      const manualResponse = page.waitForResponse((response) => response.url().includes("/api/ati/loads/contacts"))
      await manual.getByRole("button", { name: "Сохранить" }).click()
      await manualResponse
      assert.equal(contactRequests.at(-1).manualPhone, "+7 916 111-22-33")
      const warningDetails = page.locator("details").filter({ hasText: "Что проверить" })
      const summary = warningDetails.locator("summary")
      await summary.waitFor({ state: "visible" })
      assert.equal(await summary.innerText(), "Что проверить · 12")
      assert.equal(await warningDetails.getAttribute("open"), null, "предупреждения свёрнуты по умолчанию")
      assert.ok((await warningDetails.boundingBox()).height <= 64, "предупреждения не занимают экран")
      assert.equal(await warningDetails.getByText(routeWarnings[0], { exact: true }).isVisible(), false)
      await summary.click()
      for (const warning of routeWarnings)
        assert.equal(await warningDetails.getByText(warning, { exact: true }).count(), 1)
      assert.equal(await warningDetails.getByText(routeWarnings[0], { exact: true }).isVisible(), true)
      await summary.click()
      assert.equal(await warningDetails.getAttribute("open"), null)
      for (let i = 0; i < 2; i++) {
        await legs.getByRole("button", { name: "Договорились", exact: true }).nth(i).click()
        const dialog = page.getByRole("dialog")
        await dialog.getByLabel("Сумма за рейс, ₽").fill(String([75000, 115000][i]))
        await dialog.getByRole("button", { name: "Подтвердить договорённость" }).click()
      }
      // A real page reload must not erase the two entered rates. Recovery
      // re-reads the selected rows and requires explicit reconfirmation.
      await page.waitForFunction(() => {
        const key = Object.keys(sessionStorage).find((item) => item.startsWith("assistant-draft-v1:"))
        if (!key) return false
        const draft = JSON.parse(sessionStorage.getItem(key))
        return Object.keys(draft.prices).length === 2
      })
      await page.getByText("Черновик сохранён на сервере и в этой вкладке; это не сохранённые заказы.").waitFor()
      // A new tab starts with no local draft, like another device.
      const other = await context.newPage()
      await other.goto(`${url}/lm/routes/assistant`, { waitUntil: "domcontentloaded" })
      await other.getByRole("button", { name: "Восстановить с сервера" }).click()
      await other.getByText(/Черновик восстановлен\./).waitFor()
      await other.getByText("Черновик сохранён на сервере и в этой вкладке; это не сохранённые заказы.").waitFor()
      await other.close()
      // The first tab still has an older revision. Its next edit must conflict,
      // retaining both copies rather than overwriting the other tab.
      const savedByOther = structuredClone(serverDraft)
      await legs.getByRole("button", { name: "Договорились", exact: true }).nth(2).click()
      await page.getByRole("dialog").getByLabel("Сумма за рейс, ₽").fill("120000")
      await page.getByRole("dialog").getByRole("button", { name: "Подтвердить договорённость" }).click()
      await page.getByText(/Черновик изменён в другом окне/).waitFor()
      assert.deepEqual(serverDraft, savedByOther, "конфликт не перезаписывает серверную копию")
      assert.equal(
        Object.keys(
          JSON.parse(
            await page.evaluate(() =>
              sessionStorage.getItem(Object.keys(sessionStorage).find((key) => key.startsWith("assistant-draft-v1:")))
            )
          ).prices
        ).length,
        3
      )
      // Discard only this tab's copy; the server copy remains recoverable.
      await page.evaluate(() => {
        for (const key of Object.keys(sessionStorage))
          if (key.startsWith("assistant-draft-v1:")) sessionStorage.removeItem(key)
      })
      await page.reload({ waitUntil: "domcontentloaded" })
      await page.getByRole("button", { name: "Восстановить с сервера" }).click()
      await page.getByText(/Черновик восстановлен\./).waitFor()
      await page.getByText("Черновик сохранён на сервере и в этой вкладке; это не сохранённые заказы.").waitFor()
      await page.reload({ waitUntil: "domcontentloaded" })
      await page.getByRole("button", { name: "Восстановить черновик" }).click()
      await page.getByText(/Черновик восстановлен\./).waitFor()
      assert.equal(await page.getByLabel("Вернуть машину не позднее (необязательно)").inputValue(), deadlineLocal)
      await page.getByRole("button", { name: "Собрать маршрут" }).click()
      await page.getByText("Маршрут по плечам").waitFor({ timeout: 30000 })
      const recoveredRequest = planRequests.at(-1)
      assert.deepEqual(new Set(recoveredRequest.keepIds), new Set(["nn", "kzn"]))
      assert.equal(
        recoveredRequest.agreedPrices.length,
        0,
        "до повторного подтверждения ставки не выдаются за согласованные"
      )
      for (let i = 0; i < 2; i++) {
        await legs.getByRole("button", { name: "Договорились", exact: true }).nth(i).click()
        const dialog = page.getByRole("dialog")
        assert.equal(await dialog.getByLabel("Сумма за рейс, ₽").inputValue(), String([75000, 115000][i]))
        await dialog.getByRole("button", { name: "Подтвердить договорённость" }).click()
      }
      await page.getByRole("button", { name: /Сборная перевозка/ }).click()
      await page.getByText("Компания replacement").first().waitFor()
      assert.equal(
        await page.getByText(/груз останется при пересборке/).count(),
        2,
        "согласования общих грузов сохраняются при переключении"
      )
      await page.getByRole("button", { name: /Рекомендация/ }).click()
      await page.getByText("Компания return").first().waitFor()
      // A list refresh can still be geocoding when a dispatcher declines.
      // Rebuilding must use the available points instead of waiting 150 seconds.
      delayPoints = true
      const pendingPoints = page.waitForRequest(
        (request) => new URL(request.url()).pathname === "/api/ati/cities/points"
      )
      await page.getByRole("button", { name: "Обновить", exact: true }).click()
      await pendingPoints
      delayPoints = false
      delayPlan = true
      const rebuildRequest = page.waitForRequest(
        (request) =>
          request.url().includes("/api/logist/routing/plan") && request.postDataJSON()?.excludeIds?.includes("return"),
        { timeout: 4000 }
      )
      const rebuildResponse = page.waitForResponse(
        (response) =>
          response.url().includes("/api/logist/routing/plan") &&
          response.request().postDataJSON()?.excludeIds?.includes("return")
      )
      await legs.getByRole("button", { name: "Отказ", exact: true }).nth(2).click()
      await legs.getByText("Отказ отмечен. Ищем замену…").waitFor({ timeout: 1500 })
      await rebuildRequest
      await rebuildResponse
      delayPlan = false
      await page
        .getByText(/Не удалось подобрать замену/)
        .first()
        .waitFor({ timeout: 15000 })
      await legs.getByText(/Не удалось подобрать замену/).waitFor()
      assert.equal(dispatched, null)
      assert.equal(await page.getByText(/груз останется при пересборке/).count(), 2)
      await page.getByRole("button", { name: "Отправить машину" }).click()
      await page.getByText("Маршрут содержит исключённый груз или ещё пересчитывается").waitFor()
      assert.equal(patches.length, 0, "старый маршрут после отказа не отправляется")
      const secondResponse = page.waitForResponse(
        (response) =>
          response.url().includes("/api/logist/routing/plan") &&
          response.request().postDataJSON()?.excludeIds?.includes("return")
      )
      await page.getByRole("button", { name: "Пересобрать маршрут" }).click()
      await secondResponse
      await page.getByText("Компания replacement").first().waitFor({ timeout: 15000 })
      const rebuild = planRequests.find((request) => request.excludeIds.includes("return"))
      assert.equal(
        rebuild.horizonHours,
        72,
        "отказ и пересборка не подменяют выбранный лимит длительностью старого маршрута"
      )
      assert.equal(planRequests.filter((request) => request.excludeIds.includes("return")).at(-1).horizonHours, 72)
      assert.deepEqual(new Set(rebuild.keepIds), new Set(["nn", "kzn"]))
      assert.deepEqual(
        new Map(rebuild.agreedPrices.map(({ id, amount }) => [id, amount])),
        new Map([
          ["nn", 75000],
          ["kzn", 115000],
        ])
      )
      if (await legs.getByRole("button", { name: "Контакты", exact: true }).count()) {
        const contact = page.waitForResponse((r) => r.url().includes("/api/ati/loads/contacts"))
        await legs.getByRole("button", { name: "Контакты", exact: true }).click()
        await contact
      }
      await page.getByText(/Телефоны указаны: 3 из 3/).waitFor()
      await legs.getByRole("button", { name: "Договорились", exact: true }).nth(2).click()
      await page.getByRole("dialog").getByLabel("Сумма за рейс, ₽").fill("120000")
      await page.getByRole("dialog").getByRole("button", { name: "Подтвердить договорённость" }).click()
      assert.equal(dispatched, null)
      await page.getByLabel("Водитель рейса").selectOption("driver")
      await page.clock.setFixedTime(new Date(Date.parse(deadlineIso) + 1000))
      await page.getByRole("button", { name: "Отправить машину" }).click()
      await page
        .getByText(/Срок завершения уже прошёл/)
        .first()
        .waitFor()
      assert.equal(patches.length, 0, "прошедший срок не запускает подготовку заказов")
      assert.equal(dispatched, null)
      await page.clock.setFixedTime(new Date())
      await page.getByRole("button", { name: "Отправить машину" }).click()
      await page.getByRole("alertdialog").getByText("Подготовить заказы к расчёту?").waitFor()
      await page.clock.setFixedTime(new Date(Date.parse(deadlineIso) + 1000))
      await page.getByRole("button", { name: "Сохранить и рассчитать" }).click()
      await page.waitForFunction(() => !document.querySelector('[role="alertdialog"]'))
      assert.equal(patches.length, 0, "срок перепроверяется после ожидания подтверждения")
      assert.equal(dispatched, null)
      await page.clock.setFixedTime(new Date())
      await page.getByRole("button", { name: "Отправить машину" }).click()
      await page.getByRole("alertdialog").getByText("Подготовить заказы к расчёту?").waitFor()
      await page.getByRole("button", { name: "Назад без сохранения" }).click()
      assert.equal(patches.length, 0, "отмена подготовки ничего не сохраняет")
      assert.equal(dispatched, null)
      await page.getByRole("button", { name: "Отправить машину" }).click()
      await page.getByRole("button", { name: "Сохранить и рассчитать" }).click()
      await page.getByRole("alertdialog").getByText("Подтвердите отправку машины").waitFor({ timeout: 15000 })
      await page
        .getByRole("alertdialog")
        .getByText(/Ограничения дорог для грузовика/)
        .waitFor()
      assert.equal(dispatched, null, "рейс не создаётся до окончательного подтверждения")
      assert.deepEqual(
        patches.map((p) => p.agreedPrice),
        [75000, 115000, 120000]
      )
      for (const item of patches) {
        const row = rows.find((candidate) => candidate.id === item.id)
        assert.ok(row)
        assert.equal(item.source, "cache")
        assert.deepEqual(
          item.expectedCargo,
          {
            routeFrom: row.routeFrom,
            routeTo: row.routeTo,
            weight: row.weight,
            volume: row.volume,
            truckType: row.truckType,
            loadingDate: row.loadingDate,
          },
          "браузер передаёт точный снимок видимого груза, в том числе null и дату"
        )
      }
      await page.getByRole("button", { name: "Проверить ещё раз" }).click()
      assert.equal(dispatched, null, "отмена после подготовки не создаёт рейс")
      await legs.getByRole("button", { name: "Договорились", exact: true }).first().click()
      await page.getByRole("dialog").getByLabel("Сумма за рейс, ₽").fill("76000")
      await page.getByRole("dialog").getByRole("button", { name: "Подтвердить договорённость" }).click()
      await page.getByRole("button", { name: "Отправить машину" }).click()
      await page.getByRole("button", { name: "Сохранить и рассчитать" }).click()
      await page.getByRole("alertdialog").getByText("Подтвердите отправку машины").waitFor({ timeout: 15000 })
      assert.deepEqual(
        patches.map((p) => p.agreedPrice),
        [75000, 115000, 120000, 76000, 115000, 120000]
      )
      assert.equal(patches[3].previousAgreedPrice, 75000)
      assert.ok(patches[3].expectedOrderId)
      for (const warning of [
        "Предупреждение один.",
        "Предупреждение два.",
        "Предупреждение три.",
        "Проверьте требуемый кузов.",
      ]) {
        await page.getByRole("alertdialog").getByText(warning, { exact: false }).waitFor()
      }
      await page.getByRole("button", { name: "Создать и отправить рейс" }).click()
      await page.waitForFunction(() => location.pathname.includes("new-route"), { timeout: 10000 }).catch(() => {})
      assert.equal(lastEstimate?.returnBy, deadlineIso)
      assert.equal(dispatched?.manualRoute?.returnBy, deadlineIso)
      assert.equal(dispatched?.driverId, "driver")
      assert.equal(dispatched?.manualRoute?.expectedQuote?.revenue, 311000)
      assert.equal(dispatched?.manualRoute?.expectedWarnings?.length, 4)
      assert.equal(dispatched?.manualRoute?.expectedPoints?.length, 6)
      assert.deepEqual(errors, [])
      // A missing required cargo must not silently disappear, and an interrupted
      // dispatch requires acknowledgement before any recovery request.
      await page.goto(`${url}/lm/routes/assistant`, { waitUntil: "domcontentloaded" })
      await page.evaluate(() => {
        sessionStorage.setItem(
          "assistant-draft-v1:org-a:test-user",
          JSON.stringify({
            version: 1,
            savedAt: new Date().toISOString(),
            startCity: "Ярославль",
            vehicleId: "truck",
            maxHours: 72,
            detourKm: 150,
            startRadiusKm: 300,
            keepIds: ["missing"],
            excludeIds: [],
            prices: { missing: 50000 },
            dispatchUncertain: false,
          })
        )
      })
      await page.reload({ waitUntil: "domcontentloaded" })
      await page.getByRole("button", { name: "Восстановить черновик" }).click()
      await page
        .getByRole("alert")
        .getByText(/Не найдены или уже недоступны обязательные грузы/)
        .waitFor()
      assert.ok(
        await page.evaluate(() => sessionStorage.getItem("assistant-draft-v1:org-a:test-user")),
        "ошибка не стирает черновик"
      )
      await page.evaluate(() => {
        const key = "assistant-draft-v1:org-a:test-user"
        const draft = JSON.parse(sessionStorage.getItem(key))
        draft.keepIds = ["nn"]
        draft.prices = { nn: 75000 }
        draft.excludeIds = ["return"]
        draft.dispatchUncertain = true
        sessionStorage.setItem(key, JSON.stringify(draft))
      })
      await page.reload({ waitUntil: "domcontentloaded" })
      await page.getByText(/Предыдущая подготовка или отправка могла завершиться/).waitFor()
      page.once("dialog", (dialog) => dialog.dismiss())
      await page.getByRole("button", { name: "Восстановить черновик" }).click()
      assert.equal(
        await page.getByRole("button", { name: "Восстановить черновик" }).count(),
        1,
        "без проверки рейсов восстановление не начинается"
      )
      page.once("dialog", (dialog) => dialog.accept())
      await page.getByRole("button", { name: "Восстановить черновик" }).click()
      await page.getByText(/Черновик восстановлен\./).waitFor()
      await page.getByRole("button", { name: "Собрать маршрут" }).click()
      await page.getByText("Компания replacement").first().waitFor({ timeout: 30000 })
      assert.deepEqual(
        planRequests.at(-1).excludeIds,
        ["return"],
        "исключённый груз не возвращается после восстановления"
      )
    } finally {
      await browser.close()
    }
  }
)
