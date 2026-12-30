import { execFile, spawn } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import { rename, writeFile } from 'node:fs/promises'
import { promisify } from 'node:util'
import { mkdir, mkdtemp, readFile, realpath, rm, statfs } from 'node:fs/promises'
import { join, basename, dirname } from 'node:path'
import { ueDigest, type RepackPlan } from './plan'
import type { InstallProgress, Inspection } from './api'
import { stat, safeSegment } from './paths'
import { archives, resources, subset, Deployment, hash, cloneChecked, type Digests } from './deployment'

const run = promisify(execFile)
const system = join(process.env.SystemRoot || 'C:\\Windows', 'System32')
export const zipHash = {
  toolkit: '2D6D02E8086791666E60B3BE8B927BDF239C0557CE8103B52439B20BEC09E219',
  mod: ueDigest,
}
// Known clean game files, checked only when affected by a selection.
// Never apply a whole-base replacement over an unknown game update or other mods.
export const baseline: Digests = {
  [resources]: '8C295AFD5DB73D11902050362F9C49CD12DC2060604D1EC3BF3A418C224813BF',
  'DataPC.forge': 'C62CDEB106CF361FEA1329D7D6FB223CBBA0C6C3FDC172B4C8E5DBF9BF3D8D39',
  'DataPC_patch_01.forge': '754F960E5E7F89E136A7400AE494CBFC596F06162BA1EFC1F3B029F9ECC98D75',
}

