import test, { type TestContext } from 'node:test'
import assert from 'node:assert/strict'
import { tmpdir } from 'node:os'
import { basename, dirname, join } from 'node:path'
import {
  copyFile,
  link,
  mkdir,
  mkdtemp,
  readFile,
  readdir,
  realpath,
  rename,
  rm,
  writeFile,
} from 'node:fs/promises'
import {
  archives,
  resources,
  Deployment,
  hash,
  save,
  validArchiveSet,
  type Digests,
} from '../desktop/deployment'

import { Backups } from '../desktop/backups'
import { Automatic } from '../desktop/automatic'

const idle = async () => {}
async function fixture(t: TestContext, swap = rename) {
  const parent = await realpath(tmpdir())
  const base = await mkdtemp(join(parent, 'grb-unit-'))
  t.after(async () => {
    const resolved = await realpath(base)
    assert.equal(dirname(resolved), parent)
    assert.equal(resolved, base)
    assert.match(basename(resolved), /^grb-unit-[a-zA-Z0-9]{6}$/)
    await rm(resolved, { recursive: true, force: true })
  })
  const game = join(base, 'game')
  const candidate = join(base, 'built')
  const home = join(base, 'profile')
  async function files(folder: string, version: string) {
    await mkdir(folder)
    const digests = {} as Digests
    for (const name of archives) {
      await writeFile(join(folder, name), name + version)
      digests[name] = await hash(join(folder, name))
    }
    return digests
  }
  const original = await files(game, 'original')
  const modded = await files(candidate, 'UE')
  const d = new Deployment(home, idle, swap)
  await d.backupOriginals(game, original)
  const install = () => d.install(game, candidate, original, modded)
  return { game, candidate, home, original, modded, d, install }
}

test('install, restart and restore without needing either ZIP or the built archives', async (t) => {
  const { d, home, game, original, modded, install } = await fixture(t)
  await install()
  await d.verify(game, modded)
  await d.verify(d.backup, original)
  await assert.rejects(install, /previous installation/)
  const fresh = new Deployment(home, idle)
  assert.equal((await fresh.read())?.phase, 'installed')
  await fresh.restore()
  await fresh.verify(game, original)
  assert.equal((await fresh.read())?.phase, 'restored')
  await assert.rejects(fresh.restore(), /Nothing to restore/)
  await install()
  await fresh.verify(game, modded)
})

test('second rename failure rolls back the first archive and cleans the temporary files', async (t) => {
  let swaps = 0
  const { d, game, original, install } = await fixture(t, async (from, to) => {
    if (++swaps === 2) throw Error('simulated sharing violation')
    return rename(from, to)
  })
  await assert.rejects(install, /original archives are in place/)
  assert.equal(swaps, 3)
  await d.verify(game, original)
  assert.equal((await d.read())?.phase, 'restored')
  assert.deepEqual((await readdir(game)).sort(), [...archives].sort())
})

test('interruption persists across restarts and a new process can finish restoring', async (t) => {
  let swaps = 0
  const { home, game, d, original, modded, install } = await fixture(t, async (from, to) => {
    if (++swaps > 1) throw Error('file locked')
    return rename(from, to)
  })
  await assert.rejects(install, /interrupted/)
  assert.equal((await d.read())?.phase, 'restoring')
  assert.equal(await hash(join(game, archives[0])), modded[archives[0]])
  assert.equal(await hash(join(game, archives[1])), original[archives[1]])
  const fresh = new Deployment(home, idle)
  await fresh.restore()
  await fresh.verify(game, original)
})

test('unexpected edits to either archive stop restore before any replacement', async (t) => {
  const { game, d, modded, install } = await fixture(t)
  await install()
  const file = join(game, archives[1])
  await writeFile(file, 'outside edit')
  await assert.rejects(d.restore(), /outside the manager/)
  assert.equal(await hash(join(game, archives[0])), modded[archives[0]])
  assert.equal(await readFile(file, 'utf8'), 'outside edit')
})

