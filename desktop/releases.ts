import { createHash } from 'node:crypto'
import { createWriteStream } from 'node:fs'
import { pipeline } from 'node:stream/promises'
import { gt, valid, prerelease } from 'semver'
import type { ReleaseInfo } from './api'

export const repository = 'marlonmarcello/grb-mod-manager'
export const releaseRoot = 'https://github.com/' + repository + '/releases'
const workflow = '.github/workflows/windows.yml'
const bundleName = 'windows-update.sigstore.json'
const maxBytes = 1024 ** 3

export function assetName(version: string, installed: boolean) {
  return 'GRB-Mod-Manager-v' + version + (installed ? '-setup.exe' : '-win-x64.zip')
}

interface Asset {
  name: string
  size: number
  state: string
}
interface Release {
  tag_name: string
  draft: boolean
  prerelease: boolean
  body: string
  published_at: string
  assets: Asset[]
}

export function selectRelease(
  rows: Release[],
  current: string,
  previews: boolean,
  installed: boolean,
): ReleaseInfo | undefined {
  let best: ReleaseInfo | undefined
  for (const row of rows) {
    const tag = row?.tag_name
    if (row.draft || typeof tag !== 'string' || !/^v\d+\.\d+\.\d+(?:-[\w.-]+)?$/.test(tag)) continue
    const version = valid(tag)
    if (!version || 'v' + version !== tag || !gt(version, best?.version ?? current)) continue
    const preview = !!(row.prerelease || prerelease(version))
    if ((preview && !previews) || !Array.isArray(row.assets)) continue
    const asset = row.assets.find((a) => a.state === 'uploaded' && a.name === assetName(version, installed))
    if (!asset || !Number.isSafeInteger(asset.size) || asset.size < 1 || asset.size > maxBytes) continue
    best = {
      version,
      preview,
      notes: typeof row.body === 'string' ? row.body.slice(0, 40000).trim() : '',
      date: row.published_at,
      bytes: asset.size,
      attested: row.assets.some((a) => a.name === bundleName && a.state === 'uploaded'),
    }
  }
  return best
}

async function readJson(response: Response, limit: number) {
  if (!response.ok || !response.body) throw Error('GitHub returned HTTP ' + response.status)
  const chunks: Uint8Array[] = []
  let size = 0
  for await (const chunk of response.body) {
    size += chunk.length
    if (size > limit) throw Error('Oversized response')
    chunks.push(chunk)
  }
  return JSON.parse(Buffer.concat(chunks).toString('utf8'))
}

export async function checkReleases(version: string, previews: boolean, installed: boolean) {
  const res = await fetch('https://api.github.com/repos/' + repository + '/releases?per_page=100', {
    headers: { Accept: 'application/vnd.github+json', 'User-Agent': 'GRB-Mod-Manager/' + version },
    redirect: 'error',
    signal: AbortSignal.timeout(15000),
  })
  const rows = await readJson(res, 8 * 1024 * 1024)
  if (!Array.isArray(rows)) throw Error('Invalid release list')
  return selectRelease(rows, version, previews, installed)
}

async function asset(version: string, name: string, signal: AbortSignal) {
  const res = await fetch(releaseRoot + '/download/v' + version + '/' + name, { redirect: 'manual', signal })
  if (![302, 307].includes(res.status)) return res
  const target = new URL(res.headers.get('location') || '')
  if (target.origin !== 'https://release-assets.githubusercontent.com' || target.username || target.password)
    throw Error('Unexpected download host')
  return fetch(target, { redirect: 'error', signal })
}

// Inspect signed claims only after verifying the bundle against GitHub's OIDC issuer and this exact workflow.
export async function verifiedDigest(bundle: unknown, name: string, cache: string) {
  const [{ bundleFromJSON }, { getTrustedRoot }, { Verifier, toTrustMaterial, toSignedEntity }] =
    await Promise.all([import('@sigstore/bundle'), import('@sigstore/tuf'), import('@sigstore/verify')])
  const root = await getTrustedRoot({ cachePath: cache, timeout: 10000, retry: { retries: 1 } })
  const decoded = bundleFromJSON(bundle)
  const identity = 'https://github.com/' + repository + '/' + workflow + '@refs/heads/main'
  new Verifier(toTrustMaterial(root)).verify(toSignedEntity(decoded), {
    subjectAlternativeName: identity,
    extensions: { issuer: 'https://token.actions.githubusercontent.com' },
  })
  if (decoded.content.$case !== 'dsseEnvelope') throw Error('Expected a signed attestation')
  const envelope = decoded.content.dsseEnvelope
  if (envelope.payloadType !== 'application/vnd.in-toto+json') throw Error('Unexpected payload')
  return installerDigest(JSON.parse(Buffer.from(envelope.payload).toString('utf8')), name)
}
export function installerDigest(
  statement: {
    _type: string
    predicateType: string
    subject: { name: string; digest: { sha256: string } }[]
    predicate: {
      buildDefinition: { externalParameters: { workflow: { repository: string; ref: string; path: string } } }
    }
  },
  name: string,
) {
  const source = statement.predicate.buildDefinition.externalParameters.workflow
  const matches = statement.subject.filter((item) => item.name === name)
  if (
    statement._type !== 'https://in-toto.io/Statement/v1' ||
    statement.predicateType !== 'https://slsa.dev/provenance/v1' ||
    source.repository !== 'https://github.com/' + repository ||
    source.ref !== 'refs/heads/main' ||
    source.path !== workflow ||
    matches.length !== 1 ||
    !/^[a-f0-9]{64}$/.test(matches[0].digest.sha256)
  )
    throw Error('Unexpected build provenance')
  return matches[0].digest.sha256
}

export async function downloadInstaller(
  release: ReleaseInfo,
  cache: string,
  file: string,
  progress: (percent: number) => void,
) {
  if (!release.attested) throw Error('Missing attestation')
  const name = assetName(release.version, true)
  const bundle = await readJson(
    await asset(release.version, bundleName, AbortSignal.timeout(15000)),
    1024 ** 2,
  )
  const expected = await verifiedDigest(bundle, name, cache)
  const signal = AbortSignal.timeout(10 * 60 * 1000)
  const response = await asset(release.version, name, signal)
  if (!response.ok || !response.body) throw Error('Download failed')
  const hash = createHash('sha256')
  let bytes = 0,
    last = 0
  async function* chunks() {
    for await (const chunk of response.body!) {
      bytes += chunk.length
      if (bytes > release.bytes) throw Error('Oversized download')
      hash.update(chunk)
      const percent = Math.floor((100 * bytes) / release.bytes)
      if (percent !== last) progress((last = percent))
      yield chunk
    }
  }
  await pipeline(chunks(), createWriteStream(file, { flags: 'wx' }), { signal })
  if (bytes !== release.bytes || hash.digest('hex') !== expected)
    throw Error('Installer checksum differs from attestation')
  return expected
}
