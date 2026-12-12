import type { Connect, Plugin } from 'vite'

export const exchange: Connect.NextHandleFunction = async (req,res,next) => {
  if (req.url !== '/api/deriv/oauth/exchange') return next()
  res.setHeader('Cache-Control','no-store')
  res.setHeader('Content-Type','application/json')
  const send = (status:number, body:unknown) => { res.statusCode=status; res.end(JSON.stringify(body)) }
  try {
    const site = req.headers['sec-fetch-site']
    if (req.method !== 'POST' || (site && site !== 'same-origin') || req.headers['x-fxtra-oauth'] !== '1' || req.headers['content-type']?.split(';')[0] !== 'application/x-www-form-urlencoded') return send(403,{})
    const parsed = (req as typeof req & {body?:unknown}).body
    let form: URLSearchParams
    if (parsed && typeof parsed === 'object' && !Buffer.isBuffer(parsed)) {
      form = new URLSearchParams(Object.entries(parsed).filter((entry): entry is [string,string]=>typeof entry[1]==='string'))
    } else {
      let body = typeof parsed === 'string' || Buffer.isBuffer(parsed) ? parsed.toString() : ''
      if (!body) for await (const chunk of req) {
        body += chunk.toString()
        if (body.length > 8192) return send(413,{})
      }
      form = new URLSearchParams(body)
    }
    const client = form.get('client_id') ?? '', verifier = form.get('code_verifier') ?? '', code = form.get('code') ?? ''
    const origin = new URL(form.get('redirect_uri') ?? '')
    const redirect = `${origin.origin}/oauth/deriv/callback`
    if (redirect !== origin.href || origin.host !== req.headers.host || (origin.protocol !== 'https:' && !['localhost','127.0.0.1'].includes(origin.hostname))) return send(400,{error:'redirect'})
    if (!client || !code || !/^[A-Za-z0-9_-]{43}$/.test(verifier)) return send(400,{})
    const reply = await fetch('https://auth.deriv.com/oauth2/token', {
      method:'POST', redirect:'error', signal:AbortSignal.timeout(12000),
      body:new URLSearchParams({grant_type:'authorization_code',client_id:client,code,code_verifier:verifier,redirect_uri:redirect}),
    })
    if (!reply.ok) {
      const error = (await reply.json().catch(()=>null))?.error
      return send(502,{error:['invalid_grant','invalid_client','invalid_scope','invalid_request'].includes(error) ? error : 'upstream'})
    }
    const result = await reply.json()
    if (typeof result.access_token !== 'string' || !result.access_token) return send(502,{})
    send(200,{access_token:result.access_token})
  } catch { send(502,{}) }
}
export const derivOAuth = ():Plugin => ({name:'deriv-oauth',configureServer(server){server.middlewares.use(exchange)},configurePreviewServer(server){server.middlewares.use(exchange)}})
