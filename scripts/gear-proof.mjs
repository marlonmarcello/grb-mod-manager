// Copy-only validation of the compiled bridge. Never use the game as an output.
import { copyResourceIndex } from './resource-fixture.mjs'
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { createReadStream } from 'node:fs'
import { copyFile, mkdir, mkdtemp, readFile, realpath, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join, basename, dirname } from 'node:path'
import { execFileSync, spawnSync } from 'node:child_process'
import { buffer } from 'node:stream/consumers'
import yauzl from 'yauzl'
import yazl from 'yazl'

const {
  GRB_RESOURCE_ORIGINAL: resource,
  GRB_FIXTURE: source,
  GRB_VEST_ZIP: vest,
  GRB_TOP_ZIP: top,
  GRB_MOD_ZIP: ue,
  GRB_TOOLKIT_ZIP: kit,
  GRB_HAIR_ZIP: hair,
  GRB_ALMA_ZIP: alma,
  GRB_BASE_RESOURCES: baseResources,
  GRB_STYLES_ZIP: styles,
  GRB_FACE_ZIP: face,
  GRB_SLING_ZIP: sling,
  GRB_ANIM_ZIP: anim,
  GRB_TURTLE_ZIP: turtle,
} = process.env
assert.ok(
  resource && source && baseResources && kit,
  'Set GRB_RESOURCE_ORIGINAL, GRB_FIXTURE, GRB_BASE_RESOURCES and GRB_TOOLKIT_ZIP',
)
const parent = await realpath(tmpdir())
const root = await mkdtemp(join(parent, 'grb-gear-'))
const digest = async (file) => {
  const hash = createHash('sha256')
  for await (const bytes of createReadStream(file)) hash.update(bytes)
  return hash.digest('hex').toUpperCase()
}
const bridge = await realpath(join('runtime', 'win-x64', 'AnvilProof.exe'))
const names = ['DataPC.forge', 'DataPC_patch_01.forge', 'DataPC_Resources_patch_01.forge']
const game = join(root, 'clean')
const inputs = { vest, top, ue, hair, alma, styles, face, sling, anim, turtle }
const cases =
  process.argv.length > 2
    ? process.argv.slice(2)
    : [
        ...(sling && anim ? ['sling', 'anim', 'sling,anim'] : []),
        'vest',
        'top',
        'vest,top',
        'ue,top,vest',
        'ue,top',
        'ue,vest',
        ...(hair && alma ? ['hair', 'alma', 'hair,alma', 'ue,top,vest,hair,alma'] : []),
        ...(styles && face ? ['face', 'styles', 'styles,face'] : []),
        ...(styles && face && hair && alma ? ['ue,top,vest,hair,alma,styles,face'] : []),
      ]
