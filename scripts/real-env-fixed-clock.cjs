// Diagnostic harness only: both comparison servers and seeds use the same clock.
// Never set V19_FIXED_NOW in production.
const raw = process.env.V19_FIXED_NOW
if (raw) {
  const RealDate = Date
  const instant = RealDate.parse(raw)
  if (!Number.isFinite(instant)) throw new Error("invalid diagnostic clock")
  function FixedDate(...args) {
    if (!new.target) return new RealDate(instant).toString()
    return Reflect.construct(RealDate, args.length ? args : [instant], new.target)
  }
  Object.setPrototypeOf(FixedDate, RealDate)
  FixedDate.prototype = RealDate.prototype
  FixedDate.now = () => instant
  globalThis.Date = FixedDate
}
