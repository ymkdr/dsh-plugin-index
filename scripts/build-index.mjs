#!/usr/bin/env node
/**
 * Build index.json from validated git tags of the public plugin repositories.
 * A version is publishable only when its tag is vX.Y.Z, package.json has the same
 * version, declares a DSH bundle and carries an explicit engines.dsh range.
 */
import { readFile, writeFile } from 'node:fs/promises'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

const HERE = dirname(fileURLToPath(import.meta.url))
const ROOT = join(HERE, '..')
const CONFIG_PATH = join(ROOT, 'sources.json')
const OUTPUT_PATH = join(ROOT, 'index.json')
function withoutTrailingSlash(value) {
  let result = value
  while (result.endsWith('/')) result = result.slice(0, -1)
  return result
}

const API_BASE = withoutTrailingSlash(process.env.GITHUB_API_URL || 'https://api.github.com')
const RAW_BASE = withoutTrailingSlash(process.env.GITHUB_RAW_BASE || 'https://raw.githubusercontent.com')
const TOKEN = process.env.GITHUB_TOKEN || ''
const TAG_PATTERN = /^v(\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?)$/
const VERSION_PATTERN = /^(\d+)\.(\d+)\.(\d+)(?:-([0-9A-Za-z.-]+))?$/
const SHA_PATTERN = /^[0-9a-f]{40}$/
const commitStampCache = new Map()

function fail(message) {
  throw new Error(message)
}

function warn(message) {
  console.warn('warning: ' + message)
}

function headers() {
  const value = {
    Accept: 'application/vnd.github+json',
    'User-Agent': 'ymkdr-dsh-plugin-index-builder',
    'X-GitHub-Api-Version': '2022-11-28',
  }
  if (TOKEN !== '') value.Authorization = 'Bearer ' + TOKEN
  return value
}

async function api(path) {
  const response = await fetch(API_BASE + path, { headers: headers() })
  if (!response.ok) {
    const text = (await response.text()).slice(0, 400)
    fail('GitHub API ' + response.status + ' for ' + path + ': ' + text)
  }
  return response.json()
}

async function rawText(repo, commit, filePath, optional = true) {
  const encodedPath = filePath.split('/').filter(Boolean).map(encodeURIComponent).join('/')
  const url = RAW_BASE + '/' + repo + '/' + commit + '/' + encodedPath
  const response = await fetch(url, { headers: headers() })
  if (response.status === 404 && optional) return null
  if (!response.ok) fail('raw fetch ' + response.status + ' for ' + url)
  return response.text()
}

async function allTags(repo) {
  const tags = []
  for (let page = 1; page <= 20; page++) {
    const batch = await api('/repos/' + repo + '/tags?per_page=100&page=' + page)
    if (!Array.isArray(batch)) fail('Tags response for ' + repo + ' is not an array')
    tags.push(...batch)
    if (batch.length < 100) break
  }
  return tags
}

async function commitTimestamp(repo, sha) {
  const key = repo + '@' + sha
  if (commitStampCache.has(key)) return commitStampCache.get(key)
  const data = await api('/repos/' + repo + '/commits/' + sha)
  const date = data?.commit?.committer?.date || data?.commit?.author?.date
  const ms = Date.parse(date)
  if (!Number.isFinite(ms)) fail('Commit ' + key + ' has no valid timestamp')
  const seconds = Math.floor(ms / 1000)
  commitStampCache.set(key, seconds)
  return seconds
}

export function parseSemver(text) {
  const match = VERSION_PATTERN.exec(text)
  if (match === null) return null
  const prerelease = match[4] === undefined ? [] : match[4].split('.')
  if (prerelease.some(part => part === '' || (/^\d+$/.test(part) && part.length > 1 && part.startsWith('0')))) return null
  return { major: Number(match[1]), minor: Number(match[2]), patch: Number(match[3]), prerelease }
}

function compareIdentifier(left, right) {
  const leftNumeric = /^\d+$/.test(left)
  const rightNumeric = /^\d+$/.test(right)
  if (leftNumeric && rightNumeric) return Math.sign(Number(left) - Number(right))
  if (leftNumeric) return -1
  if (rightNumeric) return 1
  return left < right ? -1 : left > right ? 1 : 0
}

