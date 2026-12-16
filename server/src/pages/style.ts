// The look of volo.science, shared by the chat, an agent's page and the sign-in page: ink on paper, with the cinnabar
// seal. IBM Plex Sans is used when installed; the pages load nothing from elsewhere, so they fall back to the system font.
const BASE_STYLE = `
:root{color-scheme:light dark;--bg:#faf8f3;--fg:#2b2825;--muted:#78716a;--line:#e2dbcf;--card:#f1ede4;--raised:#fffdf9;--you:#e9e2d5;--side:#f4f0e8;
--brand:#c0362c;--run:#b7791f;--ok:#4f8a5b;--off:#b3aca2;--danger:#b3261e;
--sans:'IBM Plex Sans',system-ui,-apple-system,'Segoe UI','PingFang SC',sans-serif;--mono:ui-monospace,'SF Mono',Menlo,Consolas,monospace}
@media(prefers-color-scheme:dark){:root{--bg:#1c1a17;--fg:#e8e2d6;--muted:#a8a196;--line:#3a3530;--card:#2e2a25;--raised:#24211d;--you:#332f29;--side:#201e1a;
--brand:#e0614f;--run:#e0a23c;--ok:#7fb88a;--off:#6a635a;--danger:#ff7a6e}}
*{box-sizing:border-box}
[hidden]{display:none!important}
:focus-visible{outline:1.5px solid var(--brand);outline-offset:2px}
::selection{background:#f6dc9a;color:#2b2825}
@media(prefers-reduced-motion:reduce){*{animation:none!important;transition:none!important}}
html{-webkit-text-size-adjust:100%}
body{margin:0;background:var(--bg);color:var(--fg);font:400 16px/1.55 var(--sans)}
b,strong,th{font-weight:600}
textarea,button{font:inherit;color:inherit}
button{padding:0;background:none;border:0;cursor:pointer;-webkit-tap-highlight-color:transparent}
code{padding:.1em .35em;font:.875em var(--mono);background:var(--card);border-radius:.3em}
.seal{display:inline-block;padding:.05em .38em .1em;border-radius:.12em;background:#c0362c;color:#faf8f3;font-weight:600;line-height:1.3}
.bar{display:flex;align-items:center;gap:.75rem;min-height:3.75rem;padding:.5rem 1rem;padding-top:max(.5rem,env(safe-area-inset-top))}
.title{margin:0;font-size:1rem;font-weight:600;line-height:1.3;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
@keyframes pulse{50%{opacity:.3}}
#scroll{display:flex;flex-direction:column;flex:1;overflow-y:auto;overscroll-behavior:contain;padding:1.25rem 1rem;
-webkit-mask-image:linear-gradient(transparent,#000 1.25rem,#000 calc(100% - .75rem),transparent);mask-image:linear-gradient(transparent,#000 1.25rem,#000 calc(100% - .75rem),transparent)}
.conversation{width:100%;max-width:44rem;margin:0 auto;padding:0;list-style:none}
.conversation>li{display:flex;flex-direction:column;margin:0 0 1.75rem}
.conversation>li.line{flex-direction:row;align-items:center;gap:.75rem;font-size:.75rem;color:var(--muted)}
.conversation>li.line::before,.conversation>li.line::after{content:'';flex:1;border-top:1px solid var(--line)}
.you{align-self:flex-end;max-width:85%;padding:.55rem .9rem;background:var(--you);border-radius:1.1rem;white-space:pre-wrap;overflow-wrap:anywhere}
.files{align-self:flex-end;display:flex;flex-wrap:wrap;justify-content:flex-end;align-items:flex-start;gap:.4rem;max-width:85%;margin-top:.35rem}
.file{display:flex;align-items:baseline;gap:.45rem;max-width:100%;padding:.45rem .8rem;background:var(--you);border-radius:.9rem;font-size:.875rem;color:inherit;text-decoration:none}
.file .name{overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.file .size{flex:none;font-size:.75rem;color:var(--muted)}
.file.image{padding:0;background:none}
.file img{display:block;max-width:min(16rem,100%);max-height:16rem;border-radius:.9rem}
.meta{align-self:flex-end;margin:.3rem .4rem 0;font-size:.75rem;color:var(--muted)}
.answer{min-width:0;margin-top:1rem}
.steps{margin-top:.4rem}
.steps>summary{display:flex;align-items:center;gap:.5rem;width:fit-content;max-width:100%;padding:.15rem 0;font-size:.9375rem;color:var(--muted);list-style:none;cursor:pointer}
.steps>summary:hover{color:var(--fg)}
.steps>summary::-webkit-details-marker{display:none}
.steps>summary::after{content:'';width:.4rem;height:.4rem;flex:none;margin-left:.15rem;border:solid currentColor;border-width:0 1.5px 1.5px 0;transform:rotate(-45deg);transition:transform .15s}
.steps[open]>summary::after{transform:rotate(45deg)}
.steps.working>summary::before{content:'';width:.45rem;height:.45rem;flex:none;border-radius:50%;background:var(--run);animation:pulse 1.4s infinite}
.steps>summary span{overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.log{margin-top:.4rem;padding:.6rem .8rem;max-height:40vh;overflow:auto;font:.8125rem/1.6 var(--mono);color:var(--muted);background:var(--card);border-radius:.5rem;white-space:pre-wrap;overflow-wrap:anywhere}
.md{margin-top:.5rem;overflow-wrap:anywhere}
.md>*{margin:0 0 .7rem}
.md>:last-child{margin-bottom:0}
.md ul,.md ol{padding-left:1.3rem}
.md li{margin:.15rem 0}
.md h4{font-size:1rem;font-weight:600}
.md pre{padding:.75rem .9rem;overflow-x:auto;font:.8125rem/1.5 var(--mono);background:var(--card);border-radius:.6rem}
.md table{display:block;overflow-x:auto;border-collapse:collapse;font-size:.9375rem;overflow-wrap:normal}
.md th,.md td{padding:.35rem .75rem;border-bottom:1px solid var(--line);text-align:left;vertical-align:top}
.md blockquote{padding-left:.8rem;border-left:2px solid var(--line);color:var(--muted)}
.md a{color:inherit;text-decoration-thickness:.5px;text-underline-offset:2px}
.md a:hover{color:var(--brand)}
.state{margin-top:.4rem;font-size:.875rem;color:var(--muted)}
.state.failed{color:var(--danger)}
.composer{position:relative;padding:.5rem 1rem;padding-bottom:max(.75rem,env(safe-area-inset-bottom))}
.box{max-width:44rem;margin:0 auto;padding:.8rem .6rem .6rem;background:var(--raised);border:1px solid var(--line);border-radius:1.75rem;box-shadow:0 4px 18px rgba(43,40,37,.07)}
.box:focus-within{border-color:var(--off)}
.box.drop{border-color:var(--brand)}
.chips{display:flex;flex-wrap:wrap;gap:.4rem;margin:0 0 .6rem;padding:0 .2rem;list-style:none}
.chip{display:flex;align-items:center;gap:.4rem;max-width:15rem;padding:.25rem .25rem .25rem .55rem;font-size:.8125rem;background:var(--card);border-radius:.6rem}
.chip img{width:2rem;height:2rem;flex:none;margin-left:-.3rem;object-fit:cover;border-radius:.4rem}
.chip .name{overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.chip .remove{width:1.5rem;height:1.5rem;flex:none;border-radius:50%;color:var(--muted);font-size:1rem;line-height:1}
.chip .remove:hover{color:var(--fg)}
.attach{display:grid;place-items:center;width:2.25rem;height:2.25rem;flex:none;border-radius:50%;color:var(--muted)}
.attach:hover{color:var(--fg);background:var(--card)}
.attach svg{width:1.2rem;height:1.2rem}
.box textarea{display:block;width:100%;max-height:40vh;padding:0 .5rem;border:0;background:none;resize:none;outline:0}
textarea::placeholder{color:var(--muted);opacity:1}
.tools{display:flex;align-items:center;gap:.5rem;margin-top:.7rem}
.pill{min-width:0;height:2.25rem;padding:0 .9rem;font-size:.875rem;line-height:2.25rem;color:var(--muted);white-space:nowrap;overflow:hidden;text-overflow:ellipsis;background:var(--card);border-radius:1.125rem}
.send{display:grid;place-items:center;width:2.5rem;height:2.5rem;flex:none;margin-left:auto;border-radius:50%;color:var(--bg);background:var(--fg)}
.send:disabled{color:var(--muted);background:var(--card);cursor:default}
.send svg{width:1.1rem;height:1.1rem}
.error{max-width:44rem;margin:.35rem auto 0;font-size:.8125rem;color:var(--danger)}
.error:empty{display:none}
@media(min-width:900px){#scroll{padding:1.5rem 2rem}.composer{padding:.5rem 2rem 1.25rem}}
`


export const escapeHtml = (s: string) =>
  s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&#39;')

// The send button's arrow, drawn inline: the pages load nothing.
export const SEND_ICON = '<svg viewBox="0 0 20 20" aria-hidden="true"><path d="M10 16V4M4.5 9.5 10 4l5.5 5.5" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/></svg>'

// The button that adds files to a message, a plus as in the Claude app.
export const ATTACH_ICON = '<svg viewBox="0 0 20 20" aria-hidden="true"><path d="M10 4v12M4 10h12" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"/></svg>'
export const CHIPS = '<ul id="chips" class="chips" hidden></ul>'
export const ABOUT = '<span id="about" class="pill" hidden></span>'
export const ATTACH = `<button id="attach" class="attach" type="button" aria-label="Add files">${ATTACH_ICON}</button><input id="picker" type="file" multiple hidden>`

// Every page's <head>, with the page's own style after the shared one.
export const head = (title: string, style: string) => `<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1,viewport-fit=cover">
<meta name="theme-color" content="#faf8f3" media="(prefers-color-scheme: light)">
<meta name="theme-color" content="#1c1a17" media="(prefers-color-scheme: dark)">
<title>${title}</title>
<style>${BASE_STYLE}${style}</style>
</head>`
