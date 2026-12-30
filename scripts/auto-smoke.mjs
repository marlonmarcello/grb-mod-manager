import yauzl from 'yauzl'
import yazl from 'yazl'
import { buffer } from 'node:stream/consumers'
import { utimes } from 'node:fs/promises'
import { copyResourceIndex } from './resource-fixture.mjs'
import { _electron } from 'playwright-core'
import { createReadStream } from 'node:fs'
import {
  copyFile,
  lstat,
  open,
  mkdir,
  mkdtemp,
  readdir,
  readFile,
  realpath,
  rm,
  writeFile,
} from 'node:fs/promises'
import { createHash } from 'node:crypto'
import { basename, dirname, join, resolve } from 'node:path'
import { tmpdir } from 'node:os'
import assert from 'node:assert/strict'

// Run the packaged UI with real downloads. No user-supplied destination is accepted.
const { GRB_FIXTURE: source, GRB_TOOLKIT_ZIP: toolkit, GRB_MOD_ZIP: mod } = process.env
assert.ok(source && toolkit && mod, 'Set GRB_FIXTURE (original archives), GRB_TOOLKIT_ZIP and GRB_MOD_ZIP')
const exe = resolve('artifacts', 'win-unpacked', 'GRB Mod Manager.exe')
const snapshots = resolve('.test-data')
await mkdir(snapshots, { recursive: true })
const parent = await realpath(tmpdir())
const work = await mkdtemp(join(parent, 'grb-test-'))
const local = join(work, 'local')
const home = join(local, 'GRB Mod Manager', 'Automatic')
const game = join(work, 'Test game')
const profile = join(work, 'profile')
const names = ['DataPC.forge', 'DataPC_patch_01.forge']
const freshGear = process.argv.includes('--fresh-gear')
const resourceTest = process.argv.includes('--resources')
const { GRB_HAIR_ZIP: hair, GRB_ALMA_ZIP: alma, GRB_BASE_RESOURCES: baseResources } = process.env
if (resourceTest)
  assert.ok(hair && alma && baseResources, 'Set GRB_HAIR_ZIP, GRB_ALMA_ZIP and GRB_BASE_RESOURCES')
const gamerTest = process.argv.includes('--gamer')
const { GRB_FACE_ZIP: face, GRB_STYLES_ZIP: styles } = process.env
if (gamerTest) assert.ok(face && styles, 'Set GRB_FACE_ZIP and GRB_STYLES_ZIP')
const slingTest = process.argv.includes('--sling')
const { GRB_SLING_ZIP: sling, GRB_ANIM_ZIP: anim } = process.env
if (slingTest) assert.ok(sling && anim, 'Set GRB_SLING_ZIP and GRB_ANIM_ZIP')
const withGear = slingTest || gamerTest || resourceTest || freshGear || process.argv.includes('--gear')
const { GRB_RESOURCE_ORIGINAL: resource, GRB_VEST_ZIP: vest, GRB_TOP_ZIP: top } = process.env
if (withGear) assert.ok(resource && baseResources, 'Set GRB_RESOURCE_ORIGINAL and GRB_BASE_RESOURCES')
if (withGear && !slingTest && !gamerTest && !resourceTest)
  assert.ok(vest && top, 'Set GRB_VEST_ZIP and GRB_TOP_ZIP')
const resourceName = 'DataPC_Resources_patch_01.forge'
const allNames = withGear ? [...names, resourceName] : names
const receipt = async () => JSON.parse(await readFile(join(home, 'deployment.json'), 'utf8'))
async function digest(file) {
  const hash = createHash('sha256')
  for await (const chunk of createReadStream(file)) hash.update(chunk)
  return hash.digest('hex').toUpperCase()
}
const digests = async (dir) =>
  Object.fromEntries(await Promise.all(names.map(async (n) => [n, await digest(join(dir, n))])))