test('invalid backups are never silently replaced or used for restore', async (t) => {
  const { game, d, modded, original, install } = await fixture(t)
  await install()
  const file = join(d.backup, archives[1])
  await writeFile(file, 'corrupted')
  await assert.rejects(d.restore(), /differs/)
  await assert.rejects(d.backupOriginals(game, original), /differs/)
  await d.verify(game, modded)
  assert.equal(await readFile(file, 'utf8'), 'corrupted')
})

test('a changed candidate is rejected before a single swap', async (t) => {
  let count = 0
  const { game, candidate, d, original, install } = await fixture(t, async () => {
    count++
  })
  await writeFile(join(candidate, archives[1]), 'different')
  await assert.rejects(install, /copy failed verification/)
  assert.equal(count, 0)
  await d.verify(game, original)
})

test('a changed game build, a running game and hard linked archives block installation', async (t) => {
  const { game, home, d, candidate, original, modded, install } = await fixture(t)
  const running = new Deployment(home, async () => {
    throw Error('game running')
  })
  await assert.rejects(running.install(game, candidate, original, modded), /game running/)
  await d.verify(game, original)
  const file = join(game, archives[0])
  await writeFile(file, 'unknown version')
  await assert.rejects(install, /differs/)
  await link(file, join(home, 'linked'))
  await assert.rejects(install, /unlinked file/)
  assert.equal(await d.read(), undefined)
  assert.equal(await readFile(file, 'utf8'), 'unknown version')
})

test('recovery cleans staged siblings left by a crash between swaps', async (t) => {
  const { game, home, d, original, install } = await fixture(t)
  await install()
  const r = (await d.read())!
  await save(join(home, 'deployment.json'), { ...r, phase: 'installing' })
  const name = archives[1]
  const staged = join(game, '.grb-' + r.id + '-' + name + '.tmp')
  await rename(join(game, name), staged)
  await copyFile(join(d.backup, name), join(game, name))
  await new Deployment(home, idle).restore()
  await d.verify(game, original)
  assert.deepEqual((await readdir(game)).sort(), [...archives].sort())
})

