import { cp, mkdir, readFile, writeFile, access } from 'node:fs/promises'
import { join, resolve } from 'node:path'
import { execFileSync } from 'node:child_process'
import { createRequire } from 'node:module'
import { listPackage } from '@electron/asar'
import { Resvg } from '@resvg/resvg-js'
import { Data } from 'resedit'

if (process.platform !== 'win32') throw Error('Package on Windows.')
const require = createRequire(import.meta.url)
await access('runtime/win-x64/AnvilProof.exe')
const logo = (await readFile('ui/assets/emblem.svg', 'utf8')).replace('0 0 48 54', '-3 0 54 54')
const icon = new Data.IconFile()
for (const size of [16, 24, 32, 48, 64, 128, 256]) {
  const png = new Resvg(logo, { fitTo: { mode: 'width', value: size } }).render().asPng()
  icon.icons.push({ data: Data.RawIconItem.from(png, size, size, 32) })
}
await writeFile('runtime/emblem.ico', new Uint8Array(icon.generate()))
await mkdir('runtime/licenses', { recursive: true })
for (const dep of [
  'react',
  'react-dom',
  'scheduler',
  'lucide-react',
  '@fontsource/anton',
  '@fontsource/barlow-condensed',
  '@fontsource-variable/inter',
]) {
  await cp(join('node_modules', dep, 'LICENSE'), join('runtime/licenses', dep.replace('/', '-') + '.txt'))
}
const dirOnly = process.argv.includes('--dir')
execFileSync(
  process.execPath,
  [
    require.resolve('electron-builder/cli.js'),
    '--win',
    ...(dirOnly ? ['--dir'] : ['nsis']),
    '--x64',
    '--publish',
    'never',
  ],
  { stdio: 'inherit' },
)
const output = resolve('artifacts', 'win-unpacked')
const resources = join(output, 'resources')
for (const file of ['bridge/AnvilProof.exe', 'bridge/coreclr.dll', 'update-installer.ps1', 'app.asar'])
  await access(join(resources, file))
const paths = listPackage(join(resources, 'app.asar'))
if (paths.some((name) => /(^|[\\/])(\.env.*|AnvilToolkit\.dll|manager\.json|nexus\.json)$/i.test(name)))
  throw Error('Private file in packaged app.')
console.log('Packaged', output)
