import type { ReviewEvent, ReviewInput, Snapshot, Word, WordDraft } from './models'

export interface LibraryRepository {
  snapshot(): Promise<Snapshot>
  saveWord(input: WordDraft, id?: string, expectedUpdatedAt?: string): Promise<Word>
  archiveWord(id: string, archived: boolean): Promise<void>
  deleteWord(id: string): Promise<void>
  review(input: ReviewInput): Promise<ReviewEvent>
  importSnapshot(value: Snapshot): Promise<{ added: number; skipped: number; events: number }>
}