const selected = new Set(cases.flatMap((flags) => flags.split(',')))
for (const key of selected) assert.ok(inputs[key], 'Missing fixture: ' + key)
async function checkLayouts(index) {
  const read = async (path, pattern) => {
    const zip = await yauzl.openPromise(path)
    for await (const entry of zip.eachEntry()) {
      if (pattern.test(entry.fileName)) {
        const bytes = await buffer(await zip.openReadStreamPromise(entry))
        return [basename(entry.fileName), bytes]
      }
    }
    assert.fail('Missing test asset')
  }
  const cache = join(root, 'GameIndex')
  const inspect = async (entries, expected) => {
    const zip = new yazl.ZipFile()
    const output = buffer(zip.outputStream)
    for (const [name, contents] of entries) zip.addBuffer(contents, name, { compress: false })
    zip.end()
    const path = join(root, 'layout.zip')
    await writeFile(path, await output)
    const result = spawnSync(
      bridge,
      ['--inspect', path, index, game, cache, kit, await mkdtemp(join(root, 'grb-proof-'))],
      { windowsHide: true, encoding: 'utf8' },
    )
    if (expected) {
      assert.equal(result.status, 1)
      assert.match(result.stderr, expected)
      assert.match(JSON.parse(result.stdout).problem, expected)
    } else {
      assert.equal(result.status, 0, result.stderr)
      return JSON.parse(result.stdout)
    }
  }
  if (selected.has('anim')) {
    const [clipName, clip] = await read(anim, /\.Animation$/i)
    const [fxName, fx] = await read(anim, /\.SplashFX$/i)
    const flat = await inspect([
      ['Anything/' + clipName, clip],
      [fxName, fx],
    ])
    assert.equal(flat.animationRecords, 2)
    assert.equal(flat.assets, 0)
    const changedId = Buffer.from(fx)
    changedId[1] ^= 1
    await inspect([[fxName, changedId]], /SplashFX ID does not match/)
    await inspect([['Wrong.Animation', clip]], /No unique animation target/)
    await inspect([[clipName, clip.subarray(0, 45)]], /Animation layout differs/)
    await inspect([[clipName, clip.subarray(0, 512)]], /Truncated animation/)
    await inspect([[clipName, Buffer.alloc(256)]], /Unsupported file format/)
    const alternate = Buffer.from(clip)
    alternate[alternate.length - 1] ^= 1
    const conflict = await inspect([
      ['A/' + clipName, clip],
      ['B/' + clipName, alternate],
    ])
    assert.deepEqual(conflict.variations, ['A/' + clipName, 'B/' + clipName])
    console.log('Animation destination, ID, format, truncation and variation checks passed.')
  }
  if (selected.has('sling')) {
    const [name, data] = await read(sling, /Female_BP_AVS_CASPER_ADDON_MEDIUMVEST\.data$/i)
    const flat = await inspect([['Resources/' + name, data]])
    assert.equal(flat.mainAssets, 1)
    assert.equal(flat.assets, 0)
    await inspect([['Main/Renamed.data', data]], /No matching base resource/)
    const corrupt = Buffer.from(data)
    corrupt.writeUInt32LE(0x7fffffff, 62)
    await inspect([[name, corrupt]], /Invalid equipment data/)
    console.log('Equipment routing, misleading folder, filename mismatch and block size checks passed.')
  }
  if (!selected.has('hair')) return
  const [name, data] = await read(hair, /\.data$/i)
  const single = await inspect([['Custom/' + name, data]])
  assert.equal(single.assets, 1)
  assert.equal(single.tables, 0)
  assert.equal(single.nested.length, 4)
  assert.equal((await inspect([['Renamed.data', data]])).assets, 1)
  assert.equal((await inspect([['DataPC_patch_01.forge/custom/' + name, data]])).assets, 1)
  assert.equal(
    (
      await inspect([
        [name, data],
        ['Duplicate.data', data],
      ])
    ).assets,
    1,
  )
  const changed = Buffer.from(data)
  changed[changed.length - 1] ^= 1
  const variants = await inspect([
    ['Blonde/' + name, data],
    ['Brunette/' + name, changed],
  ])
  assert.deepEqual(variants.variations, ['Blonde/' + name, 'Brunette/' + name])
  const unknown = Buffer.from(data)
  unknown.writeBigUInt64LE(0x123456789n, 33)
  await inspect([['Resources_patch_01/' + name, unknown]], /No matching base resource/)
  if (selected.has('alma')) {
    const table = await read(alma, /\.BuildTable$/i)
    const asset = await read(alma, /\.data$/i)
    await inspect([table, [name, data]], /Cannot associate BuildTable/)
    await inspect([asset], /No matching base resource/)
    await inspect(
      [
        ['Teammate/' + table[0], table[1]],
        ['Resources_patch_01/' + name, data],
      ],
      /Cannot associate/,
    )
    const flat = await inspect([table, asset])
    assert.equal(flat.assets, 1)
    assert.equal(flat.tables, 1)
    const renamed = await inspect([
      ['arbitrary/content.bin', table[1]],
      ['other/mesh.blob', asset[1]],
    ])
    assert.equal(renamed.tables, 1)
    assert.equal(renamed.assets, 1)
    const forged = Buffer.from(table[1])
    forged.writeBigUInt64LE(0xabcdef9876n, 1)
    await inspect([['Teammate/table.BuildTable', forged], asset], /No verified game BuildTable/)
  }
  console.log('ZIP routing, unsupported layouts and duplicate target checks passed.')
}
try {
  await mkdir(game)
  for (const name of names)
    await copyFile(name === names[2] ? resource : join(source, name), join(game, name))
  const hashes = await Promise.all(names.map((n) => digest(join(game, n))))
  assert.deepEqual(hashes, [
    'C62CDEB106CF361FEA1329D7D6FB223CBBA0C6C3FDC172B4C8E5DBF9BF3D8D39',
    '754F960E5E7F89E136A7400AE494CBFC596F06162BA1EFC1F3B029F9ECC98D75',
    '8C295AFD5DB73D11902050362F9C49CD12DC2060604D1EC3BF3A418C224813BF',
  ])
  const index = await copyResourceIndex(baseResources, game)
  if (selected.has('hair') || selected.has('anim') || selected.has('sling')) await checkLayouts(index)
  const packages = {}
  for (const [name, input] of Object.entries(inputs)) {
    if (!selected.has(name)) continue
    const path = join(root, name + '.zip')
    await copyFile(input, path)
    packages[name] = { path, id: await digest(path) }
  }
  for (const flags of cases) {
    const mods = flags.split(',')
    const dir = await mkdtemp(join(root, 'grb-proof-'))
    await writeFile(join(dir, 'mods.json'), JSON.stringify(mods.map((m) => packages[m])))
    console.log('Verifying ' + flags)
    execFileSync(bridge, [game, '--plan', kit, index], {
      cwd: dir,
      windowsHide: true,
      stdio: ['ignore', 'ignore', 'inherit'],
    })
    const report = JSON.parse(await readFile(join(dir, 'verified.json'), 'utf8'))
    const hasUE = mods.includes('ue')
    const tables =
      mods.filter((m) => ['top', 'vest', 'alma', 'face', 'turtle'].includes(m)).length +
      (mods.includes('styles') ? 19 : 0)
    const assets = mods.reduce(
      (n, m) =>
        n +
        { top: 2, vest: 2, alma: 1, hair: 16, ue: 0, face: 2, styles: 9, sling: 123, anim: 0, turtle: 2 }[m],
      0,
    )
    const hasMain = mods.includes('sling')
    const hasAnim = mods.includes('anim')
    const hasPatch = hasUE || tables > 0 || hasMain || hasAnim
    assert.equal(report.result.mainAssets, Number(hasMain))
    assert.equal(report.result.animationRecords, hasAnim ? 7 : 0)
    assert.equal(report.result.animationContainerRecords, hasAnim ? 10588 : 0)
    const want = names.filter((_, i) => [hasUE, hasPatch, assets > 0][i]).sort()
    assert.equal(report.status, 'passed')
    assert.deepEqual(Object.keys(report.originals).sort(), want)
    assert.deepEqual(Object.keys(report.candidates).sort(), want)
    assert.equal(report.result.buildTables, tables)
    assert.equal(report.result.addedTables, mods.includes('styles') ? 2 : 0)
    assert.equal(report.result.assets, assets)
    assert.equal(report.result.resourceEntries, assets ? 1437 + assets : 0)
    assert.equal(report.result.teammateRecords, tables ? (mods.includes('styles') ? 2461 : 2459) : 0)
    assert.equal(report.result.recordsVerifiedAfterReopening, hasUE ? 61462 : 0)
    assert.equal(
      report.result.otherPatchPayloadsByteIdentical,
      hasPatch ? 2408 - Number(hasUE) - Number(tables > 0) - Number(hasMain) - Number(hasAnim) : 0,
    )
    console.log(flags + ' passed in ' + report.elapsedSeconds + 's', report.result)
    assert.equal(await realpath(dir), dir)
    assert.equal(dirname(dir), root)
    assert.match(basename(dir), /^grb-proof-[a-z0-9]{6}$/i)
    await rm(dir, { recursive: true, force: true, maxRetries: 4 })
  }
  assert.deepEqual(await Promise.all(names.map((n) => digest(join(game, n)))), hashes)
} finally {
  assert.equal(await realpath(root), root)
  assert.equal(dirname(root), parent)
  assert.match(basename(root), /^grb-gear-[a-z0-9]{6}$/i)
  await rm(root, { recursive: true, force: true, maxRetries: 4 })
}
