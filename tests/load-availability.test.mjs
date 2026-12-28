import test from "node:test"
import assert from "node:assert/strict"
import { assessLoadAvailability as assess } from "../lib/routing/load-availability.ts"

const NOW = "2026-10-22T12:55:00.000Z"
const t = Date.parse(NOW)
const at = (n) => new Date(t + n).toISOString()
const instant = (value) => ({ kind: "instant", value })
const base = () => ({
  origin: "external",
  source: "ati_boards",
  sourceStatus: "active",
  localStatus: "allowed",
  pickup: { start: instant(at(-3600000)), end: instant(at(3600000)) },
  observation: { at: NOW, reliability: "verified" },
  retention: { kind: "deadline", expiresAt: at(86400000) },
})
const ctx = () => ({ now: NOW, maxObservationAgeMs: 60000 })
const evalWith = (mutate = () => {}, change = () => {}) => {
  const b = base(),
    c = ctx()
  mutate(b)
  change(c)
  return assess(b, c)
}
const has = (out, ...codes) =>
  codes.forEach((code) => assert.ok(out.reasons.includes(code), `missing ${code}: ${out.reasons}`))
const setStart = (value) => (b) => {
  b.pickup.start = value
}
const setEnd = (value) => (b) => {
  b.pickup.end = value
}
const unknown = { kind: "unknown" }
const own = () => ({
  origin: "own",
  localStatus: "allowed",
  sourceStatus: "not_applicable",
  pickup: { start: instant(at(-3600000)), end: instant(at(3600000)) },
})
const ntest = (number, name, fn) => test(`${String(number).padStart(3, "0")} ${name}`, fn)

ntest(1, "window not started", () => {
  const r = evalWith((b) => {
    b.pickup.start = instant(at(1))
    b.pickup.end = instant(at(1000))
  })
  assert.equal(r.window, "NOT_STARTED")
  assert.equal(r.category, "ELIGIBLE")
})
ntest(2, "window active", () => assert.equal(evalWith().window, "ACTIVE"))
ntest(3, "end equals now", () => {
  const r = evalWith(setEnd(instant(NOW)))
  assert.equal(r.window, "ACTIVE")
  assert.notEqual(r.category, "EXCLUDED")
})
ntest(4, "end one millisecond before now", () => {
  const r = evalWith(setEnd(instant(at(-1))))
  assert.equal(r.window, "EXPIRED")
  assert.equal(r.category, "EXCLUDED")
})
ntest(5, "end one millisecond after now", () => assert.equal(evalWith(setEnd(instant(at(1)))).window, "ACTIVE"))
ntest(6, "inverted interval", () => {
  const r = evalWith((b) => {
    b.pickup.start = instant(at(10))
    b.pickup.end = instant(at(1))
  })
  assert.equal(r.category, "INVALID")
  has(r, "PICKUP_WINDOW_INVALID")
})
ntest(7, "equal start and end", () => {
  const r = evalWith((b) => {
    b.pickup.start = instant(NOW)
    b.pickup.end = instant(NOW)
  })
  assert.equal(r.window, "ACTIVE")
  assert.equal(r.category, "ELIGIBLE")
})
ntest(8, "only future start", () => {
  const r = evalWith((b) => {
    b.pickup.start = instant(at(1))
    b.pickup.end = unknown
  })
  assert.equal(r.window, "NOT_STARTED")
  assert.equal(r.category, "REVIEW_REQUIRED")
  has(r, "PICKUP_END_UNKNOWN")
})
ntest(9, "only past start", () => {
  const r = evalWith(setEnd(unknown))
  assert.equal(r.category, "REVIEW_REQUIRED")
  has(r, "PICKUP_START_PASSED", "PICKUP_END_UNKNOWN")
})
ntest(10, "only future end", () => {
  const r = evalWith(setStart(unknown))
  assert.equal(r.window, "UNKNOWN")
  assert.equal(r.category, "REVIEW_REQUIRED")
})
ntest(11, "only past end", () => {
  const r = evalWith((b) => {
    b.pickup.start = unknown
    b.pickup.end = instant(at(-1))
  })
  assert.equal(r.category, "EXCLUDED")
  has(r, "PICKUP_START_UNKNOWN", "PICKUP_WINDOW_EXPIRED")
})
ntest(12, "both boundaries unknown", () => {
  const r = evalWith((b) => {
    b.pickup.start = unknown
    b.pickup.end = unknown
  })
  assert.equal(r.window, "UNKNOWN")
  has(r, "PICKUP_START_UNKNOWN", "PICKUP_END_UNKNOWN")
})
ntest(13, "invalid start differs from missing", () => {
  const r = evalWith(setStart({ kind: "invalid" }))
  assert.equal(r.category, "INVALID")
  has(r, "PICKUP_DATE_INVALID")
  assert.ok(!r.reasons.includes("PICKUP_START_UNKNOWN"))
})
ntest(14, "invalid end differs from missing", () => {
  const r = evalWith(setEnd(instant("bad")))
  assert.equal(r.category, "INVALID")
  has(r, "PICKUP_DATE_INVALID")
})
for (const [num, ms] of [
  [15, 11 * 3600000],
  [16, 12 * 3600000],
  [17, 13 * 3600000],
  [18, (23 * 60 + 59) * 60000],
  [19, 48 * 3600000],
  [20, 5 * 86400000],
])
  ntest(num, `start ${ms}ms ago has no fabricated deadline`, () => {
    const r = evalWith((b) => {
      b.pickup.start = instant(at(-ms))
      b.pickup.end = unknown
    })
    assert.equal(r.category, "REVIEW_REQUIRED")
    assert.notEqual(r.window, "EXPIRED")
    has(r, "PICKUP_END_UNKNOWN", "PICKUP_START_PASSED")
  })