async function multi(t: TestContext) {
  const base = await fixture(t)
  const { game, d, original, candidate } = base
  await writeFile(join(game, resources), 'clean resources')
  const clean = { ...original, [resources]: await hash(join(game, resources)) }
  await d.backupOriginals(game, clean)
  const build = async (dir: string, names: string[]) => {
    const files: Digests = {}
    for (const n of names) {
      await writeFile(join(candidate, n), n + ' ' + dir)
      files[n] = await hash(join(candidate, n))
    }
    return files
  }
  return { ...base, clean, build }
}
test('gear-only -> combined -> UE only -> gear restores retired archives and tracks the current IDs', async (t) => {
  const { game, home, clean, build, d, candidate } = await multi(t)
  const [base, patch] = archives
  const gearClean = { [patch]: clean[patch], [resources]: clean[resources] }
  const ids = ['A'.repeat(64), 'B'.repeat(64)]
  const gear = await build('gear', [patch, resources])
  await d.install(game, candidate, gearClean, gear, [ids[0]])
  await d.verify(game, { ...clean, ...gear })
  const both = await build('gear + UE', [base, patch, resources])
  await d.install(game, candidate, clean, both, ids)
  await d.verify(game, both)
  assert.deepEqual((await new Deployment(home, idle).read())?.mods, ids)
  const ue = await build('UE', [base, patch])
  await d.install(game, candidate, { [base]: clean[base], [patch]: clean[patch] }, ue, [ids[1]])
  await d.verify(game, { ...clean, ...ue })
  assert.deepEqual(Object.keys((await d.read())!.modded), [base, patch])
  const next = await build('gear', [patch, resources])
  await d.install(game, candidate, gearClean, next, [ids[0]])
  await d.verify(game, { ...clean, ...gear })
  await new Deployment(home, idle).restore()
  await d.verify(game, clean)
})
test('switching from a legacy UE deployment checks every existing file before changing anything', async (t) => {
  const { game, home, clean, build, d, install, candidate, modded } = await multi(t)
  await install()
  const [base, patch] = archives
  const gear = await build('gear', [patch, resources])
  await writeFile(join(game, base), 'external changes')
  await assert.rejects(
    d.install(game, candidate, { [patch]: clean[patch], [resources]: clean[resources] }, gear, [
      'A'.repeat(64),
    ]),
    /differs|changed outside/,
  )
  assert.equal((await d.read())?.phase, 'installed')
  await d.verify(game, { [patch]: modded[patch], [resources]: clean[resources] })
  await assert.rejects(new Deployment(home, idle).restore(), /outside the manager/)
})
test('interrupted profile change can recover both old and new archive sets', async (t) => {
  const { game, home, clean, build, install, candidate } = await multi(t)
  await install()
  const patch = archives[1]
  const gear = await build('gear', [patch, resources])
  let swaps = 0
  const failed = new Deployment(home, idle, async (from, to) => {
    if (++swaps > 1) throw Error('simulated locked file')
    await rename(from, to)
  })
  await assert.rejects(
    failed.install(game, candidate, { [patch]: clean[patch], [resources]: clean[resources] }, gear, [
      'A'.repeat(64),
    ]),
    /interrupted/,
  )
  const fresh = new Deployment(home, idle)
  await fresh.restore()
  await fresh.verify(game, clean)
  assert.deepEqual((await readdir(game)).sort(), [...archives, resources].sort())
})
test('an unexpected archive path in the recovery record cannot become a restore target', async (t) => {
  const { game, home, d, install } = await fixture(t)
  await install()
  const r = (await d.read())!
  r.original['../other.forge'] = 'A'.repeat(64)
  r.modded['../other.forge'] = 'B'.repeat(64)
  await save(join(home, 'deployment.json'), r)
  await assert.rejects(d.restore(), /Invalid recovery/)
  assert.deepEqual((await readdir(game)).sort(), [...archives].sort())
})
test('gear-only automatic backups show only affected files and flag missing originals', async (t) => {
  const { game, candidate, home, clean, build } = await multi(t)
  const [base, patch] = archives
  const engine = new Automatic(home, home, () => {}, game, join(home, 'gear-originals'))
  const backup = new Backups(engine, home, () => {})
  const original = { [patch]: clean[patch], [resources]: clean[resources] }
  const d = engine.deployment
  await d.backupOriginals(game, original)
  const gear = await build('gear', [patch, resources])
  await d.install(game, candidate, original, gear, ['C'.repeat(64)])
  await backup.markOriginalsVerified([patch, resources])
  const current = await backup.overview()
  assert.deepEqual(current.backups[0].files, [patch, resources])
  assert.equal(current.backups[0].status, 'verified')
  await copyFile(join(game, base), join(d.backup, base))
  await backup.markOriginalsVerified([patch, resources])
  assert.equal((await backup.overview()).backups[0].status, 'unchecked')
  await rm(join(d.backup, resources))
  assert.equal((await backup.overview()).backups[0].status, 'damaged')
  await assert.rejects(d.restore(), /regular, unlinked file/)
  await d.verify(game, gear)
})

test('each patch can be managed by itself but a base replacement requires the main patch', () => {
  assert.equal(validArchiveSet([resources]), true)
  assert.equal(validArchiveSet([archives[1]]), true)
  for (const group of [
    [],
    [archives[0]],
    [archives[1], archives[1]],
    [resources, resources],
    [archives[0], resources],
    [archives[1], 'unknown.forge'],
  ]) {
    assert.equal(validArchiveSet(group), false)
  }
})
test('disjoint switches between resources and UE restore retired files across restarts', async (t) => {
  const { game, home, clean, original, build, d, candidate } = await multi(t)
  const single = { [resources]: clean[resources] }
  const hair = await build('hair', [resources])
  await d.install(game, candidate, single, hair, ['A'.repeat(64)])
  const fresh = new Deployment(home, idle)
  assert.deepEqual((await fresh.read())?.original, single)
  await fresh.verify(game, { ...clean, ...hair })
  const ue = await build('UE', [...archives])
  await fresh.install(game, candidate, original, ue, ['B'.repeat(64)])
  await fresh.verify(game, { ...clean, ...ue })
  await fresh.install(game, candidate, single, hair, ['A'.repeat(64)])
  await fresh.verify(game, { ...clean, ...hair })
  await new Deployment(home, idle).restore()
  await d.verify(game, clean)
})
