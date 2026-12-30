import { z } from 'zod'
import type { MarketCache } from '../cache.js'
import { days, fetchUrl, gaps, marketDate, shanghai, shift, version, type PdfReader, type SdkQuery } from '../common.js'
import { DataError, type DataProvider, type Queries, type Result } from '../contracts.js'

type Notice = Result<'disclosures'>['items'][number]
type Document = {pages:string[];address:string;fetched_at:string}
const limit = 8*1024*1024

async function readBytes(response:Response,max:number) {
  if (!response.ok || !response.body || Number(response.headers.get('content-length')) > max) {
    await response.body?.cancel()
    throw new DataError(502,'巨潮公告文件不可用或超过读取上限')
  }
  const chunks:Buffer[] = []
  let length = 0
  const reader = response.body.getReader()
  while (true) {
    const {done,value} = await reader.read()
    if (done) break
    length += value.length
    if (length > max) {
      await reader.cancel()
      throw new DataError(413,'公告文件超过读取上限')
    }
    chunks.push(Buffer.from(value))
  }
  return Buffer.concat(chunks)
}

async function download(notice:Notice,signal:AbortSignal,parse:PdfReader):Promise<Document> {
  const params = new URL(notice.url).searchParams
  const announceId = params.get('announcementId')
  const announceTime = params.get('announcementTime')
  if (!announceId || !announceTime) throw new DataError(422,'巨潮公告链接缺少公告标识')
  const url = new URL('https://www.cninfo.com.cn/new/announcement/bulletin_detail')
  url.search = new URLSearchParams({announceId,announceTime,flag:'false'}).toString()
  const metadata = await readBytes(await fetchUrl(url,signal,{method:'POST'}),1024*1024)
  let file = new URL(JSON.parse(metadata.toString()).fileUrl)
  for (let hop=0;hop<4;hop++) {
    if (!['www.cninfo.com.cn','static.cninfo.com.cn'].includes(file.hostname) ||
      !['https:','http:'].includes(file.protocol) || file.username || file.password || file.port) break
    file.protocol = 'https:'
    const response = await fetchUrl(file,signal)
    const location = response.headers.get('location')
    if (response.status >= 300 && response.status < 400 && location) {
      await response.body?.cancel()
      file = new URL(location,file)
      continue
    }
    const pages = await parse(await readBytes(response,limit),signal)
    return {pages,address:file.href,fetched_at:new Date().toISOString()}
  }
  throw new DataError(502,'巨潮公告正文地址无法核实')
}

const directory = z.object({ stockList: z.array(z.object({ code:z.string(), orgId:z.string() })) })
const catalog = z.object({
  totalAnnouncement:z.number().int().min(0).max(20000),
  announcements:z.array(z.object({
    secCode:z.string(), announcementId:z.string().regex(/^\d+$/),
    announcementTime:z.number().int(), announcementTitle:z.string().trim().min(1),
  })).nullable(),
})

async function publicNotices(code:string,first:string,last:string,signal:AbortSignal) {
  const base = 'https://www.cninfo.com.cn/new/'
  const response = await fetchUrl(new URL('data/szse_stock.json',base),signal)
  const {stockList} = directory.parse(JSON.parse((await readBytes(response,limit)).toString()))
  const orgId = stockList.find(item => item.code === code)?.orgId
  if (!orgId) throw new DataError(502,'巨潮证券目录未找到该代码')
  const rows = new Map<string,Record<string,unknown>>()
  let total = 0
  for (let page=1;page===1 || rows.size<total;page++) {
    const body = new URLSearchParams({
      pageNum:String(page),pageSize:'30',column:'szse',tabName:'fulltext',stock:code+','+orgId,
      seDate:first+'~'+last,isHLtitle:'false',
    })
    const result = await fetchUrl(new URL('hisAnnouncement/query',base),signal,{method:'POST',body})
    const data = catalog.parse(JSON.parse((await readBytes(result,limit)).toString()))
    if (page>1 && data.totalAnnouncement!==total) throw new DataError(502,'巨潮公告目录在查询期间发生变化')
    total = data.totalAnnouncement
    const previous = rows.size
    for (const item of data.announcements ?? []) {
      const day = shanghai(new Date(item.announcementTime)).slice(0,10)
      if (item.secCode!==code || day<first || day>last) throw new DataError(502,'巨潮公告超出本次查询范围')
      const url = new URL('disclosure/detail',base)
      url.search = new URLSearchParams({stockCode:code,orgId,announcementId:item.announcementId,announcementTime:day}).toString()
      rows.set(item.announcementId,{代码:code,公告时间:day,公告标题:item.announcementTitle,公告链接:url.href})
    }
    if (rows.size>total || (rows.size<total && previous===rows.size)) throw new DataError(502,'巨潮公告分页不完整')
  }
  return [...rows.values()]
}

