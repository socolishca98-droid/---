// Одна схема для очередей фото и команд: открытие в любом порядке сохраняет
// старый store фото и создаёт оба store. Соединение не удерживает обновление.
const DB_NAME = "loginex-offline"
const DB_VERSION = 2

export function openOfflineDatabase(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const request = indexedDB.open(DB_NAME, DB_VERSION)
    let blocked = false
    request.onupgradeneeded = () => {
      const db = request.result
      for (const name of ["photo-queue", "command-queue"]) {
        if (!db.objectStoreNames.contains(name)) db.createObjectStore(name, { keyPath: "id" })
      }
    }
    request.onsuccess = () => {
      const db = request.result
      if (blocked) {
        db.close()
        return
      }
      db.onversionchange = () => db.close()
      resolve(db)
    }
    request.onerror = () => reject(request.error ?? new Error("IndexedDB недоступна"))
    request.onblocked = () => {
      blocked = true
      reject(new Error("Обновление очереди заблокировано другой вкладкой"))
    }
  })
}

/** Запись считается сохранённой только после завершения транзакции, не запроса. */
export async function withOfflineStore<T>(
  name: string,
  mode: IDBTransactionMode,
  run: (store: IDBObjectStore) => IDBRequest<T>
): Promise<T> {
  const db = await openOfflineDatabase()
  return new Promise((resolve, reject) => {
    let transaction: IDBTransaction
    try {
      transaction = db.transaction(name, mode)
      const request = run(transaction.objectStore(name))
      let result: T
      request.onsuccess = () => {
        result = request.result
      }
      request.onerror = () => {
        /* transaction.onabort сообщает об ошибке */
      }
      transaction.oncomplete = () => {
        db.close()
        resolve(result)
      }
      transaction.onabort = () => {
        db.close()
        reject(transaction.error ?? new Error("Транзакция IndexedDB отменена"))
      }
      transaction.onerror = () => {
        /* onabort также закрывает соединение */
      }
    } catch (error) {
      db.close()
      reject(error)
    }
  })
}
