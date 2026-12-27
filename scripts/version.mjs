import { randomUUID } from 'node:crypto'
import { readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs'
import { resolve } from 'node:path'

const root = resolve(import.meta.dirname, '..')
const manifest = resolve(root, 'package.json')
const changelogs = ['CHANGELOG.md', 'CHANGELOG.en.md'].map(name => resolve(root, name))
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

function save(files) {
  const suffix = `.${randomUUID()}.tmp`
  const staged = []
  const written = []
  try {
    for (const file of files) {
      const temp = file.path + suffix
      writeFileSync(temp, file.next, { flag: 'wx' })
      staged.push(temp)
    }
    for (const [index, file] of files.entries()) {
      renameSync(staged[index], file.path)
      written.push(file)
    }
  } catch (error) {
    for (const file of written.reverse()) writeFileSync(file.path, file.original)
    throw error
  } finally {
    for (const temp of staged) rmSync(temp, { force: true })
  }
}

function main([action, option, ...extra]) {
  const pkg = readFileSync(manifest, 'utf8')
  const { version } = JSON.parse(pkg)
  const numbers = parts(version)
  const logs = changelogs.map(path => {
    const original = readFileSync(path, 'utf8')
    return {path, original, ...validate(original, version)}
  })
  const { pending, notes } = logs[0]
  const structure = text => text.split(/\r?\n/).filter(line => /^## |^### |^[-*] /.test(line))
    .map(line => line.startsWith('## ') ? line : line[0]).join('\n')
  if (structure(logs[0].original) !== structure(logs[1].original)) {
    throw new Error('请同步中英文更新日志的版本、日期、分组和条目数')
  }
  if (extra.length) throw new Error('参数过多')
  if (action === 'check' && !option) return console.log(`StockLLM v${version} 版本与更新日志一致`)
  if (action === 'notes') {
    const dev = `v${numbers[0]}.${numbers[1] + 1n}.0-dev.`
    if (option?.startsWith(dev) && /^[1-9]\d*$/.test(option.slice(dev.length))) {
      if (!pending) throw new Error('开发版需要 Unreleased 更新记录')
      const docs = `https://github.com/kevynf/stock-llm/blob/${option}`
      return console.log([
        pending,
        '### Windows x64 便携版',
        '下载下方 ZIP，完整解压到可写目录，以普通用户运行根目录的 `StockLLM.exe`。',
        `[使用指南](${docs}/docs/usage.md) | [运行环境](${docs}/docs/deployment.md#windows-客户端) | [English changelog](${docs}/CHANGELOG.en.md)`,
      ].join('\n\n'))
    }
    if (option !== `v${version}`) throw new Error(`发布标签应为 v${version}`)
    if (pending) throw new Error('请先归档 Unreleased，再发布对应标签')
    return console.log(notes)
  }
  const level = levels.indexOf(action)
  if (level < 0 || (option && option !== '--dry-run')) throw new Error('用法：node scripts/version.mjs patch|minor|major [--dry-run]')
  if (!pending) throw new Error('Unreleased 为空，请先记录用户可见的变化')
  const next = numbers.map((n, i) => i < level ? n : i === level ? n + 1n : 0n).join('.')
  const date = new Intl.DateTimeFormat('sv-SE', { timeZone: 'Asia/Shanghai' }).format(new Date())
  const updates = logs.map(({path, original}) => {
    const newline = original.includes('\r\n') ? '\r\n' : '\n'
    const content = original.replace(/^## \[Unreleased\]$/m, title => [title, '', `## [${next}] - ${date}`].join(newline))
    validate(content, next)
    return {path, original, next:content}
  })
  const nextManifest = pkg.replace(/("version"\s*:\s*)"[^"]*"/, `$1"${next}"`)
  if (JSON.parse(nextManifest).version !== next) throw new Error('无法定位根版本字段')
  if (!option) save([...updates, {path:manifest, original:pkg, next:nextManifest}])
  console.log(`${option ? '预览' : '已更新'} v${version} → v${next} (${date})`)
  console.log(pending)
}

try {
  main(process.argv.slice(2))
} catch (error) {
  console.error(error.message)
  process.exitCode = 1
}
