export function symbols(text: string): string[] {
  const seen = new Set<string>()
  for (const match of text.matchAll(/(?<!\d|\d\.)\d{6}(?!\d|\.\d)/g)) {
    const code = match[0]
    const before = text.slice(Math.max(0,match.index-16),match.index)
    const after = text.slice(match.index+6,match.index+22)
    const exchange = /(?:^|[^a-z])(?:sh|sz|bj)\.?\s*$/i.test(before) || /^\s*\.?(?:sh|sz|bj)\b/i.test(after)
    const marked = /代码\s*[是为:：]?\s*$/.test(before)
    if (!exchange && !marked) {
      if (/^(?:19|20)\d{2}(?:0[1-9]|1[0-2])$/.test(code)) continue
      if (/^\s*(?:[万亿]?[元手]|[万亿]?股(?!价|票|东|本|份|息|权)|[%％])/.test(after)) continue
    }
    seen.add(code)
  }
  return [...seen]
}
