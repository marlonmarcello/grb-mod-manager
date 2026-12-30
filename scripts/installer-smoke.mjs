// Invoked only on GitHub's disposable Windows runner after the NSIS install.
import { _electron } from 'playwright-core'
import { strict as assert } from 'node:assert'
import { mkdir, writeFile, mkdtemp, realpath } from 'node:fs/promises'
import { join } from 'node:path'
import { tmpdir } from 'node:os'

assert.equal(process.env.RUNNER_ENVIRONMENT, 'github-hosted')
// The Windows runner exposes TEMP via an 8.3 alias. The manager checks that
// its storage folders match their canonical paths before opening the window.
const root = await mkdtemp(join(await realpath(tmpdir()), 'grb-installed-'))
const profile = join(root, 'profile')
const prefs = join(root, 'GRB Mod Manager', 'Updates')
await mkdir(prefs, { recursive: true })
await writeFile(join(prefs, 'preferences.json'), JSON.stringify({ automatic: false, previews: true }))
const app = await _electron.launch({
  executablePath: process.argv[2],
  args: ['--user-data-dir=' + profile],
  env: { ...process.env, LOCALAPPDATA: root },
  timeout: 30000,
})
try {
  const page = await app.firstWindow()
  page.setDefaultTimeout(20000)
  await page.getByRole('button', { name: 'Choose toolkit ZIP' }).waitFor()
  const state = await page.evaluate(() => window.grb.updates('state'))
  assert.ok(state.installed && !state.automatic)
  await app.evaluate(() => {
    globalThis.fetch = async (url) => {
      if (!url.startsWith('https://api.github.com/repos/marlonmarcello/grb-mod-manager/releases?'))
        throw Error('Unexpected request')
      return Response.json([
        {
          tag_name: 'v99.0.0',
          prerelease: true,
          body: 'Installer test',
          assets: [
            { name: 'GRB-Mod-Manager-v99.0.0-setup.exe', state: 'uploaded', size: 123 },
            { name: 'windows-update.sigstore.json', state: 'uploaded', size: 123 },
          ],
        },
      ])
    }
  })
  const button = (name) => page.getByRole('button', { name, exact: true })
  await button('Check for updates').click()
  await button('Update').click()
  await button('Download update').click()
  await page
    .locator('dialog')
    .getByText(/Download or verification failed/)
    .waitFor()
  assert.equal(await button('Restart and install').count(), 0)
  console.log('Installed copy recognized. Unverified update blocked.')
} finally {
  await app.close()
}
