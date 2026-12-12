import { check } from '../core/model'

const key = 'fxtra.deriv.oauth'
const path = '/oauth/deriv/callback'
const random = () => encode(crypto.getRandomValues(new Uint8Array(32)))
const encode = (data:Uint8Array) => btoa(String.fromCharCode(...data)).replace(/\+/g,'-').replace(/\//g,'_').replace(/=+$/,'')
export const redirectUri = () => `${location.origin}${path}`

export async function beginOAuth(clientId:string) {
  check(window.top === window.self, 'Open the preview in a separate tab before signing in.')
  check(crypto.subtle, 'OAuth requires HTTPS or localhost.')
  const verifier = random(), state = random()
  const challenge = encode(new Uint8Array(await crypto.subtle.digest('SHA-256',new TextEncoder().encode(verifier))))
  sessionStorage.setItem(key,JSON.stringify({verifier,state,clientId,started:Date.now()}))
  const query = new URLSearchParams({client_id:clientId,redirect_uri:redirectUri(),scope:'trade',response_type:'code',state,code_challenge:challenge,code_challenge_method:'S256'})
  location.assign(`https://auth.deriv.com/oauth2/auth?${query}`)
}

export async function completeOAuth() {
  if (location.pathname !== path) return
  const query = new URLSearchParams(location.search)
  history.replaceState(null,'','/')
  const saved = sessionStorage.getItem(key)
  sessionStorage.removeItem(key)
  const attempt = saved ? JSON.parse(saved) : null
  check(attempt && query.get('state') === attempt.state && Date.now()-attempt.started < 900_000,'Deriv sign-in could not be verified. Start again in this tab.')
  const code = query.get('code')
  check(!query.has('error') && code,'Deriv sign-in was not completed.')
  const response = await fetch('/api/deriv/oauth/exchange', {
    method:'POST',credentials:'same-origin',redirect:'error',cache:'no-store',signal:AbortSignal.timeout(15000),
    headers:{'X-FxTra-OAuth':'1'},
    body:new URLSearchParams({code,client_id:attempt.clientId,code_verifier:attempt.verifier,redirect_uri:redirectUri()}),
  })
  if (!response.ok) {
    const error = (await response.json().catch(()=>null))?.error
    const reason = error === 'invalid_client' ? 'Deriv rejected the OAuth app ID.' :
      error === 'invalid_grant' ? 'Deriv rejected the authorization code. Start a fresh sign-in and confirm the exact redirect URL.' :
      error === 'redirect' ? 'FxTra could not verify the redirect URL. Start sign-in from the main website.' :
      error === 'invalid_scope' ? 'Enable the trade scope in your Deriv OAuth app.' :
      `Token exchange failed (HTTP ${response.status}). Start a fresh sign-in.`
    throw new Error(reason)
  }
  const result = await response.json()
  check(typeof result.access_token === 'string' && result.access_token,'Missing Deriv access token.')
  return result.access_token as string
}
