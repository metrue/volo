import { utf8Bytes } from './limits.js'

// A file's name as an agent's folder will have it: no folders, no control characters or broken characters, no leading
// dots, at most 200 bytes (Linux allows 255), and not empty.
export function fileName(name: string, n: number): string {
  const chars = [...name.split(/[\\/]/).pop()!.normalize('NFC').replace(/[\u0000-\u001f\u007f]|[\uD800-\uDFFF]/gu, '')]
  let kept = '', bytes = 0
  for (let i = chars.length - 1; i >= 0 && (bytes += utf8Bytes(chars[i])) <= 200; i--) kept = chars[i] + kept
  return kept.replace(/^\.+/, '') || `file-${n + 1}`
}

// The type is the name's, never what the sender claims: it decides what a browser may show inline.
const TYPES: Record<string, string> = { png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg', gif: 'image/gif', webp: 'image/webp',
  txt: 'text/plain', log: 'text/plain', md: 'text/markdown', csv: 'text/csv', json: 'application/json', pdf: 'application/pdf' }
export const fileType = (name: string) => TYPES[/\.([^.]+)$/.exec(name)?.[1].toLowerCase() ?? ''] ?? 'application/octet-stream'
