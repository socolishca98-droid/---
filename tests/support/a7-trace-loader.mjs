import { registerHooks } from "node:module"
import { readFileSync } from "node:fs"
import { fileURLToPath } from "node:url"
import ts from "typescript"
registerHooks({
  load(url, ctx, next) {
    if (!url.endsWith("/lib/routing/index.ts")) return next(url, ctx)
    let src = readFileSync(fileURLToPath(url), "utf8")
    const anchor = "  return {\n    organisationId: vehicle.organisationId,\n    vehicleId: vehicle.id,\n    variants,"
    if (!src.includes(anchor)) throw Error("A7 trace anchor not found")
    const trace = `  console.log('A7TRACE ' + JSON.stringify({input:{orders:input.orders,vehicle,settings:input.settings,regions:input.regions,now:input.now,osrmUrl:input.osrmUrl??null,fallbackEndpoints:input.fallbackEndpoints??[],requestBudget:input.requestBudget??null,exactLimit:input.exactLimit??null,requiredIds:input.requiredIds??null,fetch:input.fetchImpl?.toString()??null,store:!!input.store},best:variants.length ? Math.max(...variants.map(p=>p.economics.netCommittedRub)) : null, recommended:recommended?.economics.netCommittedRub??null}));\n`
    src = src.replace(anchor, trace + anchor)
    return {
      format: "module",
      shortCircuit: true,
      source: ts.transpileModule(src, {
        compilerOptions: { module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2022 },
      }).outputText,
    }
  },
})
