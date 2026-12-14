// Opt-in browser smoke test. A local Next server must use this test-only secret;
// browser API responses are fixtures, not real ATI or a production database.
// ASSISTANT_BROWSER_URL=http://127.0.0.1:3000 CHROMIUM_EXECUTABLE_PATH=/path/to/chromium node --test tests/assistant-browser.test.mjs
import test from "node:test"
import assert from "node:assert/strict"
import { createHmac } from "node:crypto"
import { createRequire } from "node:module"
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
    const allOrders = [...orders, replacement]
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
      status: "new",
      fromPoint: o.pickup.point,
      toPoint: o.delivery.point,
    }))
    const points = Object.fromEntries(
      allOrders.map((o) => [`order-${o.id}`, { fromPoint: o.pickup.point, toPoint: o.delivery.point }])
    )
    const patches = []
    const planRequests = []
    let replacementAttempts = 0
    let dispatched = null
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
    await page.route("**/api/**", async (request) => {
      const path = new URL(request.request().url()).pathname
      const method = request.request().method()
      let body = {}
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
              status: "available",
              fuelConsumptionPer100: 22,
            },
          ],
        }
      else if (path === "/api/drivers")
        body = { drivers: [{ id: "driver", name: "Иван", status: "available", vehicleId: "truck" }] }
      else if (path === "/api/orders" && method === "GET") body = { orders: [] }
      else if (path === "/api/ati/cities/points")
        body = { points: { ярославль: base.point, "нижний новгород": nn.point, казань: kazan.point } }
      else if (path === "/api/logist/routing/plan") {
        const payload = request.request().postDataJSON()
        planRequests.push(payload)
        if (payload.excludeIds.includes("return")) replacementAttempts++
        body =
          payload.excludeIds.includes("return") && replacementAttempts === 1
            ? { ok: true, perVehicle: [{ ...result, recommended: null, variants: [], rejected: [] }] }
            : payload.excludeIds.includes("return")
              ? {
                  ok: true,
                  perVehicle: [
                    { ...replacementResult, recommended: replacementPlan, variants: [replacementPlan], rejected: [] },
                  ],
                }
              : { ok: true, perVehicle: [{ ...result, recommended: plan, variants: [plan], rejected: [] }] }
      } else if (path === "/api/routes/prepare") {
        const { items } = request.request().postDataJSON()
        patches.push(...items)
        body = {
          success: true,
          orders: items.map((item) => ({ id: `order-${item.id}`, updatedAt: new Date().toISOString() })),
        }
      } else if (path === "/api/routes/estimate")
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
      else if (path === "/api/routes" && method === "POST") {
        dispatched = request.request().postDataJSON()
        body = { success: true, route: { id: "new-route" } }
      }
      await request.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify(body) })
    })
    try {
      await page.goto(`${url}/lm/routes/assistant`, { waitUntil: "domcontentloaded" })
      await page.getByRole("button", { name: "Построить маршрут" }).waitFor({ state: "visible", timeout: 90000 })
      await page.getByRole("button", { name: "Построить маршрут" }).click()
      await page.getByText("Порядок погрузок и выгрузок").waitFor({ timeout: 30000 })
      for (let i = 0; i < 2; i++) {
        await page.getByRole("button", { name: "Договорились", exact: true }).nth(i).click()
        const dialog = page.getByRole("dialog")
        await dialog.getByLabel("Сумма за рейс, ₽").fill(String([75000, 115000][i]))
        await dialog.getByRole("button", { name: "Подтвердить договорённость" }).click()
      }
      const rebuildResponse = page.waitForResponse(
        (response) =>
          response.url().includes("/api/logist/routing/plan") &&
          response.request().postDataJSON()?.excludeIds?.includes("return")
      )
      await page.getByRole("button", { name: "Отказ", exact: true }).nth(2).click()
      await rebuildResponse
      await page
        .getByText(/Не удалось подобрать замену/)
        .first()
        .waitFor({ timeout: 15000 })
      assert.equal(dispatched, null)
      assert.equal(await page.getByText(/груз останется при пересборке/).count(), 2)
      const secondResponse = page.waitForResponse(
        (response) =>
          response.url().includes("/api/logist/routing/plan") &&
          response.request().postDataJSON()?.excludeIds?.includes("return")
      )
      await page.getByRole("button", { name: "Пересобрать маршрут" }).click()
      await secondResponse
      await page.getByText("Компания replacement").first().waitFor({ timeout: 15000 })
      const rebuild = planRequests.find((request) => request.excludeIds.includes("return"))
      assert.deepEqual(new Set(rebuild.keepIds), new Set(["nn", "kzn"]))
      assert.deepEqual(
        new Map(rebuild.agreedPrices.map(({ id, amount }) => [id, amount])),
        new Map([
          ["nn", 75000],
          ["kzn", 115000],
        ])
      )
      await page.getByRole("button", { name: "Договорились", exact: true }).nth(2).click()
      await page.getByRole("dialog").getByLabel("Сумма за рейс, ₽").fill("120000")
      await page.getByRole("dialog").getByRole("button", { name: "Подтвердить договорённость" }).click()
      assert.equal(dispatched, null)
      await page.getByLabel("Водитель рейса").selectOption("driver")
      await page.getByRole("button", { name: "Отправить машину" }).click()
      await page.getByRole("alertdialog").getByText("Подготовить заказы к расчёту?").waitFor()
      await page.getByRole("button", { name: "Назад без сохранения" }).click()
      assert.equal(patches.length, 0, "отмена подготовки ничего не сохраняет")
      assert.equal(dispatched, null)
      await page.getByRole("button", { name: "Отправить машину" }).click()
      await page.getByRole("button", { name: "Сохранить и рассчитать" }).click()
      await page.getByRole("alertdialog").getByText("Подтвердите отправку машины").waitFor({ timeout: 15000 })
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
      await page.getByRole("button", { name: "Договорились", exact: true }).first().click()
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
      await page
        .getByRole("alertdialog")
        .getByText(/Проверьте требуемый кузов/)
        .waitFor()
      await page.getByRole("button", { name: "Создать и отправить рейс" }).click()
      await page.waitForFunction(() => location.pathname.includes("new-route"), { timeout: 10000 }).catch(() => {})
      assert.equal(dispatched?.driverId, "driver")
      assert.equal(dispatched?.manualRoute?.expectedQuote?.revenue, 311000)
      assert.equal(dispatched?.manualRoute?.expectedWarnings?.length, 4)
      assert.equal(dispatched?.manualRoute?.expectedPoints?.length, 6)
      assert.deepEqual(errors, [])
    } finally {
      await browser.close()
    }
  }
)
