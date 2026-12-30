import { open, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import assert from 'node:assert/strict'

// Only the directory is needed for detection. Don't duplicate the 22 GiB archive.
export async function copyResourceIndex(source, game) {
  const path = join(game, 'DataPC_Resources.forge')
  const file = await open(source, 'r')
  try {
    const header = Buffer.alloc(0x476)
    assert.equal((await file.read(header, 0, header.length, 0)).bytesRead, header.length)
    assert.equal(header.subarray(0, 8).toString(), 'scimitar')
    const end = Number(header.readBigUInt64LE(0x46e))
    assert.ok(end > header.length && end < 110 * 1024 ** 2)
    const index = Buffer.alloc(end)
    assert.equal((await file.read(index, 0, end, 0)).bytesRead, end)
    await writeFile(path, index, { flag: 'wx' })
    return path
  } finally {
    await file.close()
  }
}
