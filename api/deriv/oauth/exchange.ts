import type { IncomingMessage, ServerResponse } from 'node:http'
import { exchange } from '../../../server/deriv-oauth'

export default function handler(req: IncomingMessage, res: ServerResponse) {
  req.url = '/api/deriv/oauth/exchange'
  return exchange(req,res,()=>{res.statusCode=404;res.end()})
}
