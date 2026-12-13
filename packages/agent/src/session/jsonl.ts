import type { FileHandle } from "node:fs/promises"
import type { SessionStore } from "./store.ts"
import type { SessionNode } from "./types.ts"

import { normPath, safeStringify, withLock } from "@zaly/shared"
import { open, truncate } from "node:fs/promises"

const CHUNK_SIZE = 4 * 1024 * 1024
const NEWLINE = 0x0a

/**
 * JSONL-backed `SessionStore` — append-only file, one record per line.
 *
 * Reads newest-first batches lazily and caches parsed nodes. Local writes
 * are tracked separately so scans visit them before older disk records.
 * Scans have independent cursors over shared cached batches. Only fetching
 * the next disk batch is coalesced; cache-hit lookups never wait.
 *
 * Crash tolerance: a truncated last line (interrupted mid-write) is
 * silently dropped; any other JSON parse error mid-file throws so real
 * corruption surfaces loudly.
 */
export class JsonlStore implements SessionStore {
  readonly path: string
  #reads = new Map<string, SessionNode>()
  #writes = new Map<string, SessionNode>()
  #root?: SessionNode
  #jsonl: JsonlReader<SessionNode>
  #batches: SessionNode[][] = []
  #reading?: Promise<void>
  #done = false
  #closed = false

  constructor(path: string) {
    this.path = path
    this.#jsonl = new JsonlReader(path)
  }

  /** Prime the newest batch when the file exists. Older batches stay lazy;
   *  writes open the file in append mode only when needed. */
  static async load(path: string): Promise<JsonlStore> {
    path = normPath(path)
    const ret = new JsonlStore(path)
    await ret.#readNext()
    return ret
  }

  get root(): SessionNode | undefined {
    return this.#root
  }

