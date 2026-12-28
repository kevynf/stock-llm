import { createHash } from 'node:crypto'
import { lstat, mkdir, readFile, readdir, writeFile } from 'node:fs/promises'
import path from 'node:path'
import { parse } from 'yaml'
import type { Skill } from '@stockllm/contracts'

export class AgentError extends Error {
  constructor(message: string, readonly statusCode = 400) {
    super(message)
  }
}

function stateDir() {
  const root = process.env.STOCKLLM_STATE_DIR
  if (!root || !path.isAbsolute(root)) throw new AgentError('请配置应用数据目录。', 500)
  return root
}

export function agentDir() {
  return process.env.STOCKLLM_AGENT_DIR || stateDir()
}

export function sessionFile(key: string) {
  if (!key.trim()) throw new AgentError('会话标识不能为空。')
  const id = createHash('sha256').update(key).digest('hex')
  return path.join(stateDir(), 'sessions', `${id}.jsonl`)
}

const maxSkillBytes = 32 * 1024
const validName = /^(?!con$|prn$|aux$|nul$|com[1-9]$|lpt[1-9]$)[a-z0-9]+(?:-[a-z0-9]+)*$/

function parseSkill(content: string) {
  if (!content.trim() || content.includes('\0') || Buffer.byteLength(content) > maxSkillBytes) {
    throw new AgentError('请提供不超过 32 KiB 的 SKILL.md 文本。')
  }
  const text = content.replace(/^\uFEFF/, '').replace(/\r\n?/g, '\n')
  const end = text.startsWith('---\n') ? text.indexOf('\n---', 3) : -1
  if (end < 0) throw new AgentError('Skill 需要 YAML 元数据。')
  let metadata: Record<string, unknown>
  try {
    metadata = parse(text.slice(4, end)) ?? {}
  } catch {
    throw new AgentError('无法解析 Skill 的 YAML 元数据。')
  }
  const { name, description } = metadata
  const body = text.slice(end + 4).trim()
  if (typeof name !== 'string' || name.length > 64 || !validName.test(name)) {
    throw new AgentError('Skill 名称须为小写英文、数字或单连字符，最多 64 个字符。')
  }
  if (typeof description !== 'string' || !description.trim() || description.length > 1024 || !body) {
    throw new AgentError('Skill 需要有效的 description 和正文。')
  }
  if (metadata['allowed-tools'] || metadata.compatibility || metadata.scripts) {
    throw new AgentError('仅支持自包含的研究说明，不能导入需要工具授权、脚本或额外环境的 Skill。')
  }
  const title = body.match(/^#\s+([^\r\n]{1,80})$/m)?.[1]?.trim()
  return {
    skill: { id: name, name: title || name, description: description.trim() },
    manualOnly: metadata['disable-model-invocation'] === true,
    body,
  }
}

function skillDirs() {
  return [path.resolve(process.env.STOCKLLM_SKILLS_DIR || '../skills'), path.join(agentDir(), 'skills')]
}

async function readSkill(root: string, id: string) {
  if (!validName.test(id) || id.length > 64) return
  const directory = path.join(root, id)
  const file = path.join(directory, 'SKILL.md')
  try {
    if (!(await lstat(directory)).isDirectory()) return
    const stat = await lstat(file)
    if (!stat.isFile() || stat.size > maxSkillBytes) return
    const item = parseSkill(await readFile(file, 'utf8'))
    if (item.skill.id === id) return item
  } catch (error) {
    if (!(error instanceof AgentError) && (error as NodeJS.ErrnoException).code !== 'ENOENT') throw error
  }
}

export async function skillCatalog(automatic: boolean): Promise<Skill[]> {
  const skills = new Map<string, Skill>()
  for (const root of skillDirs()) {
    const entries = await readdir(root, { withFileTypes: true }).catch((error: NodeJS.ErrnoException) => {
      if (error.code === 'ENOENT') return []
      throw error
    })
    for (const entry of entries) {
      if (!entry.isDirectory() || skills.has(entry.name)) continue
      const item = await readSkill(root, entry.name)
      if (item && !(automatic && item.manualOnly)) skills.set(item.skill.id, item.skill)
    }
  }
  return [...skills.values()].sort((left, right) => left.id.localeCompare(right.id))
}

export async function listSkills(): Promise<Skill[]> {
  return skillCatalog(false)
}

export async function importSkill(content: string): Promise<Skill> {
  const { skill } = parseSkill(content)
  const [builtin, personal] = skillDirs()
  const conflict = new AgentError('此名称的 Skill 已存在。', 409)
  if (await readSkill(builtin, skill.id)) throw conflict
  const target = path.join(personal, skill.id)
  await mkdir(personal, { recursive: true, mode: 0o700 })
  try {
    await mkdir(target, { mode: 0o700 })
    await writeFile(path.join(target, 'SKILL.md'), content, { flag: 'wx', mode: 0o600 })
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'EEXIST') throw conflict
    throw new AgentError('未能保存 Skill，请检查应用数据目录。', 500)
  }
  return skill
}

export async function selectedSkill(id?: string) {
  if (!id) return
  for (const root of skillDirs()) {
    const item = await readSkill(root, id)
    if (item) return item.body
  }
  throw new AgentError('所选 Skill 不存在或内容无效。')
}