export function compareSemver(left, right) {
  const a = parseSemver(left)
  const b = parseSemver(right)
  if (a === null || b === null) fail('Cannot compare invalid semantic versions: ' + left + ' / ' + right)
  for (const key of ['major', 'minor', 'patch']) {
    if (a[key] !== b[key]) return Math.sign(a[key] - b[key])
  }
  if (a.prerelease.length === 0 && b.prerelease.length === 0) return 0
  if (a.prerelease.length === 0) return 1
  if (b.prerelease.length === 0) return -1
  const length = Math.min(a.prerelease.length, b.prerelease.length)
  for (let index = 0; index < length; index++) {
    const order = compareIdentifier(a.prerelease[index], b.prerelease[index])
    if (order !== 0) return order
  }
  return Math.sign(a.prerelease.length - b.prerelease.length)
}

function trimSlashes(value) {
  let output = value
  while (output.startsWith('/')) output = output.slice(1)
  while (output.endsWith('/')) output = output.slice(0, -1)
  return output
}

function repositorySpec(entry) {
  if (typeof entry === 'string') return { repo: trimSlashes(entry), path: '' }
  if (entry === null || typeof entry !== 'object') fail('sources.json repositories entries must be strings or objects')
  const repo = trimSlashes(String(entry.repo || entry.repository || ''))
  if (repo === '' || !/^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/.test(repo)) fail('Invalid repository in sources.json: ' + JSON.stringify(entry))
  return { repo, path: typeof entry.path === 'string' ? trimSlashes(entry.path) : '' }
}

function packageFilePath(basePath, relativePath) {
  const parts = []
  if (basePath !== '') parts.push(basePath)
  if (relativePath !== '') parts.push(trimSlashes(relativePath))
  return parts.join('/')
}

function packageUrl(repo, commit, basePath, relativePath) {
  const path = packageFilePath(basePath, relativePath).split('/').filter(Boolean).map(encodeURIComponent).join('/')
  return RAW_BASE + '/' + repo + '/' + commit + '/' + path
}

function iconUrl(manifest, repo, commit, basePath) {
  let relative = null
  if (typeof manifest.icon === 'string') relative = manifest.icon
  else {
    const exported = manifest.exports && manifest.exports['./icon']
    if (typeof exported === 'string') relative = exported
    else if (exported && typeof exported === 'object' && typeof exported.default === 'string') relative = exported.default
  }
  if (typeof relative !== 'string' || relative === '') return undefined
  if (relative.startsWith('https://') || relative.startsWith('http://')) return relative
  const cleaned = trimSlashes(relative.startsWith('./') ? relative.slice(2) : relative)
  if (cleaned === '' || cleaned.split('/').includes('..')) return undefined
  return packageUrl(repo, commit, basePath, cleaned)
}

async function localeMeta(repo, commit, basePath, language) {
  const text = await rawText(repo, commit, packageFilePath(basePath, 'locale/' + language + '.json'), true)
  if (text === null) return {}
  try {
    const document = JSON.parse(text)
    if (document === null || typeof document.meta !== 'object' || document.meta === null) return {}
    return {
      title: typeof document.meta.title === 'string' ? document.meta.title : '',
      description: typeof document.meta.description === 'string' ? document.meta.description : '',
    }
  } catch {
    warn('Ignoring unreadable locale/' + language + '.json at ' + repo + '@' + commit)
    return {}
  }
}

