import test, { type TestContext } from 'node:test'
import assert from 'node:assert/strict'
import { createWriteStream } from 'node:fs'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { pipeline } from 'node:stream/promises'
import { mkdir, mkdtemp, readFile, rm, writeFile, rename, readdir } from 'node:fs/promises'
import { ZipFile } from 'yazl'
import { Manager } from '../desktop/library'
import { resourceKey, safeSegment, targets } from '../desktop/paths'
import { targetHint } from '../desktop/routing'
import { variables } from '../desktop/nexus'

const forge = 'DataPC_patch_01.forge'
const teammate = forge + '/Extracted/45_-_TEAMMATE_Template.data'
const resources = 'DataPC_Resources_patch_01.forge'
const file = '1_-_Test.data'
const read = (path: string) => readFile(path, 'utf8')

async function zip(path: string, entries: Record<string, string>) {
  const archive = new ZipFile()
  for (const [name, body] of Object.entries(entries))
    archive.addBuffer(Buffer.from(body), name, { compress: false })
  const output = pipeline(archive.outputStream, createWriteStream(path))
  archive.end()
  await output
}

async function fixture(t: TestContext) {
  const base = await mkdtemp(join(tmpdir(), 'grb-test-'))
  t.after(() => rm(base, { recursive: true, force: true }))
  const root = join(base, 'game', 'Extracted')
  const home = join(base, 'manager')
  const source = join(base, 'mods', 'Main')
  for (const path of [join(root, teammate), join(root, resources), source])
    await mkdir(path, { recursive: true })
  const manager = new Manager(home)
  await manager.init()
  await manager.configure('root', join(base, 'game'))
  const live = join(root, forge, file)
  async function add(name = file) {
    await writeFile(join(source, name), 'replacement')
    const draft = await manager.preview(join(source, name))
    await manager.add(draft.id, draft.name, [forge])
    return draft.id
  }
  return { base, root, home, manager, source, live, add }
}

test('maps common folders to actual extracted names, with no guesses on ambiguity', async (t) => {
  const { root } = await fixture(t)
  const choices = await targets(root)
  assert.equal(targetHint('mod/23_-_TEAMMATE_Template.data', choices), teammate)
  assert.equal(targetHint('X/Resources', choices), resources)
  assert.equal(targetHint('Main/Option A', choices), forge)
  assert.equal(targetHint('Main/DBContainer', choices), '')
  assert.equal(targetHint('Main', [...choices, 'DataPC_patch_01']), '')
  assert.equal(targetHint('Unrecognized', choices), '')
})

test('ZIP imports selected variants only and skips scripts, archives and documentation', async (t) => {
  const { base, manager, root } = await fixture(t)
  const source = join(base, 'variant.zip')
  await zip(source, {
    'A/Main/1_-_Gear.data': 'gear',
    'A/23_-_TEAMMATE_Template/1_-_Gear.BuildTable': 'table',
    'B/Main/1_-_Gear.data': 'other',
    'run.cmd': 'text',
    'tool.exe': 'text',
    'bad.forge': 'text',
    'readme.txt': 'text',
  })
  const { id, groups, ignored } = await manager.preview(source)
  assert.equal(ignored, 4)
  assert.deepEqual(
    groups.map((g) => g.target),
    [forge, teammate, forge],
  )
  await assert.rejects(
    manager.add(
      id,
      'Gear',
      groups.map((g) => g.target),
    ),
    /Multiple versions/,
  )
  await manager.add(id, 'Gear', [forge, teammate, '-'])
  await manager.toggle(id, [])
  assert.equal(await read(join(root, forge, '1_-_Gear.data')), 'gear')
  assert.equal(await read(join(root, teammate, '1_-_Gear.BuildTable')), 'table')
  assert.deepEqual((await manager.state()).pending, [teammate, forge])
  await assert.rejects(manager.done(forge), /inner/)
  await manager.done(teammate)
  await manager.done(forge)
  await manager.toggle(id, [])
  assert.deepEqual(await readdir(join(root, teammate)), [])
})

test('backs up and restores existing files across restarts and refuses stale approval', async (t) => {
  const { home, live, manager, add } = await fixture(t)
  const id = await add()
  const plan = await manager.plan(id)
  await writeFile(live, 'before')
  await assert.rejects(manager.toggle(id, plan), /changed/)
  await manager.toggle(id, await manager.plan(id))
  assert.equal(await read(live), 'replacement')
  const restart = new Manager(home)
  await restart.init()
  await assert.rejects(restart.remove(id), /Disable/)
  await restart.toggle(id, await restart.plan(id))
  assert.equal(await read(live), 'before')
  await restart.remove(id)
  assert.equal((await restart.state()).mods.length, 0)
})