const errors = []
let app, page
const button = (name) => page.getByRole('button', { name, exact: true })
const click = (name) => button(name).click()
const shot = (name) => page.screenshot({ path: join(snapshots, 'auto-' + name + '.png') })
const selection = async () => JSON.parse(await readFile(join(dirname(home), 'manager.json'), 'utf8'))
const select = async (label, path) => {
  await app.evaluate(({ dialog }, file) => {
    dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [file] })
  }, path)
  await click(label)
  await settle()
}
async function launch() {
  app = await _electron.launch({
    executablePath: exe,
    args: ['--user-data-dir=' + profile],
    env: { ...process.env, LOCALAPPDATA: local },
    timeout: 30000,
  })
  page = await app.firstWindow()
  page.setDefaultTimeout(22000)
  page.on('pageerror', (e) => errors.push(e.message))
  const identity = await app.evaluate(({ app, BrowserWindow }) => {
    const win = BrowserWindow.getAllWindows()[0]
    win.webContents.setBackgroundThrottling(false)
    win.hide()
    return [app.isPackaged, app.getPath('userData'), process.env.LOCALAPPDATA]
  })
  assert.deepEqual(identity, [true, profile, local])

  await page.locator('.profilePicker').waitFor()
  await app.evaluate(({ shell }) => {
    globalThis.testLaunch = []
    shell.openPath = async (target) => {
      globalThis.testLaunch.push(target)
      return ''
    }
  })
  await page.evaluate(() => document.fonts.ready)
}
const calls = () => app.evaluate(() => globalThis.testLaunch)
async function assertIsolated() {
  const paths = (await selection()).paths
  assert.equal(paths.game, game)
  assert.equal(await realpath(game), game)
  assert.equal(await realpath(home), home)
  assert.equal(paths.backups, backup)
  assert.equal(paths.mods, library)
  assert.equal(await readFile(join(game, 'GRB.exe'), 'utf8'), 'Test marker only')
  for (const n of allNames) assert.equal((await lstat(join(game, n))).nlink, 1)
}
const backup = join(work, 'Snapshots'),
  library = join(work, 'Library')
