import type { ReviewEvent, ReviewInput, Snapshot, StudyCard, Word, WordDraft } from './models'

export type ReviewCard = { card: StudyCard; word: Word }

export interface LibraryRepository {
  snapshot(): Promise<Snapshot>
  saveWord(input: WordDraft, id?: string, expectedUpdatedAt?: string): Promise<Word>
  archiveWord(id: string, archived: boolean): Promise<void>
  deleteWord(id: string): Promise<void>
  review(input: ReviewInput, item?: ReviewCard): Promise<ReviewEvent>
  importSnapshot(value: Snapshot): Promise<{ added: number; skipped: number; events: number }>
}