export function cninfoProvider(cache:MarketCache,query:SdkQuery,adapter:string,parse:PdfReader):DataProvider {
  function list(code:string,asOf:string,signal:AbortSignal) {
    return cache.serial(`disclosures:${code}`,signal,async () => {
      const dates = days(shift(asOf,-180),asOf)
      const stored = await cache.load<Record<string,Notice>>('disclosures',code,dates[0],asOf)
      const data = new Map(stored.map(entry => [entry.day,entry.payload]))
      const valid = new Map(stored.filter(entry => shanghai(new Date(entry.fetched_at)).slice(0,10) > entry.day ||
        Date.now()-Date.parse(entry.fetched_at) < 1800000).map(entry => [entry.day,true]))
      for (const group of gaps(dates,valid)) {
        const first=group[0], last=group.at(-1)!
        let source = '巨潮资讯 · '+adapter
        const rows = await query('notices',{symbol:code,start_date:first.replaceAll('-',''),end_date:last.replaceAll('-','')},signal)
          .catch(error => {
            signal.throwIfAborted()
            if (adapter !== 'AKShare') throw error
            source = '巨潮资讯'
            return publicNotices(code,first,last,signal)
          })
        for (const day of group) if (!data.has(day)) data.set(day,{})
        for (const row of rows) {
          if (!('公告标题' in row && '公告链接' in row && '公告时间' in row)) throw new DataError(502,'公告字段不完整')
          if (row.代码 != null && String(row.代码).padStart(6,'0') !== code) continue
          const published = marketDate(row.公告时间)
          const title = String(row.公告标题 ?? '').trim()
          const url = String(row.公告链接 ?? '').trim()
          const parsed = URL.parse(url)
          if (!published || published < first || published > last || !title || !parsed || !/^https?:$/.test(parsed.protocol)) continue
          const hash = version([code,parsed.searchParams.get('announcementId') || url,title,published])
          data.get(published)![hash] = {title,url,published_at:published,source,version:hash}
        }
        await cache.save(code,group.map(day => ({namespace:'disclosures',day,payload:data.get(day)})))
      }
      return {code,items:dates.reverse().flatMap(day => Object.values(data.get(day)!))}
    })
  }
  async function page({code,as_of,version,page}:Queries['disclosure-page'],signal:AbortSignal) {
    const notice = (await list(code,as_of,signal)).items.find(item => item.version === version && item.published_at <= as_of)
    if (!notice) throw new DataError(422,'公告不在当前证券及研究日期范围内')
    const day = notice.published_at
    const document = await cache.serial(`notice:${version}`,signal,async () => {
      const [entry] = await cache.load<Document>('notice_pdf',version,day,day)
      if (entry) return entry.payload
      const payload = await download(notice,signal,parse)
      await cache.save(version,[{namespace:'notice_pdf',day,version,payload}])
      return payload
    })
    const index = Number(page)
    if (!Number.isInteger(index) || index<1 || index>document.pages.length) throw new DataError(422,`页码超出范围，原文共 ${document.pages.length} 页`)
    return {...notice,code,page:index,pages:document.pages.length,text:document.pages[index-1].slice(0,10000),
      url:document.address,fetched_at:document.fetched_at}
  }
  return {id:'巨潮资讯',handlers:{
    disclosures:({code,as_of},signal) => list(code,as_of,signal),
    'disclosure-page':page,
  }}
}