export async function idle() {
  const { stdout } = await run(join(system, 'tasklist.exe'), ['/FO', 'CSV', '/NH'], {
    windowsHide: true,
    timeout: 15000,
    maxBuffer: 8 * 1024 * 1024,
  })
  if (!/\.exe",/i.test(stdout)) throw Error('Unable to verify that Breakpoint is closed.')
  if (/^"(GRB(?:_UPP)?(?:_vulkan)?|AnvilToolkit|S0A_Mod_Manager)\.exe",/im.test(stdout))
    throw Error('Close Breakpoint, AnvilToolkit and other mod managers before continuing.')
}

export async function gamePath(input: string) {
  if (!(await stat(input))?.isDirectory())
    throw Error('Select your Ghost Recon Breakpoint installation folder.')
  const path = await realpath(input)
  for (const name of ['GRB.exe', ...archives]) {
    const file = await stat(join(path, name))
    if (!file?.isFile() || file.nlink !== 1)
      throw Error('Missing or linked ' + name + '. Choose the folder containing GRB.exe.')
  }
  return path
}

export async function detect() {
  try {
    const { stdout } = await run(
      join(system, 'reg.exe'),
      ['query', 'HKLM\\SOFTWARE\\WOW6432Node\\Ubisoft\\Launcher\\Installs\\11903', '/v', 'InstallDir'],
      { windowsHide: true },
    )
    const game = stdout.match(/InstallDir\s+REG_SZ\s+(.+)/i)?.[1].trim()
    if (game) return await gamePath(game)
  } catch {
    /* Manual folder selection remains available. */
  }
  return ''
}

async function space(path: string, gib: number) {
  const disk = await statfs(path)
  if (disk.bavail * disk.bsize < gib * 1024 ** 3)
    throw Error('Free at least ' + gib + ' GB on ' + path.slice(0, 2) + ' before continuing.')
}

type Inputs = { originals: string; mods: { path: string; id: string }[]; toolkit: string }
type Report = {
  status: string
  mods: string[]
  gameArchivesUnchanged: boolean
  originals: Digests
  candidates: Digests
  result: {
    teammateRecords: number
    buildTables: number
    addedTables: number
    assets: number
    mainAssets: number
    animationRecords: number
    animationContainerRecords: number
    resourceEntries: number
    baseComparison: { installed: number; supplied: number; missing: number; added: number }
    patchEntries: number
    otherPatchPayloadsByteIdentical: number
    equivalentPrefetchObjects: number
    suppliedRecords: number
    differentRecords: number
    alreadyMatched: number
    cleanRoundTripVerified: boolean
    recordsVerifiedAfterReopening: number
  }
}

export class Automatic {
  readonly deployment: Deployment
  readonly toolkit: string
  constructor(
    readonly home: string,
    private bridge: string,
    private progress: (p: InstallProgress) => void,
    readonly game: string,
    originals: string,
  ) {
    this.deployment = new Deployment(home, idle, undefined, originals)
    this.toolkit = join(home, 'AnvilToolkit-1.3.7.zip')
  }
  private inspections = new Map<string, Inspection>()
  private inspectionStamp = ''
  async checkSources() {
    // Never serve an in-memory ZIP result after the underlying game, originals
    // or toolkit changed. The bridge validates its on-disk indexes independently.
    const sources = [
      this.toolkit,
      ...this.resourceIndex,
      ...archives.flatMap((file) => [join(this.game, file), join(this.deployment.backup, file)]),
    ]
    const stamp = (
      await Promise.all(
        sources.map(async (path) => {
          const info = await stat(path)
          return info ? [info.size, info.mtimeMs, info.ctimeMs].join('/') : '-'
        }),
      )
    ).join('|')
    if (stamp !== this.inspectionStamp) this.inspections.clear()
    this.inspectionStamp = stamp
  }
  private get resourceIndex() {
    return this.game ? [join(this.game, 'DataPC_Resources.forge')] : []
  }
  async inspect(path: string, id: string): Promise<Inspection | undefined> {
    if (!this.game) return { problem: 'Set the game folder in Settings to check this ZIP.' }
    if (this.inspections.has(id)) return this.inspections.get(id)
    try {
      const info = await this.scratch(async (work) => {
        const { stdout } = await run(
          join(this.bridge, 'AnvilProof.exe'),
          [
            '--inspect',
            path,
            ...this.resourceIndex,
            this.deployment.backup,
            join(this.home, 'GameIndex'),
            this.toolkit,
            work,
          ],
          { windowsHide: true, timeout: 60000, maxBuffer: 4 * 1024 * 1024 },
        )
        return JSON.parse(stdout) as Inspection
      })
      this.inspections.set(id, info)
      return info
    } catch (error) {
      // Expose the bridge's diagnostic only, never a .NET stack trace or command line.
      const output = (error as { stdout?: string }).stdout
      if (output) {
        try {
          const { problem } = JSON.parse(output)
          if (typeof problem === 'string' && problem) return { problem }
        } catch {
          /* Unexpected output, fall back to the setup check. */
        }
      }
      return {
        problem: (await this.configured())
          ? 'Inspection failed. Check that the ZIP opens and the original game files are available, then refresh.'
          : 'Set up AnvilToolkit in Settings, then refresh the library.',
      }
    }
  }
  private step(step: number, label: string) {
    this.progress({ step, label })
  }
  async setup(path: string) {
    this.step(0, 'Verifying AnvilToolkit')
    if ((await hash(path)) !== zipHash.toolkit)
      throw Error('Choose the original AnvilToolkit 1.3.7 ZIP from Nexus Mods.')
    const temp = join(this.home, 'toolkit-' + randomUUID() + '.tmp')
    try {
      await cloneChecked(path, temp, zipHash.toolkit)
      await rename(temp, this.toolkit)
    } finally {
      await rm(temp, { force: true })
    }
  }
  async configured() {
    return (await hash(this.toolkit).catch(() => '')) === zipHash.toolkit
  }
  async restore() {
    this.step(1, 'Checking original files and applied archives')
    const record = await this.deployment.read()
    if (
      !record ||
      record.game !== this.game ||
      Object.keys(record.original).some((n) => record.original[n] !== baseline[n])
    )
      throw Error('The backup record does not match this installation. Restore stopped.')
    await this.deployment.restore()
    this.step(7, 'Original game archives verified')
  }

  async install(plan: RepackPlan, library: string) {
    const { game, toolkit, deployment } = this
    if (plan.problem || !plan.selected.length) throw Error(plan.problem || 'Empty mod selection.')
    if (!(await this.configured())) throw Error('Set up AnvilToolkit in Settings first.')
    this.step(1, 'Checking Breakpoint, archives and available space')
    await idle()
    if ((await gamePath(game)) !== game) throw Error('The game path changed. Choose it again.')
    await mkdir(this.home, { recursive: true })
    await space(this.home, plan.space.work)
    await space(game, plan.space.game)
    const mods = plan.selected.map((m) => ({ id: m.id, path: join(library, safeSegment(m.filename)) }))
    for (const item of mods)
      if ((await hash(item.path)) !== item.id) throw Error('The archive changed. Refresh your library.')
    const last = await deployment.read()
    const active = last && last.phase !== 'restored' ? last : undefined
    if (active) {
      if (
        active.game !== game ||
        active.phase !== 'installed' ||
        Object.keys(active.original).some(
          (n) => baseline[n] !== active.original[n] || !plan.affected.some((f) => f === n),
        )
      )
        throw Error('Check the last repack in Backups before continuing.')
      await deployment.verify(deployment.backup, active.original)
    }
    const original = subset(baseline, plan.next)
    await deployment.verify(game, { ...original, ...active?.modded })
    this.step(2, 'Backing up and verifying original game files')
    await mkdir(deployment.backup, { recursive: true })
    await space(deployment.backup, plan.space.backup)
    await deployment.backupOriginals(game, original)
    await this.scratch(
      async (work) => {
        // Every build starts from verified originals, including profile-to-profile switches.
        const proof = await this.build(work, { originals: deployment.backup, toolkit, mods })
        const r = proof.result
        const ueOK =
          !plan.ue ||
          (r.suppliedRecords === 235 &&
            r.differentRecords === 176 &&
            r.alreadyMatched === 59 &&
            r.recordsVerifiedAfterReopening === 61462 &&
            r.baseComparison?.installed === 48707 &&
            r.baseComparison.supplied === 48707 &&
            r.baseComparison.missing === 0 &&
            r.baseComparison.added === 0 &&
            proof.candidates['DataPC.forge'] ===
              '7B3836685FA130F87B07C1C0CD6C1C17F89BFE8B327F0C889C932A6ACFE57BC1')
        if (
          proof.status !== 'passed' ||
          !proof.gameArchivesUnchanged ||
          !r.cleanRoundTripVerified ||
          proof.mods.length !== mods.length ||
          mods.some((m, i) => proof.mods[i] !== m.id) ||
          !ueOK ||
          r.patchEntries !== (plan.patch ? 2409 : 0) ||
          r.equivalentPrefetchObjects !== (plan.patch ? 2407 : 0) ||
          r.otherPatchPayloadsByteIdentical !==
            (plan.patch
              ? 2408 -
                Number(plan.ue) -
                Number(plan.tables > 0) -
                plan.mainAssets -
                Number(plan.animationRecords > 0)
              : 0) ||
          r.buildTables !== plan.tables ||
          r.assets !== plan.assets ||
          r.mainAssets !== plan.mainAssets ||
          r.animationRecords !== plan.animationRecords ||
          r.animationContainerRecords !== (plan.animationRecords ? 10588 : 0) ||
          r.addedTables !== plan.addedTables ||
          r.teammateRecords !== (plan.tables ? 2459 + plan.addedTables : 0) ||
          r.resourceEntries !== (plan.assets ? 1437 + plan.assets : 0) ||
          Object.keys(proof.candidates).length !== plan.next.length ||
          plan.next.some(
            (n) => proof.originals[n] !== original[n] || !/^[A-F0-9]{64}$/.test(proof.candidates[n]),
          )
        )
          throw Error('Archive verification failed. The installation was cancelled.')
        this.step(6, 'Installing and verifying the selected configuration')
        await deployment.install(
          game,
          join(work, 'candidate'),
          original,
          proof.candidates,
          mods.map((m) => m.id),
        )
      },
      () => this.step(7, 'Cleaning up temporary files'),
    )
  }

  private async scratch<T>(fn: (work: string) => Promise<T>, cleaning?: () => void) {
    await mkdir(this.home, { recursive: true })
    const root = await realpath(this.home)
    const work = await mkdtemp(join(root, 'grb-proof-'))
    try {
      return await fn(work)
    } finally {
      cleaning?.()
      const resolved = await realpath(work)
      if (
        resolved !== work ||
        dirname(resolved) !== root ||
        !/^grb-proof-[a-z0-9]{6}$/i.test(basename(resolved))
      )
        throw Error('The temporary folder changed. Cleanup stopped.')
      await rm(resolved, { recursive: true, force: true, maxRetries: 3, retryDelay: 300 })
    }
  }

  private async build(work: string, input: Inputs): Promise<Report> {
    this.step(3, 'Verifying ZIPs and preparing AnvilToolkit')
    await writeFile(join(work, 'mods.json'), JSON.stringify(input.mods), { flag: 'wx' })
    const executable = join(this.bridge, 'AnvilProof.exe')
    if (!(await stat(executable))?.isFile())
      throw Error('The repack helper is missing. Reinstall GRB Mod Manager.')
    const env = { ...process.env }
    delete env.NEXUS_API_KEY
    await new Promise<void>((ok, fail) => {
      const proc = spawn(executable, [input.originals, '--plan', input.toolkit, ...this.resourceIndex], {
        cwd: work,
        windowsHide: true,
        env,
      })
      let errors = ''
      proc.stdout.on('data', (data) => {
        const line = String(data)
        if (line.includes('Unpacking the nested'))
          this.step(4, 'Applying mods and verifying individual records')
        if (line.includes('Repacking the patch')) this.step(5, 'Repacking and verifying the patch archive')
        if (line.includes('resources patch')) this.step(5, 'Building and verifying the resources patch')
      })
      proc.stderr.on('data', (data) => {
        errors = (errors + String(data)).slice(-4000)
      })
      proc.on('error', fail)
      proc.on('close', (code) => {
        if (code === 0) ok()
        else
          fail(
            Error(
              'AnvilToolkit could not build the mod. ' +
                (errors.trim().split(/\r?\n/)[0] || 'Check the toolkit ZIP and the original game files.'),
            ),
          )
      })
    })
    return JSON.parse(await readFile(join(work, 'verified.json'), 'utf8'))
  }
}
