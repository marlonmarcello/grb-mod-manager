import test, { type TestContext } from 'node:test'
import assert from 'node:assert/strict'
import { copyFile, mkdir, mkdtemp, readFile, realpath, rename, rm, writeFile } from 'node:fs/promises'
import { basename, dirname, join } from 'node:path'
import { tmpdir } from 'node:os'
import {
  defaults,
  editProfile,
  profile,
  pending,
  scan,
  emptyCatalog,
  importArchive,
} from '../desktop/catalog'
import { Session, type Host } from '../desktop/session'
import { Nexus } from '../desktop/nexus'
import { hash } from '../desktop/deployment'
import { Automatic, zipHash } from '../desktop/automatic'
import { createHash } from 'node:crypto'
import fs from 'node:fs'

const zip = Buffer.from('504b0506000000000000000000000000000000000000', 'hex')
function commentedZip(text: string) {
  const bytes = Buffer.concat([zip, Buffer.from(text)])
  bytes.writeUInt16LE(bytes.length - zip.length, 20)
  return bytes
}
async function fixture(t: TestContext, configured = true) {
  t.mock.method(Automatic.prototype, 'configured', async () => configured)
  const parent = await realpath(tmpdir())
  const base = await mkdtemp(join(parent, 'grb-catalog-'))
  t.after(async () => {
    const dir = await realpath(base)
    assert.equal(dir, base)
    assert.equal(dirname(dir), parent)
    assert.match(basename(dir), /^grb-catalog-[a-z0-9]{6}$/i)
    await rm(dir, { recursive: true, force: true })
  })
  const mods = join(base, 'library')
  const game = join(base, 'game')
  const home = join(base, 'manager')
  await mkdir(mods)
  await mkdir(game)
  for (const name of ['GRB.exe', 'DataPC.forge', 'DataPC_patch_01.forge'])
    await writeFile(join(game, name), 'Test marker only')
  const paths: Record<string, string> = { game, mods }
  const account = { client: new Nexus('') } as Host['account']
  const host: Host = {
    account,
    choose: async (key) => [paths[key]],
    progress: () => {},
    launch: async () => {
      throw Error('Launch forbidden')
    },
    trash: async () => {
      throw Error('Trash forbidden')
    },
  }
  return { base, mods, game, home, host, paths }
}
test('Vanilla is immutable, names are unique, duplicating makes an independent selection', () => {
  const list = defaults()
  profile(list, 'modded').enabled.push('a', 'b')
  const id = editProfile(list, ' Secondary ', undefined, 'modded')
  profile(list, id).enabled.pop()
  assert.deepEqual(profile(list, 'modded').enabled, ['a', 'b'])
  assert.equal(profile(list, id).name, 'Secondary')
  assert.throws(() => editProfile(list, 'Modded  '), /already/)
  assert.throws(() => editProfile(list, 'Vanilla renamed', 'vanilla'), /protected/)
  assert.throws(() => editProfile(list, '  '), /name/)
  assert.equal(pending(['a', 'b'], ['b', 'a']), false)
  assert.equal(pending(['a'], ['b']), true)
  assert.equal(pending([], ['a']), true)
  assert.equal(pending([], []), false)
})
test('a move verifies the destination, leaves duplicates alone and protects game files', async (t) => {
  const { base, game, mods } = await fixture(t)
  const src = join(base, 'download.zip')
  const dest = join(mods, 'download.zip')
  const known = emptyCatalog().files
  await writeFile(src, zip)
  const digest = await hash(src)
  await importArchive(src, mods, [game], known, false)
  assert.equal(await hash(dest), digest)
  await assert.rejects(readFile(src), { code: 'ENOENT' })
  await copyFile(dest, src)
  assert.match(await importArchive(src, mods, [game], known, false), /source was kept/)
  assert.equal(await hash(src), digest)
  await assert.rejects(importArchive(src, mods, [game], emptyCatalog().files, false), /already uses/)
  const protectedPath = join(game, 'protected.zip')
  await copyFile(dest, protectedPath)
  await assert.rejects(importArchive(protectedPath, mods, [game], known, false), /Cannot import/)
  await writeFile(src, 'invalid file')
  await assert.rejects(importArchive(src, mods, [game], known, false), /invalid/)
  assert.equal(await readFile(src, 'utf8'), 'invalid file')
  assert.equal(await hash(dest), digest)
})
test('dropped files skip the picker and stay in place when keeping a copy', async (t) => {
  const { base, home, host, mods } = await fixture(t)
  const session = new Session(home, home, host)
  await session.init()
  await session.update({ kind: 'path', field: 'mods' })
  host.choose = async () => {
    throw Error('Unexpected picker')
  }
  const first = join(base, 'first.zip')
  const second = join(base, 'second.ZIP')
  const invalid = join(base, 'notes.txt')
  await writeFile(first, zip)
  await writeFile(second, Buffer.from('504b050600000000000000000000000000000000010061', 'hex'))
  await writeFile(invalid, 'plain text')
  await assert.rejects(
    session.update({ kind: 'import', files: [first, invalid], keepCopy: false }),
    /ZIP, RAR or 7z/,
  )
  await assert.rejects(readFile(join(mods, basename(first))), { code: 'ENOENT' })
  const files = [first, second]
  const result = await session.update({ kind: 'import', files, keepCopy: true })
  assert.equal(result.archives.length, 2)
  assert.ok(result.profiles.every((p) => !p.enabled.length))
  for (const path of files) assert.deepEqual(await readFile(join(mods, basename(path))), await readFile(path))
  const again = await session.update({ kind: 'import', files, keepCopy: false })
  assert.equal(again.archives.length, 2)
  assert.match(again.warning, /source was kept/)
  assert.deepEqual(await readFile(first), zip)
})
test('import reads, inspects and looks up only incoming archives, Refresh still looks for updates', async (t) => {
  const { base, home, mods, host } = await fixture(t)
  const old = join(mods, 'Existing.zip')
  const incoming = join(base, 'New.zip')
  const external = join(mods, 'Drop-in.zip')
  await writeFile(old, zip)
  await writeFile(incoming, commentedZip('new'))
  host.account.client = new Nexus('test-only')
  const lookedUp: string[] = []
  t.mock.method(host.account.client, 'identify', async (md5: string) => {
    lookedUp.push(md5)
    return undefined
  })
  const inspected: string[] = []
  t.mock.method(Automatic.prototype, 'inspect', async (path: string) => {
    inspected.push(path)
  })
  const stages: string[] = []
  host.progress = ({ label }) => stages.push(label)
  const session = new Session(home, home, host)
  await session.init()
  await session.update({ kind: 'path', field: 'mods' })
  await writeFile(external, commentedZip('manual'))
  const reads = t.mock.method(fs, 'createReadStream')
  inspected.length = stages.length = 0
  const data = await session.update({ kind: 'import', files: [incoming], keepCopy: true })
  const added = join(mods, basename(incoming))
  const archiveReads = () =>
    reads.mock.calls.map((c) => c.arguments[0]).filter((p) => String(p).endsWith('.zip'))
  assert.deepEqual(
    data.archives.map((m) => m.filename),
    ['Existing.zip', 'New.zip'],
  )
  assert.deepEqual(archiveReads(), [incoming, added])
  assert.deepEqual(inspected, [added])
  assert.deepEqual(lookedUp, [createHash('md5').update(commentedZip('new')).digest('hex')])
  assert.ok(stages.every((label) => !label.includes('Existing.zip')))
  reads.mock.resetCalls()
  lookedUp.length = inspected.length = 0
  const duplicate = await session.update({ kind: 'import', files: [incoming], keepCopy: false })
  assert.match(duplicate.warning, /source was kept/)
  assert.deepEqual(archiveReads(), [incoming])
  assert.deepEqual(lookedUp, [])
  assert.deepEqual(inspected, [])
  reads.mock.resetCalls()
  const refreshed = await session.update({ kind: 'refresh' })
  assert.equal(refreshed.archives.length, 3)
  assert.equal(lookedUp.length, 3)
  assert.deepEqual(archiveReads(), [external])
})