  #readNext(): Promise<void> {
    if (this.#done) return Promise.resolve()
    if (this.#closed) return Promise.reject(new Error("JsonlStore is closed"))
    if (this.#reading) return this.#reading
    const pending = this.#jsonl.next().then((batch) => {
      if (!batch) {
        this.#done = true
        return
      }
      if (batch.length === 0) return
      for (const node of batch) this.#reads.set(node.uuid, node)
      this.#batches.push(batch)
      this.#root ??= batch[0]
    })
    this.#reading = pending
    void pending.then(
      () => {
        if (this.#reading === pending) this.#reading = undefined
      },
      // Preserve a terminal read failure for every subsequent cursor.
      () => {}
    )
    return pending
  }

  /** Independent newest-first cursor. Local appends are snapshotted at first iteration. */
  async *scan(): AsyncIterable<readonly SessionNode[]> {
    const writes = [...this.#writes.values()].toReversed()
    if (writes.length) yield writes
    let index = 0
    for (;;) {
      if (index < this.#batches.length) {
        yield this.#batches[index++]!
      } else {
        if (this.#done) return
        // oxlint-disable-next-line no-await-in-loop
        await this.#readNext()
      }
    }
  }

  async get(id: string): Promise<SessionNode | undefined> {
    for (;;) {
      const node = this.#writes.get(id) ?? this.#reads.get(id)
      if (node || this.#done) return node
      // oxlint-disable-next-line no-await-in-loop
      await this.#readNext()
    }
  }

  async write(node: SessionNode): Promise<void> {
    if (this.#closed) throw new Error("JsonlStore is closed")
    // Fix the disk snapshot before appending when constructed without load().
    if (!this.#done && this.#batches.length === 0) await this.#readNext()
    const line = `${safeStringify(node)}\n`
    await withLock(this.path, async () => {
      const fd = await open(this.path, "a+")
      try {
        const { size } = await fd.stat()
        if (size > 0) {
          const last = Buffer.alloc(1)
          const { bytesRead } = await fd.read(last, 0, 1, size - 1)
          if (bytesRead !== 1) throw new Error(`Cannot read session file ${this.path}`)
          if (last[0] !== NEWLINE) await recoverTail(fd, size, this.path)
        }
        await fd.appendFile(line, "utf8")
      } finally {
        await fd.close()
      }
    })
    this.#writes.set(node.uuid, node)
    this.#root = node
  }

  async close(): Promise<void> {
    this.#closed = true
    await this.#reading?.catch(() => {})
    await this.#jsonl.close()
  }
}

async function recoverTail(fd: FileHandle, size: number, path: string): Promise<void> {
  let position = size
  let tail: Buffer = Buffer.alloc(0)
  while (position > 0) {
    const length = Math.min(position, CHUNK_SIZE)
    position -= length
    // oxlint-disable-next-line no-await-in-loop
    const { buffer, bytesRead } = await fd.read(Buffer.alloc(length), 0, length, position)
    const bytes = buffer.subarray(0, bytesRead)
    const newline = bytes.lastIndexOf(NEWLINE)
    tail = Buffer.concat([bytes.subarray(newline + 1), tail])
    if (newline !== -1) {
      position += newline + 1
      break
    }
  }
  try {
    JSON.parse(tail.toString("utf8"))
  } catch {
    // Windows cannot truncate the append-mode handle. The caller still holds the lock.
    await truncate(path, position)
    return
  }
  await fd.appendFile("\n", "utf8")
}

export class JsonlReader<T> {
  #fd?: FileHandle
  #path: string
  #it?: AsyncIterableIterator<T[]>
  #count = 0

  constructor(readonly path: string) {
    this.#path = path
    this.#it = this.generator()
  }

  #toJson(line: string, truncatedTail = false): T | undefined {
    if (line.trim() === "") return
    try {
      const ret = JSON.parse(line) as T
      this.#count++
      return ret
    } catch (error) {
      // Tolerate a truncated last line (crash mid-write); anything
      // else is real corruption.
      if (truncatedTail) return
      throw new Error(
        `JsonlStore.load: malformed JSON at line ${this.#count + 1} of "${this.#path}": ${(error as Error).message}`,
        { cause: error }
      )
    }
  }

  private async *generator(): AsyncIterableIterator<T[]> {
    try {
      this.#fd = await open(this.#path, "r")
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === "ENOENT") return
      throw error
    }
    let { size: position } = await this.#fd.stat()
    let buffer = Buffer.allocUnsafe(Math.min(position, CHUNK_SIZE))
    let leftoverLength = 0
    let trailing = true
    try {
      while (position > 0) {
        const length = Math.min(position, CHUNK_SIZE)
        position -= length
        const required = length + leftoverLength
        const next =
          required > buffer.length
            ? Buffer.allocUnsafe(Math.max(required, buffer.length * 2))
            : buffer
        if (leftoverLength > 0) {
          // Move the unparsed prefix before the read overwrites it; copy handles overlap.
          buffer.copy(next, length, 0, leftoverLength)
        }
        buffer = next
        let read = 0
        while (read < length) {
          // oxlint-disable-next-line no-await-in-loop
          const { bytesRead } = await this.#fd.read(buffer, read, length - read, position + read)
          if (bytesRead === 0)
            throw new Error(`Session file truncated while reading "${this.#path}"`)
          read += bytesRead
        }
        const bytes = buffer.subarray(0, required)
        let end = bytes.length
        const batch: T[] = []
        while (end > 0) {
          const i = bytes.lastIndexOf(NEWLINE, end - 1)
          if (i === -1) break

          const value = this.#toJson(bytes.toString("utf8", i + 1, end), trailing)
          trailing = false
          if (value) batch.push(value)
          end = i
        }
        leftoverLength = end
        if (batch.length) yield batch
      }
      if (leftoverLength > 0) {
        const v = this.#toJson(buffer.toString("utf8", 0, leftoverLength), trailing)
        if (v) yield [v]
      }
    } finally {
      await this.#fd.close()
      this.#it = undefined
    }
  }

  async next(): Promise<T[] | undefined> {
    if (!this.#it) return
    const { value, done } = await this.#it.next()
    return done ? undefined : value
  }

  async close() {
    if (this.#it) {
      await this.#it.return?.() // runs the generator's finally
      this.#it = undefined
    }
  }
}
