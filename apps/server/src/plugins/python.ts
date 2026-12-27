import { spawn, type ChildProcessByStdio } from 'node:child_process'
import { existsSync } from 'node:fs'
import { isAbsolute, resolve } from 'node:path'
import type { Readable, Writable } from 'node:stream'
import { fileURLToPath } from 'node:url'
import { z } from 'zod'
import { DataError, type SdkQuery } from '@stockllm/stock-data'

const root = fileURLToPath(new URL('../../../../',import.meta.url))
const worker = resolve(root,'plugins/python/worker.py')
const configured = process.env.STOCKLLM_PYTHON
const executable = configured || resolve(root,process.platform === 'win32' ? '.venv/Scripts/python.exe' : '.venv/bin/python')
const available = isAbsolute(executable) && existsSync(executable) && existsSync(worker)
const messages = {
  missing:'此功能需要数据插件。可使用 Windows 便携版，或用 STOCKLLM_PYTHON 指定已安装 SDK 的解释器。',
  encrypted:'请先解除 PDF 加密。',
  limit:'PDF 页数超过 1000 页或提取文字超过 8 MiB。',
}
type Child = ChildProcessByStdio<Writable,Readable,null>
let child:Child | undefined
let idle:NodeJS.Timeout | undefined
let queue = Promise.resolve()
let pending:((error?:Error,result?:unknown)=>void) | undefined

export function stopPlugin() {
  clearTimeout(idle)
  const current = child
  child = undefined
  current?.stdin.end()
  if (pending) {
    current?.kill()
    pending(new DataError(503,'SDK 调用已中止'))
  }
}

function start() {
  const env = Object.fromEntries(Object.entries(process.env).filter(([name]) =>
    /^(SystemRoot|WINDIR|PATH|TEMP|TMP|TMPDIR|HOME|USERPROFILE|LOCALAPPDATA|APPDATA|LANG|LC_ALL|SSL_CERT_FILE|HTTPS?_PROXY|ALL_PROXY|NO_PROXY)$/i.test(name)))
  const processHandle = spawn(executable,['-I','-B','-X','utf8','-u',worker],{
    env,cwd:resolve(root,'plugins/python'),windowsHide:true,shell:false,stdio:['pipe','pipe','ignore'],
  })
  const failed = () => {
    if (child !== processHandle) return
    child = undefined
    processHandle.kill()
    pending?.(new DataError(503,'Python SDK 插件退出，请核对依赖和网络'))
  }
  processHandle.once('error',failed)
  processHandle.once('exit',failed)
  processHandle.stdin.on('error',failed)
  processHandle.stdout.on('error',failed)
  let buffer = ''
  processHandle.stdout.setEncoding('utf8').on('data',(text:string) => {
    if (child !== processHandle) return
    buffer += text
    if (buffer.length > 32*1024*1024) return failed()
    if (!buffer.endsWith('\n')) return
    try {
      const response = JSON.parse(buffer)
      buffer=''
      pending?.(undefined,response)
    } catch { failed() }
  })
  return processHandle
}

async function invoke(command:string,params:Record<string,string>,signal:AbortSignal) {
  if (!available) throw new DataError(503,messages.missing)
  signal.throwIfAborted()
  let cancel!:()=>void
  const cancelled = new Promise<never>((_,reject) => {
    cancel = () => reject(signal.reason)
    signal.addEventListener('abort',cancel,{once:true})
  })
  const operation = queue.then(() => new Promise<unknown>((resolve,reject) => {
    signal.throwIfAborted()
    clearTimeout(idle)
    child ??= start()
    pending = (error,result) => {
      pending = undefined
      signal.removeEventListener('abort',stopPlugin)
      if (child) idle=setTimeout(stopPlugin,30_000).unref()
      if (error) reject(error)
      else resolve(result)
    }
    signal.addEventListener('abort',stopPlugin,{once:true})
    child.stdin.write(JSON.stringify({command,params})+'\n')
  }))
  queue = operation.then(() => {},() => {})
  try {
    const raw = await Promise.race([operation,cancelled])
    const result = z.object({data:z.unknown().optional(),error:z.string().optional()}).parse(raw)
    if (result.error) {
      const {error} = result
      if (error === 'missing' || error === 'limit' || error === 'encrypted') {
        throw new DataError(error === 'missing' ? 503 : error === 'limit' ? 413 : 422,messages[error])
      }
      throw new DataError(command === 'pdf' ? 422 : 502,command === 'pdf' ? '无法解析 PDF，请检查文件是否损坏' : `行情 SDK 调用失败（${command}）`)
    }
    return result.data
  } finally {
    signal.removeEventListener('abort',cancel)
  }
}

export const sdkQuery:SdkQuery = async (command,params,signal) => {
  const result = await invoke(command,params,AbortSignal.any([signal,AbortSignal.timeout(45_000)]))
  return z.array(z.record(z.string(),z.unknown())).max(20000).parse(result)
}

export async function readPdf(bytes:Buffer, signal:AbortSignal) {
  if (bytes.length > 8*1024*1024 || bytes.subarray(0,5).toString() !== '%PDF-') throw new DataError(422,'PDF 格式或大小无效')
  const result = await invoke('pdf',{content:bytes.toString('base64')},AbortSignal.any([signal,AbortSignal.timeout(45_000)]))
  const pages = z.array(z.string()).min(1).max(1000).parse(result)
  if (!pages.some(text => text.trim())) throw new DataError(422,'PDF 中没有可提取的文字，请先进行文字识别')
  return pages
}

export async function installed(signal:AbortSignal) {
  const empty = {akshare:false,baostock:false,pypdf:false}
  if (!available) return empty
  try {
    return z.object({akshare:z.boolean(),baostock:z.boolean(),pypdf:z.boolean()})
      .parse(await invoke('installed',{},AbortSignal.any([signal,AbortSignal.timeout(20000)])))
  } catch {
    signal.throwIfAborted()
    return empty
  }
}
