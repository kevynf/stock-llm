import { randomUUID } from 'node:crypto'
import { lstat, mkdir, open, readFile, readdir, rename, rm, unlink, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { z } from 'zod'
import type { WorkspaceFile } from '@stockllm/contracts'
import { digest, problem } from '../support.js'

const limit = 2 * 1024 * 1024
const filename = z.string().min(1).max(100).regex(/^[\p{L}\p{N}_-][\p{L}\p{N}_. ()-]*\.(txt|md|csv|json|js|tsv)$/iu)
  .refine(value => !/^(con|prn|aux|nul|com\d|lpt\d)\./i.test(value))
const instructions = (name:string) => /^agents\.md$/i.test(name)
const locks = new Map<string,Promise<void>>()

export async function exclusive<T>(id:string, work:()=>Promise<T>) {
  const prior = locks.get(id)
  let release!:()=>void
  const next = new Promise<void>(resolve => { release = resolve })
  locks.set(id,next)
  await prior
  try { return await work() }
  finally {
    release()
    if (locks.get(id) === next) locks.delete(id)
  }
}

async function directory(...segments:string[]) {
  let path = process.env.STOCKLLM_STATE_DIR!
  for (const segment of ['workspaces',...segments]) {
    path = join(path,segment)
    await mkdir(path,{mode:0o700}).catch(error => { if (error.code !== 'EEXIST') throw error })
    const info = await lstat(path)
    if (!info.isDirectory() || info.isSymbolicLink()) throw problem(403,'工作区目录无效')
  }
  return path
}

async function regular(path:string) {
  const info = await lstat(path).catch(error => {
    if (error.code !== 'ENOENT') throw error
    return undefined
  })
  if (info && (!info.isFile() || info.isSymbolicLink() || info.nlink !== 1)) throw problem(403,'不允许链接或特殊文件')
  return info
}

export async function scratch(lease:string) {
  const path = await directory('.runs',z.uuid().parse(lease))
  return {path,dispose:()=>rm(path,{recursive:true,force:true,maxRetries:3})}
}

export async function sweepScratch(active:(lease:string)=>Promise<boolean>) {
  const root = await directory('.runs')
  for (const entry of await readdir(root,{withFileTypes:true})) {
    if (!entry.isDirectory() || !z.uuid().safeParse(entry.name).success || await active(entry.name)) continue
    await rm(join(root,entry.name),{recursive:true,force:true,maxRetries:3})
  }
}

export function workspace(chatId:string) {
  const id = z.uuid().parse(chatId)
  async function snapshot(data:unknown) {
    const key = digest(data)
    const path = join(await directory(id,'datasets'),key)
    await writeFile(path,JSON.stringify(data),{mode:0o600,flag:'wx'}).catch(error=>{
      if (error.code !== 'EEXIST') throw error
    })
    return key
  }
  async function loadSnapshot(key:string):Promise<unknown> {
    const path = join(await directory(id,'datasets'),z.string().regex(/^[a-f0-9]{64}$/).parse(key))
    const stat = await regular(path)
    if (!stat || stat.size>4*1024*1024) throw problem(409,'本次计算的数据快照不可用')
    const data = JSON.parse(await readFile(path,'utf8'))
    if (digest(data)!==key) throw problem(409,'输入快照已改变')
    return data
  }
  const root = () => directory(id,'files')
  const history = (name:string) => directory(id,'history',digest(process.platform === 'win32' ? name.toLowerCase() : name))
  async function versions(name:string) {
    return (await readdir(await history(name))).filter(file => /^\d{13}-[a-f0-9-]{36}$/.test(file)).sort().reverse()
  }
  async function list():Promise<WorkspaceFile[]> {
    const parent = await directory()
    for (const path of [join(parent,id),join(parent,id,'files')]) {
      const stat = await lstat(path).catch(error => {
        if (error.code !== 'ENOENT') throw error
        return undefined
      })
      if (!stat) return []
      if (!stat.isDirectory() || stat.isSymbolicLink()) throw problem(403,'工作区目录无效')
    }
    const dir = join(parent,id,'files')
    const items:WorkspaceFile[] = []
    for (const entry of await readdir(dir,{withFileTypes:true})) {
      const name = entry.name
      if (!entry.isFile() || !filename.safeParse(name).success) continue
      const stat = await regular(join(dir,name))
      if (stat) items.push({name,bytes:stat.size,modified:stat.mtime.toISOString(),versions:await versions(name)})
    }
    return items.sort((a,b) => a.name.localeCompare(b.name))
  }
  async function read(name:string,version?:string) {
    filename.parse(name)
    const path = version ? join(await history(name),z.string().regex(/^\d{13}-[a-f0-9-]{36}$/).parse(version)) : join(await root(),name)
    const stat = await regular(path)
    if (!stat) throw problem(404,'未找到工作区文件')
    if (stat.size > limit) throw problem(413,'工作区单个文本文件最多 2 MiB')
    const handle = await open(path,'r')
    try {
      const current = await handle.stat()
      if (current.ino !== stat.ino || current.dev !== stat.dev || current.nlink !== 1) throw problem(409,'文件已变化')
      return new TextDecoder('utf-8',{fatal:true}).decode(await handle.readFile())
    } finally { await handle.close() }
  }
  async function write(name:string,text:string,options:{confirm?:boolean;create?:boolean;base?:string}={}) {
    filename.parse(name)
    if (instructions(name) && !options.confirm) throw problem(403,'修改 AGENTS.md 需要用户在工作区确认')
    if (Buffer.byteLength(text)>limit || text.includes('\0')) throw problem(413,'仅支持不超过 2 MiB 的文本')
    const path = join(await root(),name)
    const exists = await regular(path)
    if (exists && options.create) throw problem(409,'目标工作区已有同名文件')
    const old = exists ? await read(name) : undefined
    if (options.base !== undefined && (old === undefined || digest(old) !== options.base)) throw problem(409,'文件已更新，请重新打开后编辑')
    if (old === text) return
    const temp = join(await directory(id),randomUUID())
    try {
      await writeFile(temp,text,{flag:'wx',mode:0o600})
      if (old !== undefined) {
        const folder = await history(name)
        await writeFile(join(folder,Date.now()+'-'+randomUUID()),old,{flag:'wx',mode:0o600})
        for (const version of (await versions(name)).slice(10)) await unlink(join(folder,version))
      }
      await rename(temp,path)
    } finally { await rm(temp,{force:true}) }
  }
  return {list,read,write,snapshot,loadSnapshot,async purge() {
    const parent = await directory()
    await rm(join(parent,id),{recursive:true,force:true})
  }}
}

export async function copyWorkspace(from:string,to:string) {
  const src = workspace(from), dest = workspace(to)
  try {
    for (const {name} of await src.list()) await dest.write(name,await src.read(name),{confirm:true,create:true})
  } catch (error) {
    await dest.purge()
    throw error
  }
}
