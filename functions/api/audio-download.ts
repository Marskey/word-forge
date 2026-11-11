import { handleApi, type ApiEnvironment } from '../../server/api.ts'

export function onRequest(context: { request: Request; env: ApiEnvironment }): Promise<Response> {
  return handleApi(context.request, context.env)
}