test('an offline import into a large library skips previous ZIPs and repeated scans', async (t) => {
  const { base, home, mods, host } = await fixture(t)
  const total = 500
  for (let i = 0; i < total; i += 25) {
    await Promise.all(
      Array.from({ length: 25 }, (_, j) =>
        writeFile(join(mods, 'item-' + (i + j) + '.zip'), commentedZip(String(i + j))),
      ),
    )
  }
  const session = new Session(home, home, host)
  const inspected: string[] = []
  t.mock.method(Automatic.prototype, 'inspect', async (path: string) => {
    inspected.push(path)
  })
  await session.init()
  await session.update({ kind: 'path', field: 'mods' })
  assert.equal(inspected.length, total)
  inspected.length = 0
  const file = join(base, 'extra.zip')
  await writeFile(file, commentedZip('extra'))
  const reads = t.mock.method(fs, 'createReadStream')
  const stages: string[] = []
  host.progress = ({ label }) => stages.push(label)
  const result = await session.update({ kind: 'import', files: [file], keepCopy: true })
  const stored = join(mods, 'extra.zip')
  assert.equal(result.archives.length, total + 1)
  assert.deepEqual(
    reads.mock.calls.map((c) => c.arguments[0]),
    [file, stored],
  )
  assert.deepEqual(inspected, [stored])
  assert.deepEqual(stages, ['Importing extra.zip'])
})

