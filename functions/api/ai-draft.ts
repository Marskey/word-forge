import { handleAiDraft, type DraftEnvironment } from '../../server/ai-draft.ts'

export function onRequest(context: { request: Request; env: DraftEnvironment }) {
  return handleAiDraft(context.request, context.env)
}
