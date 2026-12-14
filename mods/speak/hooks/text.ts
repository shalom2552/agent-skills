const FENCE = /^\s*(```|~~~)/
const RULE = /^\s*([-*_]\s*){3,}$/
const TABLE_RULE = /^\s*\|?\s*:?-{2,}:?\s*(\|\s*:?-{2,}:?\s*)*\|?\s*$/
const ENDS = /[.!?:;,]$/
const BREAK = /(?<=[.!?])\s+(?=["'(]?[A-Z0-9])/

function inline(line: string): string {
  return line
    .replace(/!\[([^\]]*)\]\([^)]*\)/g, '$1')
    .replace(/\[([^\]]+)\]\([^)]*\)/g, '$1')
    .replace(/https?:\/\/\S+/g, 'link')
    .replace(/<\/?[a-zA-Z][^>]*>/g, '')
    .replace(/`+/g, '')
    .replace(/\*+|~~/g, '')
    .replace(/(?<![A-Za-z0-9])_+|_+(?![A-Za-z0-9])/g, '')
    .replace(/\s+/g, ' ')
    .trim()
}

function block(line: string): string {
  if (RULE.test(line) || TABLE_RULE.test(line)) return ''
  const bare = line
    .replace(/^\s*(>\s*)+/, '')
    .replace(/^\s*#{1,6}\s+/, '')
    .replace(/^\s*([-*+•]|\d+[.)])\s+(\[[ xX]\]\s+)?/, '')
  if (!/^\s*\|.*\|\s*$/.test(bare)) return inline(bare)
  return bare
    .split('|')
    .map(inline)
    .filter(cell => cell !== '')
    .join(', ')
}

export function spoken(text: string): string {
  const lines: string[] = []
  let isCode = false
  for (const raw of text.split('\n')) {
    if (FENCE.test(raw)) {
      if (!isCode) lines.push('Code block.')
      isCode = !isCode
      continue
    }
    if (isCode) continue
    const line = block(raw)
    if (!/[\p{L}\p{N}]/u.test(line)) continue
    lines.push(...(ENDS.test(line) ? line : `${line}.`).split(BREAK))
  }
  return lines.join('\n')
}
