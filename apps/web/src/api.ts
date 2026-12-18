const token = window.__STOCKLLM_TOKEN__
delete window.__STOCKLLM_TOKEN__

function apiUrl(path:string) {
  const url = new URL(path,window.location.origin)
  if (url.origin !== window.location.origin || !url.pathname.startsWith('/api/v1/')) {
    throw new Error('无效的工作台接口地址')
  }
  return url
}

export function eventUrl(path:string) {
  const url = apiUrl(path)
  if (token) url.searchParams.set('desktop_token',token)
  return url.toString()
}

const errors:Record<number,string> = {
  400:'请求内容有误，请检查后重试。',
  401:'身份验证失败，请检查应用令牌。',
  403:'当前操作没有权限。',
  404:'没有找到请求的内容。',
  409:'当前请求与已有内容冲突。',
  422:'输入内容有误，请检查后重试。',
  429:'请求过于频繁，请稍后再试。',
  500:'服务暂时出错，请稍后重试。',
  502:'服务暂时不可用，请稍后重试。',
  503:'服务暂时不可用，请稍后重试。',
  504:'服务响应超时，请稍后重试。',
}

export async function request<Result>(path:string, init:RequestInit = {}, timeoutMs = 30_000):Promise<Result> {
  const url = apiUrl(path)
  const headers = new Headers(init.headers)
  if (init.body && !(init.body instanceof FormData) && !headers.has('Content-Type')) headers.set('Content-Type','application/json')
  if (token) headers.set('X-StockLLM-Token',token)
  const timeout = AbortSignal.timeout(timeoutMs)
  const signal = init.signal ? AbortSignal.any([init.signal,timeout]) : timeout
  let response:Response
  try {
    response = await fetch(url,{...init,headers,signal,redirect:'error'})
  } catch (error) {
    if (init.signal?.aborted) throw error
    if (timeout.aborted) throw new Error('本地服务响应超时，请重试。')
    throw new Error('无法连接到本地服务，请确认服务已启动。')
  }
  if (!response.ok) {
    const payload = await response.json().catch(() => null)
    const detail = typeof payload?.detail === 'string' ? payload.detail.trim() : ''
    if (detail && /[\u3400-\u9fff]/u.test(detail)) throw new Error(detail)
    throw new Error(errors[response.status] ?? `请求失败（${response.status}）`)
  }
  if (response.status === 204) return undefined as Result
  return response.json()
}
