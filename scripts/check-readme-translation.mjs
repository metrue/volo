// Fails when README.zh-CN.md no longer matches README.md: the heading levels in order, every code block as it is,
// every diagram's line count (its labels are translated), and each section's inline code, in any order (a translation
// may reorder a sentence). A README change has to update the translation in the same PR.
import { readFileSync } from 'node:fs'
import { lexer, walkTokens } from 'marked'

function skeleton(file) {
  const items = [], inline = []
  const section = () => { if (inline.length) items.push(`inline code ${JSON.stringify(inline.splice(0).sort())}`) }
  walkTokens(lexer(readFileSync(new URL(`../${file}`, import.meta.url), 'utf8')), (t) => {
    if (t.type === 'heading') { section(); items.push(`h${t.depth}`) }
    if (t.type === 'code') items.push(t.lang === 'mermaid' ? `mermaid, ${t.text.split('\n').length} lines` : `code ${t.lang}: ${t.text}`)
    if (t.type === 'codespan') inline.push(t.text)
  })
  section()
  return items
}

const expected = skeleton('README.md'), found = skeleton('README.zh-CN.md')
for (let i = 0; i < Math.max(found.length, expected.length); i++) {
  if (found[i] === expected[i]) continue
  console.error(`README.zh-CN.md no longer matches README.md at item ${i + 1}: ${JSON.stringify(found[i] ?? 'nothing')} ` +
    `instead of ${JSON.stringify(expected[i] ?? 'nothing')}. Bring the translation up to date.`)
  process.exit(1)
}
