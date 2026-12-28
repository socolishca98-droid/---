// Real connection lifecycle; synthetic Prisma, OAuth provider and secret stubs.
// No real network, cryptographic keys or database transactions.
import test from "node:test"
import assert from "node:assert/strict"
import { registerHooks } from "node:module"
import { pathToFileURL } from "node:url"
import path from "node:path"
const state = { row: null }
globalThis.__bc = state
globalThis.__bcDb = {
  atiConnection: {
    findFirst: async ({ where }) => {
      const r = state.row
      return r && r.organizationId === where.organizationId && (!where.id || r.id === where.id) ? { ...r } : null
    },
    update: async ({ where, data }) => {
      const r = state.row
      if (!r || r.organizationId !== where.organizationId || r.id !== where.id) throw Error("not found")
      Object.assign(r, data)
      return { ...r }
    },
    create: async ({ data }) => {
      state.row = { id: "created", ...data }
      return { ...state.row }
    },
    deleteMany: async () => {
      state.row = null
      return { count: 1 }
    },
  },
}
const stubs = {
  "@/lib/prisma": `export const prisma=globalThis.__bcDb`,
  "@/lib/org": `export const scopedWhere=(id,where={})=>({...where,organizationId:id})`,
  "@/lib/ati/secrets": `export const encryptSecret=x=>x;export const decryptSecret=x=>x`,
  "@/lib/ati/http": `export const ATI_API_BASE='https://example.invalid',ATI_OAUTH_AUTHORIZE_URL='https://example.invalid',ATI_OAUTH_TOKEN_URL='https://example.invalid',atiIntegratorCode='test';export const atiHeaders=()=>({});export const atiHttpError=()=> 'denied';export async function atiFetch(url){return {ok:true,status:200,json:async()=>url.endsWith('/account')?{AccountId:'firm-a',FullFirmName:'test'}:{access_token:'synthetic-new',refresh_token:'synthetic-refresh',firm_id:'firm-a',contact_id:'contact-a'}}}`,
}
registerHooks({
  resolve(spec, ctx, next) {
    if (stubs[spec]) return next("data:text/javascript," + encodeURIComponent(stubs[spec]), ctx)
    if (spec.startsWith("@/")) spec = pathToFileURL(path.join(process.cwd(), spec.slice(2))).href
    return next(spec, ctx)
  },
})
globalThis.fetch = async () => {
  throw Error("network forbidden")
}
process.env.ATI_CLIENT_ID = "synthetic"
process.env.ATI_CLIENT_SECRET = "synthetic"
const { getActiveAtiToken, verifyConnection, saveManualToken, disconnectAti, exchangeOAuthCode } =
  await import("../lib/ati/connection.ts")
const row = () => ({
  id: "gen-a",
  organizationId: "org-a",
  status: "active",
  tokenEncrypted: "synthetic-old",
  refreshTokenEncrypted: "synthetic-refresh",
  kind: "oauth",
  expiresAt: new Date(0),
  firmId: "firm-a",
  contactId: "contact-a",
})
test("OAuth refresh rotates only when board observations enabled; returned generation is updated", async () => {
  for (const enabled of [false, true]) {
    state.row = row()
    if (enabled) process.env.ATI_BOARDS_OBSERVATIONS = "1"
    else delete process.env.ATI_BOARDS_OBSERVATIONS
    const result = await getActiveAtiToken("org-a")
    assert.equal(result.ok, true)
    assert.equal(result.connectionId, state.row.id)
    assert.equal(result.connectionId === "gen-a", !enabled)
  }
})
test("verification, manual replacement, OAuth callback and reconnect cannot inherit generation", async () => {
  process.env.ATI_BOARDS_OBSERVATIONS = "1"
  state.row = row()
  await verifyConnection("org-a")
  assert.notEqual(state.row.id, "gen-a")
  const a = state.row.id
  await saveManualToken("org-a", "synthetic-token")
  assert.notEqual(state.row.id, a)
  assert.equal(state.row.status, "unverified")
  const b = state.row.id
  const result = await exchangeOAuthCode("org-a", "synthetic", "https://example.invalid/")
  assert.equal(result.ok, true)
  assert.notEqual(state.row.id, b)
  await disconnectAti("org-a")
  assert.equal(state.row, null)
  await saveManualToken("org-a", "synthetic-token")
  assert.equal(state.row.id, "created")
})
