import { handleLearningContent, type DeepSeekEnvironment } from '../../server/learning-content.ts'

export function onRequest(context: { request: Request; env: DeepSeekEnvironment }): Promise<Response> {
  return handleLearningContent(context.request, context.env)
}
