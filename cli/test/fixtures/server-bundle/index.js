// Stands in for the bundled server: GET /agents for the owner token, a Durable Object counter at /count to show
// persistence, the URL a request arrives with at /url, and its HTTP setting at /http.
export class Counter {
  constructor(state) { this.storage = state.storage }
  async fetch() {
    const n = ((await this.storage.get('n')) ?? 0) + 1
    await this.storage.put('n', n)
    return new Response(String(n))
  }
}

export default {
  fetch(req, env) {
    const { pathname } = new URL(req.url)
    if (pathname === '/agents') {
      return req.headers.get('Authorization') === `Bearer ${env.OWNER_TOKEN}`
        ? Response.json([]) : Response.json({ error: 'unauthorized' }, { status: 401 })
    }
    if (pathname === '/count') return env.COUNTER.get(env.COUNTER.idFromName('one')).fetch(req)
    if (pathname === '/url') return new Response(req.url)
    if (pathname === '/http') return new Response(String(env.HTTP))
    return Response.json({ error: 'not found' }, { status: 404 })
  },
}
