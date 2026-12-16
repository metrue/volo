// Fails when the Chinese docs no longer match the English ones, README.zh-CN.md against README.md and each file of
// docs/zh-CN/ against its namesake in docs/: the heading levels in order, every code block as it is, every diagram's
// line count (its labels are translated), and each section's inline code, in any order (a translation may reorder a
// sentence). A change to the docs has to update the translation in the same PR.
import { existsSync, readdirSync, readFileSync } from 'node:fs'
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

const docs = (folder) => readdirSync(new URL(`../${folder}`, import.meta.url)).filter((f) => f.endsWith('.md')).sort()
const pairs = [['README.md', 'README.zh-CN.md'], ...docs('docs').map((f) => [`docs/${f}`, `docs/zh-CN/${f}`])]
const extra = docs('docs/zh-CN').find((f) => !existsSync(new URL(`../docs/${f}`, import.meta.url)))
if (extra) { console.error(`docs/zh-CN/${extra} translates a file docs/ no longer has.`); process.exit(1) }
for (const [original, translation] of pairs) {
  if (!existsSync(new URL(`../${translation}`, import.meta.url))) { console.error(`${original} has no translation: ${translation} is missing.`); process.exit(1) }
  const expected = skeleton(original), found = skeleton(translation)
  for (let i = 0; i < Math.max(found.length, expected.length); i++) {
    if (found[i] === expected[i]) continue
    console.error(`${translation} no longer matches ${original} at item ${i + 1}: ${JSON.stringify(found[i] ?? 'nothing')} ` +
      `instead of ${JSON.stringify(expected[i] ?? 'nothing')}. Bring the translation up to date.`)
    process.exit(1)
  }
}
