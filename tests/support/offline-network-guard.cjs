// Test-only: block outbound TCP. Loopback and Unix sockets remain usable.
const net = require("node:net"),
  mod = require("node:module"),
  cp = require("node:child_process"),
  path = require("node:path")
const original = net.Socket.prototype.connect
net.Socket.prototype.connect = function (...args) {
  // net.connect normalizes arguments to an array before calling Socket.connect.
  const first = Array.isArray(args[0]) ? args[0][0] : args[0]
  if (typeof first === "string" && !/^\d+$/.test(first)) return original.apply(this, args)
  if (first && typeof first === "object" && first.path) return original.apply(this, args)
  const host = String(
    first && typeof first === "object"
      ? (first.host ?? first.hostname ?? "localhost")
      : typeof args[1] === "string"
        ? args[1]
        : "localhost"
  ).replace(/^\[|\]$/g, "")
  if (!["localhost", "127.0.0.1", "::1"].includes(host) && !host.startsWith("127.")) {
    const error = new Error("External TCP blocked during tests")
    error.code = "ENETUNREACH"
    process.nextTick(() => this.destroy(error))
    return this
  }
  return original.apply(this, args)
}
const guard = `--require=${__filename}`
for (const name of ["spawn", "spawnSync", "execFile", "execFileSync"]) {
  const call = cp[name]
  cp[name] = function (command, ...args) {
    if (path.basename(String(command)) === "node" || String(command) === process.execPath) {
      const opts = args.find((x) => x && typeof x === "object" && !Array.isArray(x) && !Buffer.isBuffer(x))
      if (opts?.env && !String(opts.env.NODE_OPTIONS ?? "").includes(guard))
        opts.env.NODE_OPTIONS = `${opts.env.NODE_OPTIONS ?? ""} ${guard}`.trim()
    }
    return call.call(this, command, ...args)
  }
}
mod.syncBuiltinESMExports()