ntest(21, "multi-day interval with past start and future end", () => {
  const r = evalWith((b) => {
    b.pickup.start = instant(at(-5 * 86400000))
    b.pickup.end = instant(at(2 * 86400000))
  })
  assert.equal(r.window, "ACTIVE")
})
ntest(22, "recent observation", () =>
  assert.equal(
    evalWith((b) => {
      b.observation.at = at(-1000)
    }).freshness,
    "FRESH"
  )
)
ntest(23, "stale observation", () =>
  assert.equal(
    evalWith((b) => {
      b.observation.at = at(-60001)
    }).freshness,
    "STALE"
  )
)
ntest(24, "observation absent", () => {
  const r = evalWith((b) => {
    b.observation.at = null
  })
  assert.equal(r.freshness, "UNKNOWN")
  has(r, "OBSERVATION_TIME_UNKNOWN")
})
ntest(25, "invalid observation", () => {
  const r = evalWith((b) => {
    b.observation.at = "bad"
  })
  assert.equal(r.freshness, "INVALID")
  assert.equal(r.category, "INVALID")
})
ntest(26, "future observation", () => {
  const r = evalWith((b) => {
    b.observation.at = at(1)
  })
  assert.equal(r.freshness, "FUTURE")
  assert.equal(r.observationAgeMs, null)
  has(r, "OBSERVATION_IN_FUTURE")
})
ntest(27, "observation equal now", () => assert.equal(evalWith().observationAgeMs, 0))
ntest(28, "exact freshness threshold inclusive", () =>
  assert.equal(
    evalWith((b) => {
      b.observation.at = at(-60000)
    }).freshness,
    "FRESH"
  )
)
ntest(29, "before freshness threshold", () =>
  assert.equal(
    evalWith((b) => {
      b.observation.at = at(-59999)
    }).freshness,
    "FRESH"
  )
)
ntest(30, "after freshness threshold", () =>
  assert.equal(
    evalWith((b) => {
      b.observation.at = at(-60001)
    }).freshness,
    "STALE"
  )
)
ntest(31, "no freshness policy", () => {
  const r = evalWith(
    () => {},
    (c) => {
      delete c.maxObservationAgeMs
    }
  )
  assert.equal(r.freshness, "UNKNOWN")
  assert.equal(r.observationAgeMs, 0)
  has(r, "OBSERVATION_POLICY_UNKNOWN")
})
ntest(32, "negative freshness policy", () =>
  assert.equal(
    evalWith(
      () => {},
      (c) => {
        c.maxObservationAgeMs = -1
      }
    ).category,
    "INVALID"
  )
)
ntest(33, "nonfinite or nonnumber freshness policy", () => {
  for (const v of [Infinity, NaN, "x"])
    assert.equal(
      evalWith(
        () => {},
        (c) => {
          c.maxObservationAgeMs = v
        }
      ).category,
      "INVALID"
    )
})
ntest(34, "recent observation with old start", () => {
  const r = evalWith((b) => {
    b.pickup.start = instant(at(-5 * 86400000))
    b.pickup.end = unknown
  })
  assert.equal(r.freshness, "FRESH")
  has(r, "PICKUP_START_PASSED")
})
ntest(35, "old observation with future start", () => {
  const r = evalWith((b) => {
    b.observation.at = at(-60001)
    b.pickup.start = instant(at(100))
    b.pickup.end = instant(at(200))
  })
  assert.equal(r.freshness, "STALE")
  assert.equal(r.window, "NOT_STARTED")
})
ntest(36, "retention future", () => assert.equal(evalWith().retention, "VALID"))
ntest(37, "retention equals now, cleanup does not delete at equality", () => {
  const r = evalWith((b) => {
    b.retention.expiresAt = NOW
  })
  assert.equal(r.retention, "AT_BOUNDARY")
  assert.equal(r.category, "RECHECK_REQUIRED")
})
ntest(38, "retention in past", () => {
  const r = evalWith((b) => {
    b.retention.expiresAt = at(-1)
  })
  assert.equal(r.retention, "EXPIRED")
  assert.equal(r.category, "EXCLUDED")
})
ntest(39, "retention absent", () => {
  const r = evalWith((b) => {
    delete b.retention
  })
  assert.equal(r.retention, "UNKNOWN")
  assert.equal(r.category, "RECHECK_REQUIRED")
})
ntest(40, "retention invalid", () => {
  const r = evalWith((b) => {
    b.retention.expiresAt = "bad"
  })
  assert.equal(r.retention, "INVALID")
  assert.equal(r.category, "INVALID")
})
ntest(41, "fresh observation with expired retention", () => {
  const r = evalWith((b) => {
    b.retention.expiresAt = at(-1)
  })
  has(r, "RETENTION_EXPIRED", "RETENTION_OBSERVATION_CONFLICT")
  assert.equal(r.freshness, "FRESH")
})
ntest(42, "stale observation with future retention", () => {
  const r = evalWith((b) => {
    b.observation.at = at(-60001)
  })
  assert.equal(r.retention, "VALID")
  assert.equal(r.freshness, "STALE")
})
ntest(43, "documented cache contradiction", () => {
  const r = evalWith((b) => {
    b.pickup.start = instant("2026-10-19T00:00:00.000Z")
    b.pickup.end = unknown
    b.retention.expiresAt = "2026-10-21T00:00:00.000Z"
  })
  assert.equal(r.category, "EXCLUDED")
  assert.equal(r.freshness, "FRESH")
  has(r, "PICKUP_START_PASSED", "PICKUP_END_UNKNOWN", "RETENTION_EXPIRED", "RETENTION_OBSERVATION_CONFLICT")
  assert.ok(!r.reasons.includes("SOURCE_WITHDRAWN"))
})
ntest(44, "local new mapped explicitly to allowed", () => assert.equal(evalWith().localStatus, "allowed"))
ntest(45, "rejected by dispatcher", () =>
  assert.equal(
    evalWith((b) => {
      b.localStatus = "rejected"
    }).category,
    "EXCLUDED"
  )
)
ntest(46, "manually excluded", () =>
  assert.equal(
    evalWith((b) => {
      b.localStatus = "excluded"
    }).category,
    "EXCLUDED"
  )
)
ntest(47, "already used", () =>
  assert.equal(
    evalWith((b) => {
      b.localStatus = "used"
    }).category,
    "EXCLUDED"
  )
)
ntest(48, "locally expired", () =>
  assert.equal(
    evalWith((b) => {
      b.localStatus = "expired"
    }).category,
    "EXCLUDED"
  )
)
ntest(49, "unknown local status", () => {
  const r = evalWith((b) => {
    b.localStatus = "unknown"
  })
  assert.equal(r.category, "REVIEW_REQUIRED")
  has(r, "LOCAL_STATUS_UNKNOWN")
})
ntest(50, "source withdrawal confirmed", () =>
  assert.equal(
    evalWith((b) => {
      b.sourceStatus = "withdrawn"
    }).category,
    "EXCLUDED"
  )
)
ntest(51, "source status unknown", () => {
  const r = evalWith((b) => {
    b.sourceStatus = "unknown"
  })
  assert.equal(r.category, "REVIEW_REQUIRED")
  has(r, "SOURCE_STATUS_UNKNOWN")
})
ntest(52, "active source does not override expired window", () => {
  const r = evalWith(setEnd(instant(at(-1))))
  assert.equal(r.category, "EXCLUDED")
  assert.equal(r.sourceStatus, "active")
})
ntest(53, "local rejection overrides fresh observation", () => {
  const r = evalWith((b) => {
    b.localStatus = "rejected"
  })
  assert.equal(r.freshness, "FRESH")
  assert.equal(r.category, "EXCLUDED")
})
ntest(54, "multiple blockers preserved", () => {
  const r = evalWith((b) => {
    b.localStatus = "rejected"
    b.sourceStatus = "withdrawn"
    b.retention.expiresAt = at(-1)
    b.pickup.end = instant(at(-1))
  })
  has(r, "LOCAL_REJECTED", "SOURCE_WITHDRAWN", "RETENTION_EXPIRED", "PICKUP_WINDOW_EXPIRED")
})
ntest(55, "unknown source", () => {
  const r = evalWith((b) => {
    b.source = "unknown"
  })
  assert.equal(r.category, "REVIEW_REQUIRED")
  has(r, "SOURCE_UNKNOWN")
})
ntest(56, "own order needs no ATI observation", () => assert.equal(assess(own(), ctx()).freshness, "NOT_APPLICABLE"))
ntest(57, "own order needs no exchange retention", () => assert.equal(assess(own(), ctx()).retention, "NOT_APPLICABLE"))
ntest(58, "own agreed order with window", () => assert.equal(assess(own(), ctx()).category, "ELIGIBLE"))
ntest(59, "own order with expired confirmed pickup end", () => {
  const b = own()
  b.pickup.end = instant(at(-1))
  assert.equal(assess(b, ctx()).category, "EXCLUDED")
})
ntest(60, "own order without original cache", () => assert.equal(assess(own(), ctx()).category, "ELIGIBLE"))
ntest(61, "withdrawn original exchange listing does not cancel own order", () => {
  const b = own()
  b.sourceStatus = "withdrawn"
  const r = assess(b, ctx())
  assert.equal(r.category, "ELIGIBLE")
  has(r, "SOURCE_WITHDRAWN")
})
ntest(62, "arrival before start", () => {
  const r = evalWith(
    (b) => {
      b.pickup.start = instant(at(3600000))
      b.pickup.end = instant(at(7200000))
    },
    (c) => {
      c.arrivalAt = NOW
    }
  )
  assert.equal(r.attachment, "BEFORE_START")
  has(r, "ARRIVAL_BEFORE_PICKUP_START")
})
ntest(63, "arrival at start", () =>
  assert.equal(
    evalWith(
      (b) => {
        b.pickup.start = instant(NOW)
      },
      (c) => {
        c.arrivalAt = NOW
      }
    ).attachment,
    "WITHIN"
  )
)
ntest(64, "arrival within window", () =>
  assert.equal(
    evalWith(
      () => {},
      (c) => {
        c.arrivalAt = NOW
      }
    ).attachment,
    "WITHIN"
  )
)
ntest(65, "arrival at end is boundary, not an operational guarantee", () => {
  const r = evalWith(
    () => {},
    (c) => {
      c.arrivalAt = at(3600000)
    }
  )
  assert.equal(r.attachment, "AT_END")
  assert.equal(r.attachmentTemporalCandidate, true)
})
ntest(66, "arrival after end is state-specific late", () => {
  const r = evalWith(
    () => {},
    (c) => {
      c.arrivalAt = at(3600001)
    }
  )
  assert.equal(r.attachment, "LATE")
  assert.equal(r.attachmentTemporalCandidate, false)
  assert.equal(r.category, "ELIGIBLE")
})
ntest(67, "arrival unknown", () => {
  const r = evalWith(
    () => {},
    (c) => {
      c.arrivalAt = null
    }
  )
  assert.equal(r.attachment, "UNKNOWN")
  assert.equal(r.attachmentTemporalCandidate, false)
})
ntest(68, "start after horizon", () => {
  const r = evalWith(
    (b) => {
      b.pickup.start = instant(at(100))
      b.pickup.end = instant(at(200))
    },
    (c) => {
      c.horizonAt = at(99)
    }
  )
  assert.equal(r.category, "EXCLUDED")
  has(r, "PICKUP_AFTER_HORIZON")
})
ntest(69, "start equals horizon", () => {
  const r = evalWith(
    (b) => {
      b.pickup.start = instant(at(100))
      b.pickup.end = instant(at(200))
    },
    (c) => {
      c.horizonAt = at(100)
    }
  )
  assert.notEqual(r.category, "EXCLUDED")
})
ntest(70, "same load early versus late attachment", () => {
  const b = base(),
    early = assess(b, { ...ctx(), arrivalAt: NOW }),
    late = assess(b, { ...ctx(), arrivalAt: at(3600001) })
  assert.equal(early.category, late.category)
  assert.equal(early.attachmentTemporalCandidate, true)
  assert.equal(late.attachmentTemporalCandidate, false)
})
ntest(71, "no horizon imposed", () => assert.ok(!evalWith().reasons.includes("PICKUP_AFTER_HORIZON")))
ntest(72, "invalid calculation context or ETA cannot permit the attachment", () => {
  for (const c of [{ now: "bad" }, { now: NOW, horizonAt: at(-1) }]) assert.equal(assess(base(), c).category, "INVALID")
  const r = assess(base(), { ...ctx(), arrivalAt: "bad" })
  assert.equal(r.attachment, "INVALID")
  assert.equal(r.attachmentTemporalCandidate, false)
  assert.ok(r.reasons.includes("ARRIVAL_INVALID"))
})
for (const [n, s] of [
  [73, "2026-10-22T12:55:00Z"],
  [74, "2026-10-22T15:55:00+03:00"],
  [75, "2026-10-22T17:55:00+05:00"],
  [76, "2026-10-22T22:55:00+10:00"],
  [77, "2026-10-22T08:55:00-04:00"],
  [78, "2026-10-23T00:55:00+12:00"],
])
  ntest(n, `absolute timestamp ${s}`, () => {
    const r = evalWith(setStart(instant(s)))
    assert.equal(r.window, "ACTIVE")
    assert.equal(r.category, "ELIGIBLE")
  })