const incoming = join(work, basename(mod))
async function settle() {
  await page.locator('dialog').waitFor({ state: 'detached', timeout: 300000 })
  if (await page.locator('.notice.error').count())
    throw Error(await page.locator('.notice.error').innerText())
}
async function changeProfile(name) {
  await click('Switch profile')
  await click(name)
  await settle()
  assert.equal(await page.locator('.profilePicker b').innerText(), name)
}
async function playMenu(name) {
  await click('Launch options')
  await page.locator('.launchMenu').getByRole('button', { name, exact: true }).click()
}
const changed = async (value) => {
  await page
    .locator('.gameState b')
    .getByText(value ? 'Repack needed' : 'Up to date', { exact: true })
    .waitFor()
}
async function apply(alsoLaunch, expected = names) {
  await assertIsolated()
  const label = alsoLaunch ? 'Repack & Launch' : 'Repack'
  await playMenu(label)
  await page.locator('.reviewFiles').waitFor()
  const state = await page.evaluate(() => window.grb.update({ kind: 'state' }))
  assert.equal(state.paths.game, game)
  const current = state.profiles.find((p) => p.id === state.current)
  assert.equal(await page.locator('.reviewProfile h3').innerText(), 'Profile: ' + current.name)
  assert.equal(
    await page.locator('.reviewProfile span').innerText(),
    'Enabled mods: ' + current.enabled.length,
  )
  assert.deepEqual(await page.locator('.reviewFiles li').allTextContents(), expected)
  const body = await page.locator('dialog').innerText()
  assert.ok(!body.includes(game) && !body.includes(basename(mod)) && !body.includes('Unlock Everything'))
  assert.match(
    body,
    current.enabled.length ? /manager will automatically back up/ : /manager will restore and verify/,
  )
  assert.match(body, alsoLaunch ? /will launch after verification/ : /will stay closed/)
  assert.ok(body.indexOf('save changes') >= 0 && body.indexOf('save changes') < body.indexOf(expected[0]))
  await shot(current.enabled.length ? 'review-launch' : 'review-vanilla')
  await page.getByRole('dialog').getByRole('button', { name: label, exact: true }).click()
  await page.locator('.working').waitFor()
  await settle()
  await changed(false)
}
async function checkLongReview() {
  const size = await app.evaluate(({ BrowserWindow }) => {
    const win = BrowserWindow.getAllWindows()[0]
    const size = win.getSize()
    win.setSize(985, 650)
    return size
  })
  await page.waitForFunction(() => innerHeight <= 650)
  // Exercise a future many-archive layout with a long name. Cancel without applying.
  const fits = await page.locator('dialog').evaluate((dialog) => {
    dialog.querySelector('.reviewProfile h3').textContent = 'Profile: ' + 'W'.repeat(48)
    const list = dialog.querySelector('.reviewFiles ul')
    for (let i = 1; i <= 100; i++) {
      const li = document.createElement('li')
      li.textContent = 'Example_' + i + '.forge'
      list.appendChild(li)
    }
    dialog.querySelector('#fileListTitle').textContent = 'Game files to update (' + list.children.length + ')'
    list.scrollTop = list.scrollHeight
    const note = dialog.querySelector('.repackNote').getBoundingClientRect()
    const box = list.getBoundingClientRect()
    const actions = dialog.querySelector('.dialogFoot').getBoundingClientRect()
    return {
      scrolled: list.scrollTop > 0,
      visible:
        box.height >= 48 &&
        note.top >= 0 &&
        note.bottom <= box.top &&
        box.bottom <= actions.top &&
        actions.bottom <= innerHeight,
      overflow: dialog.scrollHeight - dialog.clientHeight,
    }
  })
  await shot('review-long')
  assert.ok(fits.scrolled && fits.visible && fits.overflow <= 1, JSON.stringify(fits))
  await click('Cancel')
  await app.evaluate(({ BrowserWindow }, size) => BrowserWindow.getAllWindows()[0].setSize(...size), size)
}
async function verifyGear(cleanResources, originals, before) {
  await assertIsolated()
  const targets = [names[1], resourceName]
  const toggleMod = async (name) => {
    await page.getByRole('switch', { name: 'Enable ' + name, exact: true }).click()
    await settle()
  }
  const gearFile = join(game, resourceName)
  assert.equal(await digest(gearFile), cleanResources)
  await copyFile(vest, join(library, 'Vest.zip'))
  await copyFile(top, join(library, 'Top.zip'))
  // Alter only the ZIP comment on a private copy to produce a distinct conflicting archive.
  const duplicate = join(library, 'Alternate.zip')
  await copyFile(top, duplicate)
  const file = await open(duplicate, 'r+')
  try {
    const pos = (await file.stat()).size - 22
    const header = Buffer.alloc(22)
    await file.read(header, 0, 22, pos)
    assert.equal(header.readUInt32LE(0), 0x06054b50)
    assert.equal(header.readUInt16LE(20), 0)
    await file.write(Buffer.from([1, 0, 65]), 0, 3, pos + 20)
  } finally {
    await file.close()
  }
  await click('Library')
  await click('Refresh')
  await settle()
  await toggleMod('Top')
  await toggleMod('Alternate')
  await page.locator('.modProblem').waitFor()
  const warning = await page.locator('.modProblem').innerText()
  assert.ok(warning.includes('Top') && warning.includes('Alternate'))
  await shot('conflict')
  await click('Launch options')
  assert.ok(
    await page.locator('.launchMenu').getByRole('button', { name: 'Repack', exact: true }).isDisabled(),
  )
  await click('Launch options')
  await assert.rejects(
    page.evaluate(() => window.grb.update({ kind: 'repack', launch: false })),
    /both change/,
  )
  assert.equal((await receipt()).phase, 'installed')
  await toggleMod('Alternate')
  await toggleMod('Vest')
  await shot('gear')
  await apply(false, allNames)
  const combined = await receipt()
  assert.equal(combined.mods.length, 3)
  assert.equal(await digest(gearFile), combined.modded[resourceName])
  assert.notEqual(await digest(gearFile), cleanResources)
  assert.equal(await digest(join(originals, resourceName)), cleanResources)
  assert.equal(await digest(join(game, names[0])), combined.modded[names[0]])
  console.log('Legacy UE receipt, gear conflict blocking and three-mod repack passed.')
  await toggleMod('Unlock Everything 3.0')
  await apply(false, allNames)
  const gear = await receipt()
  assert.deepEqual(Object.keys(gear.original).sort(), [...targets].sort())
  assert.equal(gear.mods.length, 2)
  assert.equal(await digest(join(game, names[0])), before[names[0]])
  assert.notEqual(gear.modded[names[1]], combined.modded[names[1]])
  await toggleMod('Vest')
  await apply(false, targets)
  const single = await receipt()
  assert.equal(single.mods.length, 1)
  assert.notEqual(single.modded[resourceName], gear.modded[resourceName])
  await app.close()
  app = undefined
  await launch()
  await changed(false)
  await assertIsolated()
  assert.equal(await page.getByRole('switch', { checked: true }).count(), 1)
  await changeProfile('Vanilla')
  await changed(true)
  await apply(false, targets)
  assert.equal(await digest(gearFile), cleanResources)
  assert.deepEqual(await digests(game), before)
  console.log('Gear-only, single-piece, restart and complete vanilla restoration passed.')
}
async function verifyFirstGearInstall(before, cleanResources) {
  const sourceCopy = join(work, 'Custom name.zip')
  await copyFile(top, sourceCopy)
  await click('Import mods')
  await page.getByLabel('Keep a copy in the original location').check()
  await select('Choose archives', sourceCopy)
  assert.equal(await digest(sourceCopy), await digest(join(library, basename(sourceCopy))))
  await page.getByRole('switch', { name: 'Enable Custom name' }).click()
  await settle()
  const targets = [names[1], resourceName]
  await apply(false, targets)
  assert.equal(await digest(join(game, names[0])), before[names[0]])
  assert.deepEqual((await readdir(join(backup, 'GRB-Originals'))).sort(), [...targets].sort())
  await click('Backups')
  await click('Verify')
  await settle()
  await click('Restore')
  assert.deepEqual(await page.locator('dialog .paths div').allTextContents(), targets)
  await shot('gear-originals')
  await assertIsolated()
  await click('Restore originals')
  await settle()
  await changed(true)
  assert.equal((await receipt()).phase, 'restored')
  assert.deepEqual(await digests(game), before)
  assert.equal(await digest(join(game, resourceName)), cleanResources)
  assert.deepEqual(await calls(), [])
  assert.deepEqual(errors, [])
  console.log('Fresh gear import with a renamed ZIP, two-file backup, verification and Restore passed.')
}
async function verifyResourceMods(before, cleanResources) {
  const originalSet = join(backup, 'GRB-Originals')
  const flip = async (name) => {
    const toggle = page.getByRole('switch', { name: 'Enable ' + name, exact: true })
    assert.ok(await toggle.isEnabled(), name + ' must be supported')
    await toggle.click()
    await settle()
  }
  await assertIsolated()
  const indexPath = join(game, 'DataPC_Resources.forge')
  const indexDigest = await digest(indexPath)
  const installedHair = join(library, basename(hair))
  await copyFile(hair, installedHair)
  await click('Refresh')
  await settle()
  const next = join(work, basename(alma))
  await copyFile(alma, next)
  await page.evaluate(() => {
    window.importLabels = []
    window.stopTracking = window.grb.onProgress(({ label }) => window.importLabels.push(label))
  })
  await click('Import mods')
  await page.getByLabel('Keep a copy in the original location').check()
  await select('Choose archives', next)
  const labels = await page.evaluate(() => {
    window.stopTracking()
    return window.importLabels
  })
  assert.deepEqual(labels, ['Importing ' + basename(alma)])
  assert.equal(await digest(next), await digest(join(library, basename(alma))))
  const hairName = basename(hair, '.zip')
  const almaName = basename(alma, '.zip')
  await flip(hairName)
  await shot('hair-library')
  // Change only the isolated library copy. Even a same-size edit after import
  // must be caught before the helper builds or installs any archive.
  await assertIsolated()
  const handle = await open(installedHair, 'r+')
  try {
    const original = Buffer.alloc(1)
    const offset = (await handle.stat()).size - 1
    await handle.read(original, 0, 1, offset)
    await handle.write(Buffer.from([original[0] ^ 1]), 0, 1, offset)
    await assert.rejects(
      page.evaluate(() => window.grb.update({ kind: 'repack', launch: false })),
      /archive changed/i,
    )
    await assert.rejects(receipt(), { code: 'ENOENT' })
    await assert.rejects(lstat(originalSet), { code: 'ENOENT' })
    await handle.write(original, 0, 1, offset)
  } finally {
    await handle.close()
  }
  assert.equal(await digest(installedHair), await digest(hair))
  console.log('Incremental import progress and independent pre-repack checksum check passed.')
  await apply(false, [resourceName])
  const first = await receipt()
  assert.deepEqual(Object.keys(first.original), [resourceName])
  assert.equal(first.original[resourceName], cleanResources)
  assert.notEqual(first.modded[resourceName], cleanResources)
  assert.deepEqual(await readdir(originalSet), [resourceName])
  assert.deepEqual(await digests(game), before)
  await app.close()
  app = undefined
  await launch()
  await changed(false)
  await click('Backups')
  await click('Verify')
  await settle()
  await click('Restore')
  assert.deepEqual(await page.locator('dialog .paths div').allTextContents(), [resourceName])
  await shot('hair-restore')
  await assertIsolated()
  await click('Restore originals')
  await settle()
  assert.equal(await digest(join(game, resourceName)), cleanResources)
  assert.deepEqual(await digests(game), before)
  console.log('Hair-only repack, one-file backup, restart, verify and restore passed.')
  await click('Library')
  await flip(almaName)
  await shot('hair-alma')
  await apply(false, [names[1], resourceName])
  assert.equal((await receipt()).mods.length, 2)
  assert.deepEqual((await readdir(originalSet)).sort(), [names[1], resourceName].sort())
  assert.equal(await digest(join(game, names[0])), before[names[0]])
  await flip(almaName)
  await apply(false, [names[1], resourceName])
  assert.deepEqual(await digests(game), before)
  assert.deepEqual(Object.keys((await receipt()).modded), [resourceName])
  await changeProfile('Vanilla')
  await apply(false, [resourceName])
  assert.equal((await receipt()).phase, 'restored')
  assert.deepEqual(await digests(game), before)
  assert.equal(await digest(join(game, resourceName)), cleanResources)
  assert.equal(await digest(indexPath), indexDigest)
  assert.deepEqual(await calls(), [])
  assert.deepEqual(errors, [])
  console.log(
    'Mixed Alma and hair, remove Alma, single-file Vanilla restore and untouched base resources passed.',
  )
}
async function verifyGamerMods(before, cleanResources) {
  await assertIsolated()
  const cache = join(home, 'GameIndex')
  const metadata = join(game, 'DataPC_Resources.forge')
  const indexDigest = await digest(metadata)
  const targets = [names[1], resourceName]
  const refresh = async () => {
    await click('Refresh')
    await settle()
  }
  const toggle = (name) => page.getByRole('switch', { name: 'Enable ' + name, exact: true })
  const status = async () => (await page.evaluate(() => window.grb.update({ kind: 'state' }))).archives
  await assert.rejects(lstat(cache), { code: 'ENOENT' })
  await copyFile(face, join(library, basename(face)))
  await refresh()
  assert.deepEqual((await readdir(cache)).sort(), ['resources.idx', 'teammate.idx'])
  const stamp = async (name) => (await lstat(join(cache, name + '.idx'))).mtimeMs
  const resourceTime = await stamp('resources')
  const teamTime = await stamp('teammate')
  await toggle(basename(face, '.zip')).click()
  await settle()
  await copyFile(styles, join(library, basename(styles)))
  // Two incompatible versions of a single file, using only a temporary ZIP.
  const sourceZip = await yauzl.openPromise(face)
  const zip = new yazl.ZipFile()
  const bytes = buffer(zip.outputStream)
  for await (const entry of sourceZip.eachEntry()) {
    if (!entry.fileName.endsWith('.BuildTable')) continue
    const data = await buffer(await sourceZip.openReadStreamPromise(entry))
    const alternate = Buffer.from(data)
    alternate[alternate.length - 1] ^= 1
    zip.addBuffer(data, 'Version A/Face.BuildTable')
    zip.addBuffer(alternate, 'Version B/Face.BuildTable')
  }
  zip.end()
  await writeFile(join(library, 'Face options.zip'), await bytes)
  await refresh()
  assert.deepEqual((await readdir(cache)).sort(), ['base.idx', 'resources.idx', 'teammate.idx'])
  assert.equal(await stamp('resources'), resourceTime)
  assert.equal(await stamp('teammate'), teamTime)
  assert.equal(await toggle('Face options').isEnabled(), false)
  const note = page.locator('.variationWarning')
  await note.getByText('Show conflicting files').click()
  assert.match(await note.innerText(), /Version A.*[\s\S]*Version B/)
  const hairName = basename(styles, '.zip')
  const inspected = (await status()).find((a) => a.name === hairName)
  assert.equal(inspected.gear.tables, 19)
  assert.equal(inspected.gear.addedTables, 2)
  await toggle(hairName).click()
  await settle()
  await shot('variants')
  // A warm restart must reuse intact entries. A corrupt cache must be rebuilt.
  const baseTime = await stamp('base')
  await app.close()
  app = undefined
  await writeFile(join(cache, 'teammate.idx'), 'broken cache')
  await launch()
  await changed(true)
  assert.equal(await stamp('base'), baseTime)
  assert.equal(await stamp('resources'), resourceTime)
  assert.ok((await lstat(join(cache, 'teammate.idx'))).size > 2459 * 12)
  assert.equal((await status()).filter((a) => a.supported).length, 2)
  await utimes(metadata, new Date(), new Date(Date.now() - 300000))
  await refresh()
  assert.notEqual(await stamp('resources'), resourceTime)
  assert.equal(await stamp('base'), baseTime)
  console.log(
    'On-demand indexes, warm restart, repaired cache, source invalidation and variation warning passed.',
  )
  await apply(false, targets)
  const full = await receipt()
  assert.equal(full.mods.length, 2)
  assert.deepEqual(Object.keys(full.original).sort(), targets.slice().sort())
  assert.deepEqual((await readdir(join(backup, 'GRB-Originals'))).sort(), targets.slice().sort())
  assert.equal(await digest(join(game, names[0])), before[names[0]])
  assert.equal(await digest(join(game, resourceName)), full.modded[resourceName])
  assert.notEqual(full.modded[resourceName], cleanResources)
  await shot('gamer-installed')
  await toggle(hairName).click()
  await settle()
  await apply(false, targets)
  assert.equal((await receipt()).mods.length, 1)
  assert.notEqual((await receipt()).modded[resourceName], full.modded[resourceName])
  await changeProfile('Vanilla')
  await apply(false, targets)
  assert.equal((await receipt()).phase, 'restored')
  assert.deepEqual(await digests(game), before)
  assert.equal(await digest(join(game, resourceName)), cleanResources)
  assert.equal(await digest(metadata), indexDigest)
  assert.deepEqual(await calls(), [])
  assert.deepEqual(errors, [])
  console.log(
    'Face + Hairstyles repack, selective backups, remove Hairstyles and exact Vanilla restoration passed.',
  )
}
async function verifySling(before, cleanResources) {
  await assertIsolated()
  const originals = join(backup, 'GRB-Originals')
  const index = join(game, 'DataPC_Resources.forge')
  const indexDigest = await digest(index)
  const patch = names[1]
  const toggle = async (zip) => {
    await page.getByRole('switch', { name: 'Enable ' + basename(zip, '.zip'), exact: true }).click()
    await settle()
  }
  const restored = async () => {
    assert.deepEqual(await digests(game), before)
    assert.equal(await digest(join(game, resourceName)), cleanResources)
    assert.equal(await digest(index), indexDigest)
  }
  for (const file of [anim, sling]) await copyFile(file, join(library, basename(file)))
  await click('Refresh')
  await settle()
  for (const file of [anim, sling]) {
    await click(basename(file, '.zip'))
    const dialog = page.locator('dialog')
    assert.equal(await dialog.locator('.archivePath').textContent(), join(library, basename(file)))
    assert.match(await dialog.innerText(), /Supported for repacking/)
    assert.doesNotMatch(await dialog.innerText(), /Import mods|Get files|Nexus page/)
    assert.equal(await dialog.evaluate((el) => el.scrollWidth <= el.clientWidth), true)
    if (file === anim) await shot('animation-details')
    await click('Close')
  }
  await toggle(anim)
  await apply(false, [patch])
  assert.deepEqual(Object.keys((await receipt()).original), [patch])
  assert.deepEqual(await readdir(originals), [patch])
  assert.equal(await digest(join(game, resourceName)), cleanResources)
  assert.equal(await digest(join(game, names[0])), before[names[0]])
  assert.notEqual(await digest(join(game, patch)), before[patch])
  assert.deepEqual(await calls(), [])
  await app.close()
  app = undefined
  await launch()
  await changed(false)
  await click('Backups')
  await click('Verify')
  await settle()
  await click('Restore')
  assert.deepEqual(await page.locator('dialog .paths div').allTextContents(), [patch])
  await assertIsolated()
  await click('Restore originals')
  await settle()
  await restored()
  console.log('Animation-only backup, restart, verification and restore passed.')
  await click('Library')
  await toggle(sling)
  await shot('sling-library')
  await apply(false, [patch, resourceName])
  const both = await receipt()
  assert.equal(both.mods.length, 2)
  assert.deepEqual((await readdir(originals)).sort(), [patch, resourceName].sort())
  assert.equal(await digest(join(game, names[0])), before[names[0]])
  assert.notEqual(await digest(join(game, patch)), before[patch])
  assert.notEqual(await digest(join(game, resourceName)), cleanResources)
  await changeProfile('Vanilla')
  await apply(false, [patch, resourceName])
  assert.equal((await receipt()).phase, 'restored')
  await restored()
  assert.deepEqual(await calls(), [])
  assert.deepEqual(errors, [])
  console.log('Combined equipment and animation repack, selective backups and exact Vanilla restore passed.')
}
async function run() {
  for (const path of [game, home, backup, library]) await mkdir(path, { recursive: true })
  await mkdir(join(dirname(home), 'Updates'), { recursive: true })
  await writeFile(join(dirname(home), 'Updates', 'preferences.json'), JSON.stringify({ automatic: false }))
  await writeFile(join(game, 'GRB.exe'), 'Test marker only')
  for (const n of names) await copyFile(join(source, n), join(game, n))
  await writeFile(join(game, 'DataPC_other.forge'), 'unrelated')
  if (withGear) await copyFile(resource, join(game, resourceName))
  if (withGear) await copyResourceIndex(baseResources, game)
  const cleanResources = withGear ? await digest(join(game, resourceName)) : null
  const before = await digests(game)
  if (!freshGear && !resourceTest && !gamerTest && !slingTest) await copyFile(mod, incoming)
  await launch()
  await button('Choose toolkit ZIP').waitFor()
  assert.equal(await button('Discover').count(), 0)
  await shot('initial')
  await select('Choose game folder', game)
  await select('Choose mod library', library)
  await select('Choose backup folder', backup)
  await assertIsolated()
  const toolkitCopy = join(work, 'Tool.zip')
  await copyFile(toolkit, toolkitCopy)
  await select('Choose toolkit ZIP', toolkitCopy)
  await rm(toolkitCopy)
  await button('Replace ZIP').waitFor()
  if (process.env.GRB_NEXUS_TEST_FILE) {
    await click('Connect Nexus')
    await select('Import from .env file', resolve(process.env.GRB_NEXUS_TEST_FILE))
    await button('Discover').waitFor()
  }
  await shot('configured')
  await click('Go to Library')
  if (slingTest) return verifySling(before, cleanResources)
  if (gamerTest) return verifyGamerMods(before, cleanResources)
  if (resourceTest) return verifyResourceMods(before, cleanResources)
  if (freshGear) return verifyFirstGearInstall(before, cleanResources)
  await click('Import mods')
  await shot('import')
  assert.equal(await page.getByLabel('Keep a copy in the original location').isChecked(), false)
  await select('Choose archives', incoming)
  assert.deepEqual(await readdir(library), [basename(mod)])
  if (process.env.GRB_NEXUS_TEST_FILE) {
    await button('Unlock Everything 3.0').waitFor()
    const match = Object.values((await selection()).catalog.matches)[0]
    assert.equal(match.mod.modId, 1564)
    assert.equal(match.version, '3.0')
    assert.equal(match.updateVersion, undefined)
  }
  await assert.rejects(lstat(incoming), { code: 'ENOENT' })
  const toggle = () => page.getByRole('switch').first().click()
  await toggle()
  await changed(true)
  await shot('library')
  await toggle()
  await changed(false)
  await toggle()
  await changed(true)
  await changeProfile('Vanilla')
  await changed(false)
  assert.equal(await page.getByRole('switch').first().isDisabled(), true)
  await changeProfile('Modded')
  await changed(true)
  await playMenu('Launch Game')
  await shot('warning')
  await click('Cancel')
  assert.deepEqual(await calls(), [])
  await playMenu('Repack')
  await shot('review')
  await checkLongReview()
  assert.deepEqual(await digests(game), before)
  assert.deepEqual(await readdir(backup), [])
  console.log(
    'Independent test profile, toolkit ownership, archive move, toggle reversals and launch warning verified.',
  )
  await page.evaluate(() => {
    window.steps = []
    window.grb.onProgress((p) => window.steps.push(p.step))
  })
  await apply(true)
  assert.deepEqual(await calls(), [join(game, 'GRB.exe')])
  assert.deepEqual(await page.evaluate(() => [...new Set(window.steps)]), [1, 2, 3, 4, 5, 6, 7])
  const record = await receipt()
  assert.equal(record.phase, 'installed')
  assert.equal(record.game, game)
  assert.deepEqual(record.original, before)
  const originals = join(backup, 'GRB-Originals')
  assert.deepEqual((await readdir(originals)).sort(), [...names].sort())
  assert.deepEqual(await digests(originals), before)
  assert.deepEqual(await digests(game), record.modded)
  for (const n of names) assert.notEqual(record.modded[n], before[n])
  assert.equal(record.modded[names[0]], '7B3836685FA130F87B07C1C0CD6C1C17F89BFE8B327F0C889C932A6ACFE57BC1')
  console.log('Repack, selective backups and intercepted launch verified.')
  await app.close()
  app = undefined
  if (withGear) {
    // Simulate the version 0.1 UE-only receipt, which had no mod list.
    await assertIsolated()
    delete record.mods
    await writeFile(join(home, 'deployment.json'), JSON.stringify(record))
  }
  await launch()
  await assertIsolated()
  await changed(false)
  await page.getByText('Applied', { exact: true }).waitFor()
  if (process.env.GRB_NEXUS_TEST_FILE) {
    await click('Unlock Everything 3.0')
    const details = page.getByRole('dialog')
    await details.getByRole('button', { name: 'Nexus page' }).waitFor()
    assert.match(await details.innerText(), /Library version 3.0/)
    assert.doesNotMatch(
      await details.innerText(),
      /Import mods|Get files|Get update|Check requirements on Nexus/,
    )
    await shot('library-details')
    await click('Close')
    await settle()
  }
  await click('Backups')
  await shot('backups')
  await click('Verify')
  await settle()
  await page.getByText('Verified', { exact: true }).waitFor()
  if (withGear) await verifyGear(cleanResources, originals, before)
  else {
    await changeProfile('Vanilla')
    await changed(true)
    assert.deepEqual(await digests(game), record.modded)
    await apply(false)
  }
  assert.deepEqual(await calls(), [])
  assert.equal((await receipt()).phase, 'restored')
  await click('Library')
  await shot('restored')
  assert.deepEqual(await digests(game), before)
  assert.deepEqual(await digests(source), before)
  assert.equal(await readFile(join(game, 'DataPC_other.forge'), 'utf8'), 'unrelated')
  assert.deepEqual(
    (await readdir(game)).sort(),
    [...allNames, ...(withGear ? ['DataPC_Resources.forge'] : []), 'DataPC_other.forge', 'GRB.exe'].sort(),
  )
  assert.deepEqual(
    (await readdir(home)).sort(),
    ['AnvilToolkit-1.3.7.zip', 'deployment.json', ...(withGear ? ['GameIndex'] : [])].sort(),
  )
  assert.deepEqual(errors, [])
  console.log('Packaged restart, Vanilla repack, byte-for-byte restoration and cleanup passed.')
}
try {
  await run()
} catch (e) {
  console.error(e)
  if (page && !page.isClosed()) {
    console.log((await page.locator('body').innerText()).slice(-1200))
    await shot('error').catch(() => {})
  }
  process.exitCode = 1
} finally {
  if (app) await app.close()
  const dir = await realpath(work)
  if (dir === work && dirname(dir) === parent && /^grb-test-[a-z0-9]{6}$/i.test(basename(dir)))
    await rm(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 300 })
}