test('an existing ZIP can be re-imported after deletion and a changed duplicate is rechecked', async (t) => {
  const { base, home, mods, host } = await fixture(t)
  const session = new Session(home, home, host)
  await session.init()
  await session.update({ kind: 'path', field: 'mods' })
  const a = join(base, 'Old.zip'),
    b = join(base, 'Renamed.zip')
  await writeFile(a, zip)
  await writeFile(b, zip)
  const add = (p: string) => session.update({ kind: 'import', files: [p], keepCopy: true })
  await add(a)
  const stored = join(mods, 'Old.zip')
  await rm(stored)
  assert.equal((await add(a)).archives.length, 1)
  await writeFile(stored, commentedZip('replacement'))
  const result = await add(b)
  assert.equal(result.archives.length, 2)
  assert.deepEqual(
    result.archives.map((m) => m.id),
    [await hash(stored), await hash(b)],
  )
})

test('a later failure in a batch keeps verified imports visible across restart', async (t) => {
  const { base, home, mods, host } = await fixture(t)
  const session = new Session(home, home, host)
  await session.init()
  await session.update({ kind: 'path', field: 'mods' })
  const good = join(base, 'First.zip'),
    bad = join(base, 'Bad.zip')
  await writeFile(good, zip)
  await writeFile(bad, 'invalid ZIP')
  await assert.rejects(session.update({ kind: 'import', files: [good, bad], keepCopy: false }), /invalid/)
  assert.deepEqual(
    (await session.state()).archives.map((m) => m.filename),
    ['First.zip'],
  )
  assert.deepEqual(await readFile(join(mods, basename(good))), zip)
  assert.equal(await readFile(bad, 'utf8'), 'invalid ZIP')
  const fresh = new Session(home, home, host)
  await fresh.init()
  assert.equal((await fresh.state()).archives[0].id, await hash(join(mods, basename(good))))
})

test('drop-in refresh deduplicates by bytes, remembers renamed files and flags missing selections', async (t) => {
  const { mods } = await fixture(t)
  const a = join(mods, 'first.zip')
  const b = join(mods, 'second.zip')
  await writeFile(a, zip)
  const id = await hash(a)
  await copyFile(a, b)
  const cache = emptyCatalog()
  const list = await scan(mods, cache, [id])
  assert.equal(list.items.length, 1)
  assert.equal(list.items[0].duplicates, 1)
  assert.equal(list.items[0].supported, false)
  await rm(a)
  await rename(b, join(mods, 'renamed.zip'))
  assert.equal((await scan(mods, cache, [id])).items[0].id, id)
  await rm(join(mods, 'renamed.zip'))
  assert.equal((await scan(mods, cache, [id])).items[0].missing, true)
})
test('custom directories survive restart, overlapping paths and unsupported archives are blocked', async (t) => {
  const { home, mods, game, host, paths } = await fixture(t)
  const session = new Session(home, home, host)
  await session.init()
  await session.update({ kind: 'path', field: 'game' })
  await session.update({ kind: 'path', field: 'mods' })
  paths.backups = mods
  await assert.rejects(session.update({ kind: 'path', field: 'backups' }), /separate/)
  await writeFile(join(mods, 'other.zip'), zip)
  const data = await session.update({ kind: 'refresh' })
  await assert.rejects(session.update({ kind: 'toggle', id: data.archives[0].id }), /not supported/)
  await session.update({ kind: 'profile', name: 'Testing' })
  const fresh = new Session(home, home, host)
  await fresh.init()
  assert.equal((await fresh.state()).paths.mods, mods)
  assert.equal((await fresh.state()).paths.game, game)
  await fresh.update({ kind: 'select', id: 'vanilla' })
  await assert.rejects(fresh.update({ kind: 'toggle', id: zipHash.mod }), /editable/)
  await assert.rejects(fresh.update({ kind: 'deleteProfile', id: 'vanilla' }), /protected/)
})
test('a missing enabled archive cannot trigger an unconfirmed launch or a partial build', async (t) => {
  const { home, game, host } = await fixture(t)
  const session = new Session(home, home, host)
  await session.init()
  await session.update({ kind: 'path', field: 'game' })
  const path = join(home, 'manager.json')
  const db = JSON.parse(await readFile(path, 'utf8'))
  db.profiles[0].enabled = [zipHash.mod]
  await writeFile(path, JSON.stringify(db))
  const fresh = new Session(home, home, host)
  await fresh.init()
  await assert.rejects(fresh.update({ kind: 'launch' }), /confirm/)
  await assert.rejects(fresh.update({ kind: 'repack', launch: true }), /Missing or unsupported/)
  assert.equal(await readFile(join(game, 'DataPC.forge'), 'utf8'), 'Test marker only')
  assert.deepEqual((await fresh.update({ kind: 'toggle', id: zipHash.mod })).profiles[0].enabled, [])
})

