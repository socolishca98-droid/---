import { renderToStaticMarkup } from "react-dom/server"
import { expect, it } from "vitest"
import { RestCard, type RestCardProps } from "@/components/driver-mobile/rest-card"

const base: RestCardProps = {
  resting: false,
  waitingRest: false,
  historyIncomplete: false,
  hasActiveTrip: false,
  restDue: false,
  drivingMinutes: 0,
  minutesToRest: 270,
  currentBreakMin: 0,
  breakCounts: false,
  limitMin: 270,
  minBreakMin: 45,
}

it("при ожидании рейса не предлагает дополнительный отдых", () => {
  const html = renderToStaticMarkup(<RestCard {...base} waitingRest currentBreakMin={120} breakCounts />)
  expect(html).toContain("Ожидание рейса — отдых")
  expect(html).not.toContain("пора сделать перерыв")
  expect(html).toContain("ожидание на точке не считается отдыхом")
})
it("не скрывает превышение после вождения даже без нового рейса", () => {
  const html = renderToStaticMarkup(<RestCard {...base} restDue drivingMinutes={270} minutesToRest={0} />)
  expect(html).toContain("достигнут порог вождения")
})
it("не выдаёт неполную историю за известное время вождения", () => {
  const html = renderToStaticMarkup(<RestCard {...base} historyIncomplete hasActiveTrip />)
  expect(html).toContain("нет полных данных")
  expect(html).toContain("История смены неполная")
  expect(html).not.toContain("До перерыва по настройкам")
})
