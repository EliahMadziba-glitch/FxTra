import type { Connect, Plugin } from 'vite'

export const exchange: Connect.NextHandleFunction = async (req,res,next) => {
  if (req.url !== '/api/deriv/oauth/exchange') return next()
  res.setHeader('Cache-Control','no-store')
  res.setHeader('Content-Type','application/json')
  const send = (status:number, body:unknown) => { res.statusCode=status; res.end(JSON.stringify(body)) }
  try {
    if (req.method !== 'POST' || req.headers['sec-fetch-site'] !== 'same-origin' || req.headers['content-type'] !== 'application/x-www-form-urlencoded') return send(403,{})
    const origin = new URL(req.headers.origin ?? '')
    let body = ''
    for await (const chunk of req) {
      body += chunk.toString()
      if (body.length > 8192) return send(413,{})
    }
    const form = new URLSearchParams(body)
    const client = form.get('client_id') ?? '', verifier = form.get('code_verifier') ?? '', code = form.get('code') ?? ''
    const redirect = `${origin.origin}/oauth/deriv/callback`
    if (!client || !code || !/^[A-Za-z0-9_-]{43}$/.test(verifier)) return send(400,{})
    const reply = await fetch('https://auth.deriv.com/oauth2/token', {
      method:'POST', redirect:'error', signal:AbortSignal.timeout(12000),
      body:new URLSearchParams({grant_type:'authorization_code',client_id:client,code,code_verifier:verifier,redirect_uri:redirect}),
    })
    if (!reply.ok) return send(502,{})
    const result = await reply.json()
    if (typeof result.access_token !== 'string' || !result.access_token) return send(502,{})
    send(200,{access_token:result.access_token})
  } catch { send(502,{}) }
}
export const derivOAuth = ():Plugin => ({name:'deriv-oauth',configureServer(server){server.middlewares.use(exchange)},configurePreviewServer(server){server.middlewares.use(exchange)}})