test('blocks two active mods with colliding names even if numbering differs', async (t) => {
  const { manager, add } = await fixture(t)
  const first = await add()
  const other = await add('99_-_TEST.data')
  assert.equal(resourceKey(forge, file), resourceKey(forge, '99_-_TEST.data'))
  await manager.toggle(first, [])
  await assert.rejects(manager.plan(other), /conflicts/)
  await manager.toggle(first, [])
  await manager.toggle(other, [])
})

test('refuses to undo outside edits, silent overwrites, or a damaged backup', async (t) => {
  const { manager, live, home, add } = await fixture(t)
  const id = await add()
  await writeFile(live, 'original')
  await manager.toggle(id, await manager.plan(id))
  await writeFile(live, 'hand-edited')
  await assert.rejects(manager.toggle(id, await manager.plan(id)), /changed outside/)
  assert.equal(await read(live), 'hand-edited')
  await writeFile(live, 'replacement')
  await writeFile(join(home, 'packages', id, '0.original'), 'damaged')
  await assert.rejects(manager.toggle(id, await manager.plan(id)), /damaged backup/)
  assert.equal(await read(live), 'replacement')
})

test('blocks replacing a container while nested edits are active or awaiting repack', async (t) => {
  const { manager, add, source } = await fixture(t)
  const whole = await add('23_-_TEAMMATE_Template.data')
  const entry = join(source, '1_-_custom.BuildTable')
  await writeFile(entry, 'edit')
  const draft = await manager.preview(entry)
  await manager.add(draft.id, 'Edit', [teammate])
  await manager.toggle(draft.id, [])
  await assert.rejects(manager.plan(whole), /conflicts/)
  await manager.toggle(draft.id, [])
  await assert.rejects(manager.plan(whole), /pending edits/)
  await manager.done(teammate)
  await manager.toggle(whole, [])
  await assert.rejects(manager.plan(draft.id), /conflicts/)
})

test('rejects broken or unsafe ZIPs, malformed filenames and paths outside targets', async (t) => {
  const { manager, base, source, home } = await fixture(t)
  for (const path of [
    '.',
    '..',
    'bad/name',
    'C:drive',
    'path\\file',
    'foo.',
    'NUL.data',
    'COM1.data',
    'a:data',
  ])
    assert.throws(() => safeSegment(path))
  const path = join(base, 'broken.zip')
  await zip(path, { 'Main/item.data': 'Test integrity' })
  const buffer = await readFile(path)
  buffer[buffer.indexOf('Test integrity')] ^= 1
  await writeFile(path, buffer)
  await assert.rejects(manager.preview(path), /Corrupt/)
  await zip(path, { 'XX/item.data': 'payload' })
  await writeFile(
    path,
    Buffer.from((await readFile(path)).toString('latin1').replaceAll('XX/', '../'), 'latin1'),
  )
  await assert.rejects(manager.preview(path))
  assert.deepEqual(await readdir(join(home, 'incoming')), [])
  await writeFile(join(source, file), 'test')
  const draft = await manager.preview(source)
  await assert.rejects(manager.add(draft.id, 'Unsafe', ['../../outside']), /existing unpacked/)
})

test('incomplete changes are reversed on restart, completed ones are left alone', async (t) => {
  const { manager, live, add, home } = await fixture(t)
  const id = await add()
  await writeFile(live, 'original')
  await manager.toggle(id, await manager.plan(id))
  const enabled = (await manager.state()).mods[0]
  const journal = join(home, 'operation.json')
  await writeFile(journal, JSON.stringify({ ...enabled, enabled: false }))
  await manager.recover()
  assert.equal(await read(live), 'replacement')
  await writeFile(journal, JSON.stringify(enabled))
  await writeFile(live, 'original')
  await new Manager(home).init()
  assert.equal(await read(live), 'replacement')
})

test('missing targets and workspace changes cannot strand enabled packages', async (t) => {
  const { manager, add, root, base } = await fixture(t)
  const id = await add()
  await manager.toggle(id, [])
  await mkdir(join(base, 'other', forge), { recursive: true })
  await assert.rejects(manager.configure('root', join(base, 'other')), /Disable/)
  await rename(join(root, forge), join(root, 'old'))
  await assert.rejects(manager.plan(id), /Missing/)
})

test('scopes Nexus searches to Breakpoint and clears time filter for mod IDs', () => {
  for (const text of ['#16', '16', 'https://www.nexusmods.com/ghostreconbreakpoint/mods/16?tab=files']) {
    const { where } = variables({ text, category: '', sort: 'popular', page: 0 })
    assert.equal(where.modId?.value, '16')
    assert.equal(where.gameId.value, '3030')
    assert.equal(where.adultContent.value, false)
    assert.equal(where.createdAt, undefined)
  }
})
