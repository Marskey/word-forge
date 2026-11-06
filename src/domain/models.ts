import type { WordEnrichment, WordSense } from './content'

export const cardTypes = ['recognition', 'spelling', 'listening'] as const
export type CardType = typeof cardTypes[number]
export type Rating = 1 | 2 | 3 | 4
export type CardStage = 'new' | 'learning' | 'review' | 'relearning'

export interface Word {
  id: string
  lemma: string
  meaningZh: string
  definition: string
  exampleText: string
  exampleTranslation: string
  phonetic: string
  tags: string[]
  contentSource: 'user' | 'dictionary' | 'ai' | 'mixed'
  enrichment?: WordEnrichment
  partOfSpeech?: string
  senses?: WordSense[]
  createdAt: string
  updatedAt: string
  archivedAt: string | null
}

export type WordDraft = Pick<Word, 'lemma' | 'meaningZh' | 'definition' | 'exampleText' | 'exampleTranslation' | 'phonetic' | 'tags' | 'enrichment' | 'partOfSpeech' | 'senses'>

// Opaque JSON from the scheduler. Only the FSRS adapter interprets its contents.
export type SchedulerState = Record<string, unknown>

export interface StudyCard {
  id: string
  wordId: string
  cardType: CardType
  fsrsState: SchedulerState
  stage: CardStage
  dueAt: string
  lastReviewAt: string | null
  reviewCount: number
  createdAt: string
  updatedAt: string
  version: number
}

export interface ReviewEvent {
  id: string
  cardId: string
  reviewedAt: string
  mode: CardType
  isCorrect: boolean | null
  rating: Rating
  responseMs: number
  answerText: string | null
  schedulerVersion: string
  schedulerLog: Record<string, unknown>
  createdAt: string
}

export interface ReviewInput {
  id: string
  cardId: string
  expectedVersion: number
  reviewedAt: string
  isCorrect: boolean | null
  rating: Rating
  responseMs: number
  answerText: string | null
}

export interface Snapshot {
  words: Word[]
  cards: StudyCard[]
  events: ReviewEvent[]
}

export const modeLabels: Record<CardType, string> = {
  recognition: '词义识别', spelling: '拼写训练', listening: '听写训练',
}

export const stageLabels: Record<CardStage, string> = {
  new: '新卡片', learning: '学习中', review: '复习中', relearning: '重新学习',
}
