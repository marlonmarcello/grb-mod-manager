import test, { type TestContext } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtemp, writeFile, readFile, rm, realpath } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join, dirname, basename } from 'node:path'
import { execFileSync } from 'node:child_process'
import { AppUpdates, installGuid } from '../desktop/updates'
import { assetName, selectRelease, installerDigest, repository, releaseRoot } from '../desktop/releases'
import type { ReleaseInfo, UpdateState } from '../desktop/api'

const hash = 'ba'.repeat(32)
const release: ReleaseInfo = {
  version: '0.2.0',
  preview: true,
  attested: true,
  date: '2026-12-01',
  notes: 'Notes',
  bytes: 99,
}
function row(version: string, preview = false) {
  return {
    tag_name: 'v' + version,
    prerelease: preview,
    draft: false,
    published_at: release.date,
    body: 'Notes',
    assets: [assetName(version, true), assetName(version, false), 'windows-update.sigstore.json'].map(
      (name) => ({ name, state: 'uploaded', size: 99 }),
    ),
  }
}
async function fixture(t: TestContext, installed = true) {
  const parent = await realpath(tmpdir())
  const folder = await mkdtemp(join(parent, 'grb-update-'))
  t.after(async () => {
    const dir = await realpath(folder)
    assert.equal(dirname(dir), parent)
    assert.match(basename(dir), /^grb-update-[a-z0-9]{6}$/i)
    await rm(dir, { recursive: true, force: true })
  })
  const calls: string[] = []
  const changes: UpdateState[] = []
  const services = {
    installed: async () => installed,
    idle: async () => {
      calls.push('idle')
    },
    check: async () => ({ ...release }),
    download: async (_: ReleaseInfo, _cache: string, path: string, progress: (n: number) => void) => {
      await writeFile(path, 'test')
      progress(50)
      return hash
    },
    launch: async (path: string, digest: string) => {
      assert.equal(await readFile(path, 'utf8'), 'test')
      assert.equal(digest, hash)
      calls.push('installer')
      return 'started'
    },
  }
  const create = () =>
    new AppUpdates(
      '0.1.0',
      folder,
      true,
      (s) => changes.push(s),
      async (url) => {
        calls.push(url)
      },
      services,
    )
  const app = create()
  await app.init()
  return { app, folder, calls, changes, services, create }
}
test('selects the newest compatible upload, excludes drafts and honors preview settings', () => {
  const rows = [
    row('0.2.0', true),
    row('0.1.9'),
    { ...row('1.0.0'), draft: true },
    row('1.2.0-beta.1'),
    row('0.1.10'),
    row('invalid'),
  ]
  assert.equal(selectRelease(rows, '0.1.0', false, true)?.version, '0.1.10')
  assert.equal(selectRelease(rows, '0.1.0', true, false)?.version, '1.2.0-beta.1')
  assert.equal(selectRelease(rows, '2.0.0', true, true), undefined)
  const next = row('3.0.0')
  next.assets[0].name = 'not-the-installer.exe'
  assert.equal(selectRelease([next], '0.1.0', true, true), undefined)
  assert.equal(selectRelease([next], '0.1.0', true, false)?.version, '3.0.0')
})
test('provenance must name one exact installer, the repository, workflow and main', () => {
  const name = assetName('0.1.1', true)
  const source = {
    ref: 'refs/heads/main',
    repository: 'https://github.com/' + repository,
    path: '.github/workflows/windows.yml',
  }
  const statement = {
    _type: 'https://in-toto.io/Statement/v1',
    predicateType: 'https://slsa.dev/provenance/v1',
    subject: [{ name, digest: { sha256: hash } }],
    predicate: { buildDefinition: { externalParameters: { workflow: source } } },
  }
  assert.equal(installerDigest(statement, name), hash)
  assert.throws(() => installerDigest(statement, 'another.exe'))
  assert.throws(() =>
    installerDigest({ ...statement, subject: statement.subject.concat(statement.subject) }, name),
  )
  for (const key of ['ref', 'repository', 'path'] as const) {
    const copy = structuredClone(statement)
    copy.predicate.buildDefinition.externalParameters.workflow[key] += '-wrong'
    assert.throws(() => installerDigest(copy, name))
  }
})
test('installed update only launches after download, explicit install and idle check', async (t) => {
  const { app, calls, changes, services } = await fixture(t)
  await app.command('check')
  await assert.rejects(app.command('install'))
  assert.equal((await app.command('download')).status, 'ready')
  assert.ok(changes.some((c) => c.percent === 50))
  assert.deepEqual(calls, [])
  const original = services.idle
  services.idle = async () => {
    throw Error('Game busy')
  }
  await assert.rejects(app.command('install'), /busy/)
  assert.equal(app.snapshot.status, 'ready')
  services.idle = original
  await app.command('install')
  assert.deepEqual(calls, ['idle', 'installer'])
})
test('corrupt downloads, missing attestations and changed installers never initiate a restart', async (t) => {
  const { app, services, calls } = await fixture(t)
  services.check = async () => ({ ...release, attested: false })
  await app.command('check')
  await assert.rejects(app.command('download'), /manual/)
  services.check = async () => release
  await app.command('check')
  const original = services.download
  services.download = async () => {
    throw Error('wrong digest')
  }
  await app.command('download')
  assert.equal(app.snapshot.status, 'available')
  await assert.rejects(app.command('install'))
  services.download = original
  services.launch = async () => 'changed'
  await app.command('download')
  await app.command('install')
  assert.match(app.snapshot.error!, /changed/)
  await assert.rejects(app.command('install'))
  assert.deepEqual(calls, ['idle'])
})
test('portable updates open one fixed GitHub asset, preferences persist', async (t) => {
  const { app, create, calls } = await fixture(t, false)
  await app.command('check')
  await assert.rejects(app.command('download'))
  await app.command('portable')
  assert.deepEqual(calls, [releaseRoot + '/download/v0.2.0/GRB-Mod-Manager-v0.2.0-win-x64.zip'])
  await app.command('automatic', false)
  await app.command('previews', false)
  const next = create()
  await next.init()
  assert.equal(next.snapshot.automatic, false)
  assert.equal(next.snapshot.previews, false)
})
test(
  'Windows helper refuses an altered installer before running anything',
  { skip: process.platform !== 'win32' },
  async (t) => {
    const { folder } = await fixture(t)
    const config = JSON.parse(await readFile('package.json', 'utf8'))
    assert.equal(installGuid, config.build.nsis.guid)
    const file = join(folder, 'installer.exe')
    await writeFile(file, 'changed')
    const script = await readFile('desktop/update-installer.ps1', 'utf8')
    const result = execFileSync(
      'powershell.exe',
      ['-NoProfile', '-NonInteractive', '-EncodedCommand', Buffer.from(script, 'utf16le').toString('base64')],
      {
        encoding: 'utf8',
        windowsHide: true,
        timeout: 30000,
        env: { ...process.env, GRB_UPDATE_FILE: file, GRB_UPDATE_DIGEST: hash },
      },
    )
    assert.equal(result.trim(), 'changed')
  },
)
