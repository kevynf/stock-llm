import { randomUUID } from 'node:crypto'
import { readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs'
import { resolve } from 'node:path'

const root = resolve(import.meta.dirname, '..')
const manifest = resolve(root, 'package.json')
const changelog = resolve(root, 'CHANGELOG.md')
const levels = ['major', 'minor', 'patch']

function parts(version) {
  if (typeof version !== 'string' || !/^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)$/.test(version)) {
    throw new Error(`需要 x.y.z 格式的正式版本号，收到 ${version}`)
  }
  return version.split('.').map(BigInt)
}

function validate(log, version) {
  const sections = log.split(/(?=^##[ \t]+)/m)
  if (!sections[0].startsWith('## ')) sections.shift()
  const [pending, ...releases] = sections.map((section, index) => {
    const [heading, ...lines] = section.trimEnd().split(/\r?\n/)
    const body = lines.join('\n').trim()
    if (index === 0 && heading !== '## [Unreleased]') throw new Error('更新日志首节应为 ## [Unreleased]')
    if (index || body) {
      let hasItem = false
      const groups = new Set()
      for (const line of lines) {
        if (!line.trim()) continue
        if (/^### \S/.test(line)) {
          if (groups.has(line.trim())) throw new Error(`${heading} 有重复分组：${line}`)
          if (groups.size && !hasItem) throw new Error(`${heading} 有空分组`)
          groups.add(line.trim())
          hasItem = false
        } else if (groups.size && /^[-*] \S/.test(line)) {
          hasItem = true
        } else if (!hasItem || !/^(  |\t)/.test(line)) {
          throw new Error(`${heading} 请使用三级标题和列表，条目续行缩进两格`)
        }
      }
      if (!hasItem) throw new Error(`${heading} 缺少分组或变更条目`)
    }
    if (!index) return { body }
    const match = /^## \[([^\]]+)\] - (\d{4}-\d{2}-\d{2})$/.exec(heading)
    if (!match || !Number.isFinite(Date.parse(match[2])) || new Date(match[2]).toISOString().slice(0,10) !== match[2]) {
      throw new Error(`无效发布标题或日期：${heading}`)
    }
    return { version: match[1], numbers: parts(match[1]), body }
  })
  if (releases[0]?.version !== version) throw new Error('更新日志最新正式版本与 package.json 不一致')
  for (let i = 1; i < releases.length; i++) {
    const previous = releases[i - 1].numbers
    const current = releases[i].numbers
    const first = current.findIndex((n, j) => n !== previous[j])
    if (first < 0 || current[first] > previous[first]) throw new Error('发布版本必须降序排列且不重复')
  }
  return { pending: pending.body, notes: releases[0].body }
}

function save(nextManifest, nextLog, originalLog) {
  const suffix = `.${randomUUID()}.tmp`
  const tempLog = changelog + suffix
  const tempManifest = manifest + suffix
  try {
    writeFileSync(tempLog, nextLog, { flag: 'wx' })
    writeFileSync(tempManifest, nextManifest, { flag: 'wx' })
    renameSync(tempLog, changelog)
    try {
      renameSync(tempManifest, manifest)
    } catch (error) {
      writeFileSync(changelog, originalLog)
      throw error
    }
  } finally {
    rmSync(tempLog, { force: true })
    rmSync(tempManifest, { force: true })
  }
}

function main([action, option, ...extra]) {
  const pkg = readFileSync(manifest, 'utf8')
  const { version } = JSON.parse(pkg)
  const numbers = parts(version)
  const log = readFileSync(changelog, 'utf8')
  const { pending, notes } = validate(log, version)
  if (extra.length) throw new Error('参数过多')
  if (action === 'check' && !option) return console.log(`StockLLM v${version} 版本与更新日志一致`)
  if (action === 'notes') {
    if (option !== `v${version}`) throw new Error(`发布标签应为 v${version}`)
    if (pending) throw new Error('请先归档 Unreleased，再发布对应标签')
    return console.log(notes)
  }
  const level = levels.indexOf(action)
  if (level < 0 || (option && option !== '--dry-run')) throw new Error('用法：node scripts/version.mjs patch|minor|major [--dry-run]')
  if (!pending) throw new Error('Unreleased 为空，请先记录用户可见的变化')
  const next = numbers.map((n, i) => i < level ? n : i === level ? n + 1n : 0n).join('.')
  const date = new Intl.DateTimeFormat('sv-SE', { timeZone: 'Asia/Shanghai' }).format(new Date())
  const newline = log.includes('\r\n') ? '\r\n' : '\n'
  const nextLog = log.replace(/^## \[Unreleased\]$/m, `$&${newline}${newline}## [${next}] - ${date}`)
  const nextManifest = pkg.replace(/("version"\s*:\s*)"[^"]*"/, `$1"${next}"`)
  if (JSON.parse(nextManifest).version !== next) throw new Error('无法定位根版本字段')
  validate(nextLog, next)
  if (!option) save(nextManifest, nextLog, log)
  console.log(`${option ? '预览' : '已更新'} v${version} → v${next} (${date})`)
  console.log(pending)
}

try {
  main(process.argv.slice(2))
} catch (error) {
  console.error(error.message)
  process.exitCode = 1
}
