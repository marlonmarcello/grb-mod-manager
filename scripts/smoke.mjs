import { _electron } from 'playwright-core'
import { strict as assert } from 'node:assert'
import { createHash } from 'node:crypto'
import { mkdir, mkdtemp, readdir, readFile, realpath, rm, writeFile } from 'node:fs/promises'
import { basename, dirname, join, resolve } from 'node:path'
import { tmpdir } from 'node:os'
import { parseEnv } from 'node:util'

const parent = await realpath(tmpdir())
const work = await mkdtemp(join(parent, 'grb-ui-'))
const data = join(work, 'local', 'GRB Mod Manager')
const game = join(work, 'Test game')
const images = resolve('.test-data')
const cfg = async () => JSON.parse(await readFile(join(data, 'manager.json'), 'utf8'))
const keyFile = process.env.GRB_NEXUS_TEST_FILE
let app, page
const errors = []
const btn = (name) => page.getByRole('button', { name, exact: true })
const click = (name) => btn(name).click()
const screenshot = (name) => page.screenshot({ path: join(images, 'ui-' + name + '.png') })
const settle = async () => {
  await page.locator('dialog').waitFor({ state: 'detached', timeout: 45000 })
  if (await page.locator('.notice.error').count())
    throw Error(await page.locator('.notice.error').innerText())
}
async function pick(label, path) {
  await app.evaluate(({ dialog }, file) => {
    dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [file] })
  }, path)
  await click(label)
  await settle()
}
async function launch() {
  app = await _electron.launch({
    executablePath: resolve('artifacts', 'win-unpacked', 'GRB Mod Manager.exe'),
    args: ['--user-data-dir=' + join(work, 'profile')],
    env: { ...process.env, LOCALAPPDATA: join(work, 'local') },
    timeout: 30000,
  })
  page = await app.firstWindow()
  page.setDefaultTimeout(15000)
  page.on('pageerror', (e) => errors.push(e.message))
  assert.equal(
    await app.evaluate(({ BrowserWindow, shell }) => {
      const win = BrowserWindow.getAllWindows()[0]
      win.hide()
      win.setSize(1005, 674)
      win.webContents.setBackgroundThrottling(false)
      shell.openPath = async () => {
        throw Error('Launch is disabled in this test.')
      }
      return process.env.LOCALAPPDATA
    }),
    join(work, 'local'),
  )
  await btn('Switch profile').waitFor()
  await page.evaluate(() => document.fonts.ready)
}
async function assertTest() {
  const db = await cfg()
  assert.equal(db.paths.game, game)
  assert.equal(db.paths.backups, join(data, 'Backups'))
  assert.equal(await realpath(game), game)
  assert.equal(await readFile(join(game, 'GRB.exe'), 'utf8'), 'marker')
}
async function manage() {
  await click('Switch profile')
  await click('Manage profiles')
}
async function testDrops(folder) {
  // Dispatch native file paths so Electron must resolve real File objects in preload.
  const cdp = await page.context().newCDPSession(page)
  const files = [join(work, 'Drop one.zip'), join(work, 'Drop two.zip')]
  await writeFile(files[0], Buffer.from('504b0506000000000000000000000000000000000000', 'hex'))
  await writeFile(files[1], Buffer.from('504b050600000000000000000000000000000000010061', 'hex'))
  const drag = async (type, paths = files) =>
    cdp.send('Input.dispatchDragEvent', {
      type,
      x: 440,
      y: 300,
      data: { items: [], files: paths, dragOperationsMask: 1 },
    })
  const drop = async (paths, preview = false) => {
    await drag('dragEnter', paths)
    await drag('dragOver', paths)
    await page.locator('.dropPrompt').waitFor()
    if (preview) await screenshot('drop')
    await drag('drop', paths)
    await page.locator('.dropPrompt').waitFor({ state: 'detached' })
  }
  await drop([...files, join(game, 'GRB.exe')])
  await page.getByText('Drop ZIP, RAR or 7z archive files only.').waitFor()
  await click('Dismiss')
  await drop(files, true)
  const keep = page.getByLabel('Keep a copy in the original location')
  await btn('Move to library').waitFor()
  assert.equal(await keep.isChecked(), false)
  assert.deepEqual(
    await page.locator('.dropFiles li').allTextContents(),
    files.map((f) => basename(f)),
  )
  await screenshot('move')
  await click('Cancel')
  await settle()
  assert.deepEqual(await readdir(folder), [])
  await drop(files)
  await keep.check()
  await screenshot('copy')
  await click('Copy to library')
  await settle()
  assert.equal(await page.getByRole('switch').count(), 2)
  assert.ok((await cfg()).profiles.every((p) => !p.enabled.length))
  for (const file of files) {
    const target = join(folder, basename(file))
    assert.deepEqual(await readFile(target), await readFile(file))
    await rm(target)
  }
  await drop([files[0]])
  await click('Move to library')
  await settle()
  await assert.rejects(readFile(files[0]), { code: 'ENOENT' })
  await rm(join(folder, basename(files[0])))
  await click('Import mods')
  await keep.check()
  await pick('Choose archives', files[1])
  const copied = join(folder, basename(files[1]))
  assert.deepEqual(await readFile(copied), await readFile(files[1]))
  await rm(copied)
  await click('Refresh')
  await settle()
  await cdp.detach()
  console.log('Drag and drop, invalid mix, cancellation, keeping copies and default move passed.')
}
try {
  await mkdir(images, { recursive: true })
  await mkdir(join(data, 'Updates'), { recursive: true })
  await writeFile(
    join(data, 'Updates', 'preferences.json'),
    JSON.stringify({ automatic: false, previews: true }),
  )
  await mkdir(game)
  await writeFile(join(game, 'GRB.exe'), 'marker')
  for (const n of ['DataPC.forge', 'DataPC_patch_01.forge', 'DataPC_Extra.forge'])
    await writeFile(join(game, n), 'original-' + n)
  await launch()
  await screenshot('small')
  await btn('Choose toolkit ZIP').waitFor()
  await click('Library')
  assert.equal(await btn('Import mods').isDisabled(), true)
  await assert.rejects(
    page.evaluate(() => window.grb.update({ kind: 'import', keepCopy: true })),
    /Set up AnvilToolkit/,
  )
  await click('Set up AnvilToolkit')
  await app.evaluate(({ shell }) => {
    globalThis.links = []
    shell.openExternal = async (url) => globalThis.links.push(url)
    globalThis.fetch = async (url) => {
      if (!url.startsWith('https://api.github.com/repos/marlonmarcello/grb-mod-manager/releases?'))
        throw Error('Unexpected request')
      return Response.json([
        {
          tag_name: 'v99.0.0',
          prerelease: true,
          published_at: '2026-10-10T00:00:00Z',
          body: [
            '### Improvements',
            '',
            '- Support for new animation files. ([#12](https://github.com/marlonmarcello/grb-mod-manager/pull/12))',
            '  - Clearer archive diagnostics. ([`da662f9`](https://github.com/marlonmarcello/grb-mod-manager/commit/da662f9))',
            '- 1234567: Fixed [#34](https://github.com/marlonmarcello/grb-mod-manager/issues/34).',
          ].join('\n'),
          assets: [{ state: 'uploaded', name: 'GRB-Mod-Manager-v99.0.0-win-x64.zip', size: 123456789 }],
        },
      ])
    }
  })
  await click('Check for updates')
  await page.locator('.updateDot').waitFor()
  await click('Library')
  await click('Settings')
  await screenshot('update-settings')
  await click('Update')
  await page.getByText('Changelog', { exact: true }).click()
  assert.deepEqual(await page.locator('.changelog .changeLine').allTextContents(), [
    'Support for new animation files. (#12)',
    'Clearer archive diagnostics. (da662f9)',
    'Fixed #34.',
  ])
  await screenshot('update-modal')
  await click('Download ZIP')
  assert.deepEqual(await app.evaluate(() => globalThis.links), [
    'https://github.com/marlonmarcello/grb-mod-manager/releases/download/v99.0.0/GRB-Mod-Manager-v99.0.0-win-x64.zip',
  ])
  await click('Later')
  await page.getByLabel('Include preview releases').click()
  await page.locator('.updateDot').waitFor({ state: 'detached' })
  assert.equal(await page.getByLabel('Include preview releases').isChecked(), false)
  assert.equal(await btn('Update').count(), 0)
  console.log('First-run setup, import gate, update indicator, review, changelog and preview opt-out passed.')
  await pick('Choose game folder', game)
  await assertTest()
  await click('Switch profile')
  await screenshot('profile')
  await click('New profile')
  await page.getByLabel('Profile name').fill('Casual')
  await click('Create profile')
  await settle()
  await manage()
  await screenshot('profiles')
  await click('Rename Casual')
  await page.getByLabel('Profile name').fill('Realism')
  await click('Save name')
  await settle()
  await manage()
  await click('Duplicate Realism')
  await click('Create profile')
  await settle()
  await manage()
  await click('Delete Copy of Realism')
  await click('Delete profile')
  await settle()
  assert.deepEqual(
    (await cfg()).profiles.map((p) => p.name),
    ['Modded', 'Vanilla', 'Realism'],
  )
  await click('Backups')
  await click('Full backup')
  await screenshot('full-confirm')
  await assertTest()
  await click('Create full backup')
  await settle()
  const backupId = (await readdir(join(data, 'Backups'))).find((f) => f.startsWith('GRB-full-'))
  assert.ok(backupId)
  await writeFile(join(game, 'DataPC_Extra.forge'), 'different')
  await click('Restore')
  await page.getByText('DataPC_Extra.forge', { exact: true }).last().waitFor()
  await screenshot('review-full')
  await assertTest()
  await click('Restore listed files')
  await settle()
  assert.equal(await readFile(join(game, 'DataPC_Extra.forge'), 'utf8'), 'original-DataPC_Extra.forge')
  await click('Delete full backup')
  await click('Delete backup')
  await settle()
  assert.deepEqual(await readdir(join(data, 'Backups')), [])
  await click('Wiki')
  await screenshot('wiki')
  const folder = join(data, 'Mods')
  await writeFile(
    join(folder, 'Other.zip'),
    Buffer.from('504b0506000000000000000000000000000000000000', 'hex'),
  )
  await click('Library')
  await click('Refresh')
  await settle()
  await page.getByText('Unsupported').waitFor()
  assert.equal(await page.getByRole('switch').first().isDisabled(), true)
  await click('Other')
  const details = page.locator('dialog')
  const other = join(folder, 'Other.zip')
  assert.equal(await details.locator('.archivePath').textContent(), other)
  assert.match(await details.innerText(), /Unsupported for repacking/)
  assert.match(await details.innerText(), /No supported mod files/)
  assert.doesNotMatch(await details.innerText(), /Import mods|Get files|Nexus page/)
  await screenshot('local-details')
  await app.evaluate(({ shell, clipboard }) => {
    globalThis.localActions = []
    shell.openPath = async (target) => {
      globalThis.localActions.push(['open', target])
      return ''
    }
    shell.showItemInFolder = (target) => {
      globalThis.localActions.push(['show', target])
    }
    clipboard.writeText = (target) => {
      globalThis.localActions.push(['copy', target])
    }
  })
  await click('Open archive')
  await click('Show in Explorer')
  await click('Copy path')
  await page.getByText('Archive path copied').waitFor()
  assert.deepEqual(await app.evaluate(() => globalThis.localActions), [
    ['open', other],
    ['show', other],
    ['copy', other],
  ])
  await rm(other)
  await click('Open archive')
  await page.locator('dialog .notice.error').waitFor()
  assert.equal(await app.evaluate(() => globalThis.localActions.length), 3)
  await click('Close')
  await settle()
  console.log('Local details, open, reveal, copy and stale file handling passed.')
  await click('Refresh')
  await settle()
  // A previously identified file keeps its local actions and page link offline.
  await app.close()
  app = undefined
  const cached = await cfg()
  const archive = Buffer.from('504b0506000000000000000000000000000000000000', 'hex')
  const cachedId = createHash('sha256').update(archive).digest('hex').toUpperCase()
  cached.catalog.matches[cachedId] = {
    mod: { modId: 1564, name: 'Cached library mod', author: 'Example' },
    version: '3.0',
  }
  await writeFile(join(data, 'manager.json'), JSON.stringify(cached))
  await writeFile(other, archive)
  await launch()
  await btn('Choose toolkit ZIP').waitFor()
  await click('Library')
  await click('Cached library mod')
  await btn('Nexus page').waitFor()
  await btn('Open archive').waitFor()
  assert.equal(await page.locator('.archivePath').textContent(), other)
  assert.match(await page.locator('dialog').innerText(), /v3\.0/)
  assert.doesNotMatch(await page.locator('dialog').innerText(), /Import mods|Get files/)
  await click('Close')
  await rm(other)
  await click('Refresh')
  await settle()
  console.log('Cached Nexus match keeps its archive and page link offline.')
  if (process.env.GRB_TOOLKIT_ZIP) {
    await click('Settings')
    await pick('Choose toolkit ZIP', resolve(process.env.GRB_TOOLKIT_ZIP))
    await click('Go to Library')
    await testDrops(folder)
  }
  if (keyFile) {
    await click('Settings')
    await click('Connect Nexus')
    await pick('Import from .env file', resolve(keyFile))
    await btn('Discover').waitFor()
    await btn('Test connection').click()
    await settle()
    const key = parseEnv(await readFile(keyFile, 'utf8')).NEXUS_API_KEY
    assert.ok(key)
    for (const file of ['manager.json', 'nexus.json'])
      assert.ok(!(await readFile(join(data, file), 'utf8')).includes(key))
    await click('Discover')
    await page.locator('.card').first().waitFor()
    await page.getByLabel('Search mods').fill('#1564')
    await page
      .getByRole('button', { name: /Unlock Everything 3.0/ })
      .first()
      .waitFor()
    await page.locator('.card h3 button').first().click()
    await btn('Get files').waitFor()
    await btn('Import mods').waitFor()
    assert.match(await page.locator('dialog').innerText(), /Check requirements on Nexus/)
    await click('Close')
    await settle()
    await page.locator('.card .save').first().click()
    await settle()
    await screenshot('discover')
    await app.close()
    app = undefined
    // Simulate a cached older archive without downloading a second mod.
    const db = await cfg()
    const older = await readFile(join(work, 'Drop two.zip'))
    const id = createHash('sha256').update(older).digest('hex').toUpperCase()
    await writeFile(join(folder, 'Older.zip'), older)
    db.catalog.matches[id] = { mod: db.saved[0], version: '2.0', updateVersion: '3.0' }
    await writeFile(join(data, 'manager.json'), JSON.stringify(db))
    await launch()
    await page.locator('.modRecord h3 button').click()
    await btn('Get update 3.0').waitFor()
    await btn('Open archive').waitFor()
    assert.equal(await page.locator('.archivePath').textContent(), join(folder, 'Older.zip'))
    assert.match(await page.locator('dialog').innerText(), /Library version 2.0/)
    assert.doesNotMatch(await page.locator('dialog').innerText(), /Import mods|Get files/)
    await click('Close')
    await settle()
    await page.getByRole('button', { name: /Saved/ }).first().click()
    await page.locator('.card h3 button').first().click()
    await btn('Get files').waitFor()
    await btn('Import mods').waitFor()
    await click('Close')
    await settle()
    await click('Settings')
    await click('Test connection')
    await settle()
    await click('Remove key')
    await page.getByRole('dialog').getByRole('button', { name: 'Remove key' }).click()
    await settle()
    assert.equal(await btn('Discover').count(), 0)
    assert.ok(!(await readdir(data)).includes('nexus.json'))
    console.log('Encrypted Nexus storage, live metadata, search, bookmarks, restart and disconnect passed.')
  }
  assert.deepEqual(errors, [])
  console.log(
    'Profile management, optional full backup and restore, safe deletion, Wiki and drop-in Refresh passed.',
  )
} catch (e) {
  console.error(e)
  if (page && !page.isClosed()) {
    console.log((await page.locator('body').innerText()).slice(-900))
    await screenshot('error').catch(() => {})
  }
  process.exitCode = 1
} finally {
  if (app) await app.close()
  const dir = await realpath(work)
  if (dir === work && dirname(dir) === parent && /^grb-ui-[a-z0-9]{6}$/i.test(basename(dir)))
    await rm(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 300 })
}
