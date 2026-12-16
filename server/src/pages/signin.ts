import { head } from './style'

const HOW = `<p class="lead">To open your agents here, run <code>volo chat</code> on a machine logged in to this server. It prints a link that signs this browser in.</p>`

// The server's front door for a browser that is not signed in: the way to a sign-in link from the CLI, unless an
// extension has its own way in, with its own look.
export const signinPage = ({ style = '', body = HOW } = {}) => `<!doctype html>
<html lang="en">
${head('volo', `main{max-width:26rem;margin:0 auto;padding:18vh 1.5rem 3rem}
h1{margin:0 0 1.5rem;font-size:1.5rem}
.lead{font-size:1.125rem}${style}`)}
<body>
<main>
<h1><span class="seal">volo</span></h1>
${body}
</main>
</body>
</html>
`