test('an archive containing alternatives stays in the library but cannot be enabled', async (t) => {
  const { mods } = await fixture(t)
  await writeFile(join(mods, 'Options.zip'), zip)
  const variations = ['Blue/Jacket.data', 'Red/Jacket.data']
  const result = await scan(mods, emptyCatalog(), [], undefined, undefined, async () => ({ variations }))
  assert.equal(result.items.length, 1)
  assert.equal(result.items[0].supported, false)
  assert.equal(result.items[0].gear, undefined)
  assert.deepEqual(result.items[0].variations, variations)
})
test('archive actions resolve only the current library copy, including unrecognized mods', async (t) => {
  const { base, home, mods, host } = await fixture(t)
  const session = new Session(home, home, host)
  await session.init()
  await session.update({ kind: 'path', field: 'mods' })
  const source = join(base, 'Other.zip')
  await writeFile(source, zip)
  const state = await session.update({ kind: 'import', files: [source], keepCopy: true })
  const item = state.archives[0]
  assert.equal(item.supported, false)
  assert.equal(item.mod, undefined)
  const file = join(mods, 'Other.zip')
  assert.equal(await session.archivePath(item.id), file)
  await assert.rejects(session.archivePath(source), /unavailable/)
  await assert.rejects(session.archivePath('../Other.zip'), /unavailable/)
  await writeFile(file, commentedZip('changed'))
  await assert.rejects(session.archivePath(item.id), /changed/)
  const next = await session.update({ kind: 'refresh' })
  await assert.rejects(session.archivePath(item.id), /unavailable/)
  assert.equal(await session.archivePath(next.archives[0].id), file)
  await rm(file)
  await assert.rejects(session.archivePath(next.archives[0].id), /changed/)
})
test('unsupported formats and unresolved game targets preserve their reason', async (t) => {
  const { mods } = await fixture(t)
  await writeFile(join(mods, 'Gear.rar'), 'Rar!')
  await writeFile(join(mods, 'Test.zip'), zip)
  const problem = 'No matching base resource for NewItem'
  const result = await scan(mods, emptyCatalog(), [], undefined, undefined, async () => ({ problem }))
  assert.match(result.items[0].problem!, /ZIP archives/)
  assert.equal(result.items[1].problem, problem)
  assert.equal(
    result.items.every((a) => !a.supported),
    true,
  )
})
test('both import routes stop before file selection or moving files without AnvilToolkit', async (t) => {
  const { base, home, host } = await fixture(t, false)
  const source = join(base, 'Incoming.zip')
  await writeFile(source, zip)
  const session = new Session(home, home, {
    ...host,
    choose: async () => assert.fail('picker must stay closed'),
  })
  await session.init()
  for (const files of [undefined, [source]])
    await assert.rejects(session.update({ kind: 'import', files, keepCopy: false }), /Set up AnvilToolkit/)
  assert.deepEqual(await readFile(source), zip)
  assert.equal((await session.state()).archives.length, 0)
})
