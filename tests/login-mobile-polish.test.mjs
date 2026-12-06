import test from "node:test"
import assert from "node:assert/strict"
import { readFileSync } from "node:fs"

const source = (path) => readFileSync(new URL(`../${path}`, import.meta.url), "utf8")

test("оба входа оставляют живой мир и доступны без скрытой фиксированной формы", () => {
  const world = source("components/visual/login-world.tsx")
  const css = source("components/visual/login-polish.css")
  for (const file of ["components/login-form.tsx", "components/driver-login-form.tsx"]) {
    assert.match(source(file), /responsivePanel/)
    assert.match(source(file), /login-input/)
    assert.match(source(file), /login-submit/)
  }
  assert.match(world, /useState<"far" \| "approaching" \| "here" \| "past">\("far"\)/)
  assert.match(world, /Коснитесь экрана — войти/)
  assert.match(world, /responsivePanel && phase === "far"/)
  assert.match(world, /data-login-world/)
  assert.match(world, /data-login-responsive/)
  assert.match(world, /data-login-panel/)
  assert.match(css, /min-height: 100dvh/)
  assert.match(css, /safe-area-inset-bottom/)
  assert.match(css, /prefers-reduced-motion: reduce/)
})

test("ссылки и функции входа, восстановления и возврата владельца остаются доступными", () => {
  const staff = source("components/login-form.tsx")
  const driver = source("components/driver-login-form.tsx")
  assert.match(staff, /login\(email\.trim\(\), password\)/)
  assert.match(staff, /needsPasswordChange/)
  for (const href of ["/forgot-password", "/register", "/m/login"]) assert.ok(staff.includes(`href="${href}"`))
  assert.match(driver, /login\(phone\.trim\(\), password\)/)
  assert.match(driver, /href="\/login"/)
  assert.match(driver, /returnToPanel/)
  assert.match(driver, /data-driver-cookie/)
  assert.match(driver, /data-live-clock/)
  assert.match(driver, /changePassword=1/)
  assert.match(driver, /role="alert"/)
})
