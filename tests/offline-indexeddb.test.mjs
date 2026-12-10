import test from "node:test"
import assert from "node:assert/strict"
import { createRequire } from "node:module"
import { IDBFactory } from "fake-indexeddb"
const require = createRequire(import.meta.url)
const { createIndexedDbStorage: photoStorage } = require("../.test-build/lib/offline/photo-queue.js")
const { createIndexedDbStorage: commandStorage } = require("../.test-build/lib/offline/command-queue.js")

function openV1() {
  return new Promise((resolve, reject) => {
    const request = indexedDB.open("loginex-offline", 1)
    request.onupgradeneeded = () => request.result.createObjectStore("photo-queue", { keyPath: "id" })
    request.onsuccess = () => resolve(request.result)
    request.onerror = () => reject(request.error)
  })
}

test("очереди фото и команд открываются в обоих порядках и сохраняют записи", async () => {
  for (const first of ["photo", "command"]) {
    globalThis.indexedDB = new IDBFactory()
    const photo = photoStorage(),
      command = commandStorage()
    if (first === "photo") {
      await photo.put({ id: "p1", blob: new Blob(["фото"]) })
      await command.put({ id: "c1" })
    } else {
      await command.put({ id: "c1" })
      await photo.put({ id: "p1", blob: new Blob(["фото"]) })
    }
    assert.equal((await photo.list())[0].id, "p1")
    assert.equal((await command.list())[0].id, "c1")
  }
})

test("обновление v1 сохраняет старое фото и создаёт очередь команд", async () => {
  globalThis.indexedDB = new IDBFactory()
  const db = await openV1()
  await new Promise((resolve, reject) => {
    const tx = db.transaction("photo-queue", "readwrite")
    tx.objectStore("photo-queue").put({ id: "old-photo", blob: new Blob(["old"]) })
    tx.oncomplete = resolve
    tx.onabort = () => reject(tx.error)
  })
  db.close()
  const commands = commandStorage(),
    photos = photoStorage()
  await commands.put({ id: "new-command" })
  assert.equal((await photos.list())[0].id, "old-photo")
  assert.equal((await commands.list())[0].id, "new-command")
})

test("фото записано в IndexedDB до начала сетевого запроса", async () => {
  globalThis.indexedDB = new IDBFactory()
  const previous = { window: globalThis.window, document: globalThis.document, fetch: globalThis.fetch }
  globalThis.window = { addEventListener() {}, setInterval() {} }
  globalThis.document = { hidden: false, addEventListener() {} }
  let release
  let started
  const startedRequest = new Promise((resolve) => {
    started = resolve
  })
  globalThis.fetch = async (_url, options) => {
    const eventId = options.body.get("clientEventId")
    started(eventId)
    await new Promise((resolve) => {
      release = resolve
    })
    return { ok: true, json: async () => ({ success: true, photo: { id: "saved" } }) }
  }
  try {
    const { uploadPhotoOrQueue } = require("../.test-build/lib/offline/photo-queue.js")
    const pending = uploadPhotoOrQueue({
      blob: new Blob(["photo"], { type: "image/jpeg" }),
      fileName: "p.jpg",
      photoType: "cargo_before",
    })
    const eventId = await startedRequest
    const rows = await photoStorage().list()
    assert.equal(rows.length, 1)
    assert.equal(rows[0].id, eventId)
    assert.equal(rows[0].status, "uploading")
    release()
    assert.equal((await pending).sent, true)
    assert.equal((await photoStorage().list()).length, 0)
  } finally {
    globalThis.window = previous.window
    globalThis.document = previous.document
    globalThis.fetch = previous.fetch
  }
})

test("SOS сохраняется до ожидания GPS и до сетевого запроса", async () => {
  globalThis.indexedDB = new IDBFactory()
  const previous = { window: globalThis.window, document: globalThis.document, fetch: globalThis.fetch }
  globalThis.window = { addEventListener() {}, setInterval() {} }
  globalThis.document = { hidden: false, addEventListener() {} }
  let releaseGps
  let gpsStarted
  const gpsWait = new Promise((resolve) => {
    gpsStarted = resolve
  })
  let sent = false
  globalThis.fetch = async (_url, options) => {
    sent = true
    const data = JSON.parse(options.body)
    assert.equal(data.sosClientId, "sos-event-123")
    assert.equal(data.latitude, 56)
    return { ok: true, json: async () => ({ success: true }) }
  }
  try {
    const { sendSosOrQueue, createIndexedDbStorage } = require("../.test-build/lib/offline/sos-queue.js")
    const operation = sendSosOrQueue(
      { id: "sos-event-123", type: "breakdown", locationUnavailable: true },
      async () => {
        gpsStarted()
        return new Promise((resolve) => {
          releaseGps = resolve
        })
      }
    )
    await gpsWait
    const rows = await createIndexedDbStorage().list()
    assert.equal(rows.length, 1)
    assert.equal(rows[0].id, "sos-event-123")
    assert.equal(rows[0].locationUnavailable, true)
    assert.equal(sent, false)
    releaseGps({ latitude: 56, longitude: 40 })
    assert.equal((await operation).sent, true)
    assert.equal((await createIndexedDbStorage().list()).length, 0)
  } finally {
    globalThis.window = previous.window
    globalThis.document = previous.document
    globalThis.fetch = previous.fetch
  }
})