async function buildPlugin(entry, settings) {
  const spec = repositorySpec(entry)
  const repo = spec.repo
  const basePath = spec.path
  const rawTags = await allTags(repo)
  const candidates = rawTags.filter(tag => typeof tag.name === 'string' && TAG_PATTERN.test(tag.name))
  const versions = []
  let latest = null
  let packageName = null

  for (const tag of candidates) {
    const version = TAG_PATTERN.exec(tag.name)[1]
    const sha = tag.commit && tag.commit.sha
    if (typeof sha !== 'string' || !SHA_PATTERN.test(sha)) {
      warn('Skipping ' + repo + ' ' + tag.name + ': tag has no full commit SHA')
      continue
    }
    const manifestPath = packageFilePath(basePath, 'package.json')
    const text = await rawText(repo, sha, manifestPath, false)
    let manifest
    try {
      manifest = JSON.parse(text)
    } catch {
      warn('Skipping ' + repo + ' ' + tag.name + ': package.json is not valid JSON')
      continue
    }
    if (manifest === null || typeof manifest !== 'object') {
      warn('Skipping ' + repo + ' ' + tag.name + ': package.json is not an object')
      continue
    }
    if (manifest.version !== version) {
      warn('Skipping ' + repo + ' ' + tag.name + ': manifest version is ' + String(manifest.version))
      continue
    }
    if (typeof manifest.name !== 'string' || manifest.name === '') {
      warn('Skipping ' + repo + ' ' + tag.name + ': manifest has no package name')
      continue
    }
    if (packageName !== null && manifest.name !== packageName) {
      warn('Skipping ' + repo + ' ' + tag.name + ': package name changed from ' + packageName + ' to ' + manifest.name)
      continue
    }
    if (manifest.dsh === null || typeof manifest.dsh !== 'object' || manifest.dsh.bundle === null
      || typeof manifest.dsh.bundle !== 'object' || typeof manifest.dsh.bundle.patch !== 'string') {
      warn('Skipping ' + repo + ' ' + tag.name + ': manifest does not declare a DSH bundle')
      continue
    }
    const dshRange = manifest.engines && manifest.engines.dsh
    if (typeof dshRange !== 'string' || dshRange.trim() === '') {
      warn('Skipping ' + repo + ' ' + tag.name + ': refusing to publish a version without engines.dsh')
      continue
    }
    packageName = manifest.name
    const published = await commitTimestamp(repo, sha)
    const source = { type: 'git', url: 'https://github.com/' + repo, commit: sha }
    if (basePath !== '') source.path = basePath
    versions.push({ version, publishTimestamp: published, source, engines: { dsh: dshRange } })
    if (latest === null || compareSemver(version, latest.version) > 0) latest = { version, sha, manifest }
  }

  if (versions.length === 0) fail('No publishable tagged versions for ' + repo + '. Create a vX.Y.Z tag whose package.json has the same version, dsh.bundle and engines.dsh.')
  versions.sort((left, right) => compareSemver(right.version, left.version))
  const manifest = latest.manifest
  const primary = typeof settings.author === 'string' && settings.author !== '' ? settings.author : repo.split('/')[0]
  const en = await localeMeta(repo, latest.sha, basePath, 'en')
  const zh = await localeMeta(repo, latest.sha, basePath, 'zh')
  const title = { en: en.title || manifest.name }
  if (zh.title) title.zh = zh.title
  const description = { en: en.description || (typeof manifest.description === 'string' ? manifest.description : manifest.name) }
  if (zh.description) description.zh = zh.description
  const homepage = typeof manifest.homepage === 'string' && /^https?:\/\//.test(manifest.homepage)
    ? manifest.homepage : 'https://github.com/' + repo + '#readme'
  const repository = { url: 'https://github.com/' + repo }
  if (basePath !== '') repository.directory = basePath
  const plugin = { name: manifest.name, title, description, author: primary, homepage, repository, versions }
  const icon = iconUrl(manifest, repo, latest.sha, basePath)
  if (icon) plugin.icon = icon
  return plugin
}

export async function buildIndex(config) {
  const settings = config
  if (settings === null || typeof settings !== 'object') fail('sources.json must be a JSON object')
  if (!Array.isArray(settings.repositories) || settings.repositories.length === 0) fail('sources.json needs a non-empty repositories array')
  if (settings.title === null || typeof settings.title !== 'object' || typeof settings.title.en !== 'string') fail('sources.json.title.en is required')
  const plugins = []
  for (const entry of settings.repositories) plugins.push(await buildPlugin(entry, settings))
  const names = new Set()
  for (const plugin of plugins) {
    if (names.has(plugin.name)) fail('Duplicate package name in generated index: ' + plugin.name)
    names.add(plugin.name)
    if (plugin.versions.length === 0) fail('Plugin has no versions: ' + plugin.name)
  }
  const index = { format: 1, title: settings.title, plugins }
  if (typeof settings.description === 'string' || (settings.description && typeof settings.description === 'object')) {
    index.description = settings.description
  }
  return index
}

async function main() {
  const config = JSON.parse(await readFile(CONFIG_PATH, 'utf8'))
  const index = await buildIndex(config)
  await writeFile(OUTPUT_PATH, JSON.stringify(index, null, 2) + '\n', 'utf8')
  console.log('Wrote ' + OUTPUT_PATH + ' with ' + index.plugins.length + ' plugins and '
    + index.plugins.reduce((total, plugin) => total + plugin.versions.length, 0) + ' versions.')
}

if (process.argv[1] !== undefined && fileURLToPath(import.meta.url) === process.argv[1]) {
  await main()
}
