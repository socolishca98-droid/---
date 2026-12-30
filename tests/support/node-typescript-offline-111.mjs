// The legacy offline harness additionally blocks fetch. Tests that need only
// module resolution import the shared helper without changing network behavior.
import "../helpers/ts-resolver.mjs"
globalThis.fetch = async () => {
  throw new Error("network disabled")
}
