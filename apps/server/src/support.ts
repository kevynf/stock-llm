import { createHash } from 'node:crypto'
import { z } from 'zod'

export const paramsId = (params: unknown) => z.object({id:z.uuid()}).parse(params).id
export const query = z.string().trim().min(1)

export function problem(statusCode: number, message: string) {
  return Object.assign(new Error(message), { statusCode })
}

export function required<Result>(value: Result | undefined, message = '未找到记录'): Result {
  if (value === undefined) throw problem(404, message)
  return value
}

export function safeError(error: unknown) {
  return error instanceof Error && 'statusCode' in error ? error.message : '请求未完成，请检查服务配置与连接状态'
}

export function shanghaiDate(instant = new Date()) {
  return new Date(instant.valueOf() + 8 * 3600000).toISOString().slice(0, 10)
}

export function digest(value: unknown) {
  return createHash('sha256').update(JSON.stringify(value)).digest('hex')
}
