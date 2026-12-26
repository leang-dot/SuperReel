// Loaded with `node --import` before every QA script. The local API needs a secret
// token; this fixes one for the run, hands it to the app and to the browser UI
// through the environment, and adds it to every fetch the script makes.
const token = process.env.SUPERREEL_API_TOKEN || 'qa-token-for-isolated-runs-only'
process.env.SUPERREEL_API_TOKEN = token
process.env.VITE_SUPERREEL_API_TOKEN = token

const API = /^http:\/\/(127\.0\.0\.1|localhost):4310\//
const plainFetch = globalThis.fetch

globalThis.fetch = (input, init = {}) => {
  const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url
  if (!API.test(url)) return plainFetch(input, init)
  const headers = new Headers(init.headers || (input instanceof Request ? input.headers : undefined))
  if (!headers.has('X-SuperReel-Token')) headers.set('X-SuperReel-Token', token)
  return plainFetch(input, { ...init, headers })
}

/** For checks that need to call the API the way an outsider would. */
globalThis.fetchWithoutToken = plainFetch
