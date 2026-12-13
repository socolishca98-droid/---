import { describe, expect, it } from "vitest"
import { restFromTimeline } from "@/lib/shift/rest-from-timeline"
import type { ShiftSegment } from "@/lib/shift/timeline"

const segment = (status: string, seconds: number): ShiftSegment => ({
  status,
  seconds,
  from: new Date(0),
  to: new Date(seconds * 1000),
  orderId: null,
})
const calculate = (segments: ShiftSegment[], status: string, historyIncomplete = false) =>
  restFromTimeline({ segments, status, limitMin: 270, minBreakMin: 45, historyIncomplete })

describe("ориентир отдыха по журналу", () => {
  it("ожидание рейса не считается вождением, даже много часов", () => {
    expect(calculate([segment("waiting", 10 * 3600)], "waiting")).toMatchObject({
      drivingMinutes: 0,
      waitingRest: true,
      resting: false,
      restDue: false,
      breakCounts: true,
    })
  })
  it("считает только вождение, не погрузку, заправку и ожидание на точке", () => {
    const value = calculate(
      [
        segment("driving", 180 * 60),
        segment("loading", 90 * 60),
        segment("waiting_point", 80 * 60),
        segment("fueling", 20 * 60),
      ],
      "fueling"
    )
    expect(value).toMatchObject({ drivingMinutes: 180, minutesToRest: 90, restDue: false })
  })
  it("короткий отдых не сбрасывает вождение, при достижении порога сбрасывает", () => {
    const before = [segment("driving", 270 * 60), segment("resting", 44 * 60)]
    expect(calculate(before, "resting")).toMatchObject({ drivingMinutes: 270, breakCounts: false, restDue: false })
    expect(calculate([...before, segment("driving", 10 * 60)], "driving")).toMatchObject({
      drivingMinutes: 280,
      restDue: true,
    })
    expect(
      calculate([segment("driving", 270 * 60), segment("resting", 45 * 60), segment("driving", 20 * 60)], "driving")
    ).toMatchObject({ drivingMinutes: 20, restDue: false })
  })
  it("новый рейс не обнуляет вождение после короткого ожидания", () => {
    const segments = [
      { ...segment("driving", 200 * 60), orderId: "first" },
      segment("waiting", 15 * 60),
      { ...segment("driving", 70 * 60), orderId: "second" },
    ]
    expect(calculate(segments, "driving")).toMatchObject({ drivingMinutes: 270, restDue: true })
  })
  it("учитывает индивидуальный порог перерыва", () => {
    const value = restFromTimeline({
      segments: [segment("driving", 100 * 60), segment("waiting", 30 * 60)],
      status: "waiting",
      limitMin: 270,
      minBreakMin: 60,
      historyIncomplete: false,
    })
    expect(value).toMatchObject({ drivingMinutes: 100, breakCounts: false })
  })
  it("ожидание рейса и сон могут дополнять непрерывный перерыв; ожидание на точке — нет", () => {
    const before = segment("driving", 270 * 60)
    expect(calculate([before, segment("waiting", 20 * 60), segment("sleeping", 25 * 60)], "sleeping")).toMatchObject({
      drivingMinutes: 0,
      breakCounts: true,
      currentBreakMin: 45,
    })
    expect(calculate([before, segment("waiting_point", 60 * 60)], "waiting_point")).toMatchObject({
      drivingMinutes: 270,
      restDue: true,
      breakCounts: false,
    })
  })
})
