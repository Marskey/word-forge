import { handleLookup, type LookupEnvironment } from '../../server/lookup.ts'

export function onRequest(context: { request: Request; env: LookupEnvironment }): Promise<Response> {
  return handleLookup(context.request, fetch, context.env)
}
