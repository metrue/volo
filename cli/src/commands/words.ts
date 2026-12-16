// Splits a harness command into its words the way a shell would, without running one: quotes group words, and
// nothing is expanded.
export function words(command: string): string[] {
  const out: string[] = []
  let word: string | undefined
  for (let i = 0; i < command.length; i++) {
    const c = command[i]
    if (/\s/.test(c)) {
      if (word !== undefined) out.push(word)
      word = undefined
    } else if (c === "'" || c === '"') {
      const end = closing(command, i)
      const quoted = command.slice(i + 1, end)
      word = (word ?? '') + (c === "'" ? quoted : quoted.replace(/\\(["\\$`])/g, '$1'))
      i = end
    } else {
      if (c === '\\' && i + 1 < command.length) i++
      word = (word ?? '') + command[i]
    }
  }
  if (word !== undefined) out.push(word)
  return out
}

function closing(command: string, open: number): number {
  const quote = command[open]
  for (let i = open + 1; i < command.length; i++) {
    if (command[i] === quote) return i
    if (quote === '"' && command[i] === '\\') i++
  }
  throw new Error(`The harness command has an unclosed ${quote}`)
}