ntest(79, "equivalent offsets produce identical output", () => {
  const a = evalWith(setStart(instant("2026-10-22T12:55:00Z"))),
    b = evalWith(setStart(instant("2026-10-22T15:55:00+03:00")))
  assert.deepEqual(a, b)
})
ntest(80, "calendar date is not UTC midnight", () => {
  const r = evalWith(setStart({ kind: "calendar", value: "2026-10-22" }))
  assert.equal(r.category, "REVIEW_REQUIRED")
  has(r, "CALENDAR_DATE_UNRESOLVED")
})
ntest(81, "local datetime unresolved even with valid timezone", () => {
  const r = evalWith(setStart({ kind: "local", value: "2026-10-22T12:55:00" }), (c) => {
    c.sourceTimeZone = "Europe/Moscow"
  })
  has(r, "LOCAL_TIME_UNRESOLVED")
  assert.equal(r.category, "REVIEW_REQUIRED")
})
ntest(82, "local time without timezone", () =>
  has(evalWith(setStart({ kind: "local", value: "2026-10-22T12:55:00" })), "SOURCE_TIMEZONE_UNKNOWN")
)
ntest(83, "invalid IANA zone remains unresolved", () =>
  has(
    evalWith(setStart({ kind: "local", value: "2026-10-22T12:55:00" }), (c) => {
      c.sourceTimeZone = "Bad/Zone"
    }),
    "SOURCE_TIMEZONE_INVALID",
    "LOCAL_TIME_UNRESOLVED"
  )
)
ntest(84, "invalid calendar date", () =>
  assert.equal(evalWith(setStart({ kind: "calendar", value: "2026-02-30" })).category, "INVALID")
)
ntest(85, "stored Date has unknown precision", () => {
  const r = evalWith(setStart({ kind: "stored", value: new Date(NOW) }))
  assert.equal(r.category, "REVIEW_REQUIRED")
  has(r, "DATE_PRECISION_UNKNOWN")
})
ntest(86, "absent date does not become epoch", () => {
  const r = evalWith(setStart(unknown))
  assert.equal(r.window, "UNKNOWN")
  assert.ok(!JSON.stringify(r).includes("1970"))
})
ntest(87, "absent date does not become now", () => {
  const r = evalWith(setStart(unknown))
  assert.equal(r.window, "UNKNOWN")
  assert.ok(!r.reasons.includes("PICKUP_WINDOW_ACTIVE"))
})
ntest(88, "determinism", () => {
  const b = base(),
    c = ctx()
  assert.deepEqual(assess(b, c), assess(b, c))
})
ntest(89, "input not mutated", () => {
  const b = base(),
    c = ctx(),
    before = structuredClone({ b, c })
  assess(b, c)
  assert.deepEqual({ b, c }, before)
})
ntest(90, "Date values not mutated", () => {
  const d = new Date(NOW),
    b = base(),
    c = ctx()
  b.pickup.start = instant(d)
  c.now = d
  const original = d.getTime()
  assess(b, c)
  assert.equal(d.getTime(), original)
})
ntest(91, "reasons have no duplicates", () => {
  const r = evalWith((b) => {
    b.pickup.start = { kind: "calendar", value: "2026-10-22" }
    b.pickup.end = { kind: "calendar", value: "2026-10-23" }
  })
  assert.equal(new Set(r.reasons).size, r.reasons.length)
})
ntest(92, "reason order deterministic", () => {
  const f = () =>
    evalWith((b) => {
      b.pickup.end = unknown
      b.localStatus = "rejected"
      b.sourceStatus = "unknown"
      b.observation.at = at(-60001)
    }).reasons
  assert.deepEqual(f(), f())
})
ntest(93, "fresh observation does not reopen expired window", () => {
  const r = evalWith(setEnd(instant(at(-1))))
  assert.equal(r.freshness, "FRESH")
  assert.equal(r.category, "EXCLUDED")
})
ntest(94, "missing end does not invent deadline", () => {
  const r = evalWith((b) => {
    b.pickup.start = instant(at(-30 * 86400000))
    b.pickup.end = unknown
  })
  assert.notEqual(r.window, "EXPIRED")
  has(r, "PICKUP_END_UNKNOWN")
})
ntest(95, "price and telephone do not affect temporal model", () => {
  const b = base(),
    a = assess(b, ctx())
  b.price = 0
  b.phone = null
  assert.deepEqual(assess(b, ctx()), a)
})
ntest(96, "pickup date does not change observation age", () => {
  const a = evalWith(),
    b = evalWith(setStart(instant(at(-86400000))))
  assert.equal(a.observationAgeMs, b.observationAgeMs)
  assert.equal(a.freshness, b.freshness)
})
ntest(97, "retention does not change pickup window", () => {
  const a = evalWith(),
    b = evalWith((x) => {
      x.retention.expiresAt = at(-1)
    })
  assert.equal(a.window, b.window)
})
ntest(98, "unknown date cannot override local rejection", () => {
  const r = evalWith((b) => {
    b.localStatus = "rejected"
    b.pickup.start = unknown
    b.pickup.end = unknown
  })
  assert.equal(r.category, "EXCLUDED")
  has(r, "LOCAL_REJECTED", "PICKUP_END_UNKNOWN")
})
ntest(99, "all independent reasons preserved", () => {
  const r = evalWith((b) => {
    b.localStatus = "rejected"
    b.pickup.end = unknown
    b.observation.at = at(-60001)
    b.sourceStatus = "unknown"
  })
  assert.equal(r.category, "EXCLUDED")
  has(r, "LOCAL_REJECTED", "PICKUP_END_UNKNOWN", "OBSERVATION_STALE", "SOURCE_STATUS_UNKNOWN")
})
ntest(100, "malformed ordinary input never throws or produces non-finite age", () => {
  for (const [b, c] of [
    [null, null],
    [{}, {}],
    [
      {
        origin: "external",
        pickup: { start: { kind: "instant", value: "broken" } },
        retention: { kind: "deadline", expiresAt: "bad" },
      },
      { now: NOW, maxObservationAgeMs: NaN },
    ],
  ]) {
    const r = assess(b, c)
    assert.ok(r.observationAgeMs === null || Number.isFinite(r.observationAgeMs))
    assert.ok(r.reasons.length > 0)
  }
})

// Additional policy distinctions beyond the 100 numbered scenarios.
test("unbounded contractual end is distinct from unknown end", () => {
  const r = evalWith(setEnd({ kind: "unbounded" }))
  assert.equal(r.window, "OPEN_ENDED")
  assert.equal(r.category, "ELIGIBLE")
  assert.ok(!r.reasons.includes("PICKUP_END_UNKNOWN"))
})
test("limited Cargomart observation is not asserted fresh", () => {
  const r = evalWith((b) => {
    b.source = "cargomart"
    b.observation.reliability = "limited"
  })
  assert.equal(r.freshness, "UNKNOWN")
  assert.equal(r.category, "RECHECK_REQUIRED")
  has(r, "OBSERVATION_RELIABILITY_UNKNOWN")
})
test("imported and unknown statuses are not automatically allowed", () => {
  for (const s of ["imported", "unknown"])
    assert.equal(
      evalWith((b) => {
        b.localStatus = s
      }).category,
      "REVIEW_REQUIRED"
    )
})
test("ambiguous and nonexistent local times remain unresolved", () => {
  for (const v of ["2026-11-01T01:30:00", "2026-03-08T02:30:00"]) {
    const r = evalWith(setStart({ kind: "local", value: v }), (c) => {
      c.sourceTimeZone = "America/New_York"
    })
    has(r, "LOCAL_TIME_UNRESOLVED")
    assert.equal(r.category, "REVIEW_REQUIRED")
  }
})

test("malformed runtime containers are invalid rather than silently treated as missing", () => {
  for (const field of ["pickup", "observation", "retention"])
    for (const v of [null, 3, "x", [], new Date(NOW)]) {
      const b = base()
      b[field] = v
      const r = assess(b, ctx())
      assert.equal(r.category, "INVALID", `${field}: ${String(v)}`)
    }
})
test("malformed context and top-level input are invalid", () => {
  for (const v of [null, 3, "x", [], new Date(NOW)]) {
    assert.equal(assess(v, ctx()).category, "INVALID")
    assert.equal(assess(base(), v).category, "INVALID")
  }
})
test("unresolved end identifies both uncertainty and end boundary", () => {
  for (const end of [
    { kind: "stored", value: new Date(NOW) },
    { kind: "calendar", value: "2026-10-22" },
    { kind: "local", value: "2026-10-22T12:55:00" },
  ]) {
    const r = evalWith(setEnd(end))
    has(r, "PICKUP_END_UNKNOWN")
    assert.equal(r.category, "REVIEW_REQUIRED")
  }
})
