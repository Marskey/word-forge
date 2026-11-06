-- Phase 2 database foundation. Not connected to the Phase 1 browser app.
-- Supabase supplies auth.users, auth.uid(), anon and authenticated roles.
begin;

create table public.words (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null default auth.uid() references auth.users(id) on delete cascade,
  lemma text not null check (length(lemma) between 1 and 100),
  meaning_zh text not null check (length(btrim(meaning_zh)) between 1 and 500),
  definition text not null default '' check (length(definition) <= 1000),
  example_text text not null default '' check (length(example_text) <= 2000),
  example_translation text not null default '' check (length(example_translation) <= 2000),
  phonetic text not null default '' check (length(phonetic) <= 200),
  -- Only user-authored content in this baseline. Licensed dictionary content
  -- and its paired recording require a later, explicit licensing design.
  content_source text not null default 'user' check (content_source = 'user'),
  audio_source text not null default 'browser-tts' check (audio_source = 'browser-tts'),
  tags text[] not null default '{}' check (cardinality(tags) <= 10),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  archived_at timestamptz,
  constraint words_normalized_lemma check (lemma = lower(regexp_replace(btrim(lemma), '[[:space:]]+', ' ', 'g'))),
  unique (user_id, lemma),
  unique (user_id, id)
);

create table public.study_cards (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null default auth.uid() references auth.users(id) on delete cascade,
  word_id uuid not null,
  card_type text not null check (card_type in ('recognition', 'spelling', 'listening')),
  fsrs_state jsonb not null check (jsonb_typeof(fsrs_state) = 'object'),
  stage text not null default 'new' check (stage in ('new', 'learning', 'review', 'relearning')),
  due_at timestamptz not null,
  last_review_at timestamptz,
  review_count bigint not null default 0 check (review_count >= 0),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  version bigint not null default 0 check (version >= 0),
  foreign key (user_id, word_id) references public.words(user_id, id) on delete cascade,
  unique (user_id, word_id, card_type),
  unique (user_id, id),
  constraint fsrs_state_fields check (fsrs_state ?& array['cardId', 'reps', 'dueAt', 'lastReviewAt', 'state', 'stability', 'stabilityFast', 'difficulty']),
  constraint fsrs_card_identity check (fsrs_state->>'cardId' = id::text),
  constraint fsrs_review_count check ((fsrs_state->>'reps')::bigint = review_count)
);

create table public.review_events (
  id uuid primary key,
  user_id uuid not null references auth.users(id) on delete cascade,
  card_id uuid not null,
  reviewed_at timestamptz not null,
  mode text not null check (mode in ('recognition', 'spelling', 'listening')),
  is_correct boolean,
  rating smallint not null check (rating between 1 and 4),
  response_ms bigint not null check (response_ms >= 0),
  answer_text text check (length(answer_text) <= 200),
  scheduler_version text not null check (length(scheduler_version) between 1 and 200),
  scheduler_log jsonb not null check (jsonb_typeof(scheduler_log) = 'object'),
  card_version bigint not null check (card_version >= 0),
  state_after jsonb not null,
  due_after timestamptz not null,
  stage_after text not null,
  created_at timestamptz not null default now(),
  foreign key (user_id, card_id) references public.study_cards(user_id, id) on delete cascade,
  constraint objective_review check (
    (mode = 'recognition' and is_correct is null and answer_text is null)
    or (mode in ('spelling', 'listening') and is_correct is not null and answer_text is not null)
  ),
  constraint failure_rating check (is_correct is distinct from false or rating = 1)
);

create index words_active_recent on public.words(user_id, created_at desc) where archived_at is null;
create index cards_due on public.study_cards(user_id, due_at);
create index cards_word on public.study_cards(user_id, word_id);
create index events_card_time on public.review_events(user_id, card_id, reviewed_at desc);
create index events_user_time on public.review_events(user_id, reviewed_at desc);

alter table public.words enable row level security;
alter table public.study_cards enable row level security;
alter table public.review_events enable row level security;

create policy words_select on public.words for select to authenticated using ((select auth.uid()) = user_id);
create policy words_insert on public.words for insert to authenticated with check ((select auth.uid()) = user_id);
create policy words_update on public.words for update to authenticated using ((select auth.uid()) = user_id) with check ((select auth.uid()) = user_id);
create policy words_delete on public.words for delete to authenticated using ((select auth.uid()) = user_id);
create policy cards_select on public.study_cards for select to authenticated using ((select auth.uid()) = user_id);
create policy cards_insert on public.study_cards for insert to authenticated with check (
  (select auth.uid()) = user_id and version = 0 and review_count = 0
  and stage = 'new' and last_review_at is null and fsrs_state->>'state' = '0'
);
create policy cards_delete on public.study_cards for delete to authenticated using ((select auth.uid()) = user_id);
create policy events_select on public.review_events for select to authenticated using ((select auth.uid()) = user_id);

revoke all on public.words, public.study_cards, public.review_events from anon, authenticated;
grant select, insert, update, delete on public.words to authenticated;
grant select, insert, delete on public.study_cards to authenticated;
grant select on public.review_events to authenticated;
-- Anonymous SELECT is allowed at the privilege layer solely so RLS returns
-- no rows; there are no anon policies. No anonymous writes are granted.
grant select on public.words, public.study_cards, public.review_events to anon;

-- One transaction for an immutable event plus a version-checked card update.
-- The personal client runs the maintained FSRS library. This RPC validates
-- ownership, ordering, objective answers, identity and consistency, but does
-- not independently reimplement/verify the FSRS mathematics in SQL.
create function public.submit_review(
  p_event jsonb,
  p_expected_version bigint,
  p_fsrs_state jsonb,
  p_due_at timestamptz,
  p_stage text
) returns public.review_events
language plpgsql security definer set search_path = '' as $$
declare
  actor uuid := auth.uid();
  incoming public.review_events;
  existing public.review_events;
  card public.study_cards;
  word public.words;
  objective boolean;
begin
  if actor is null then raise exception 'authentication_required' using errcode = '42501'; end if;
  incoming := jsonb_populate_record(null::public.review_events, p_event);
  -- Lock the parent word first: a concurrent archive/delete cannot invalidate
  -- the active-word check, and deletions lock parents before their children.
  select w.* into word from public.words w
    join public.study_cards c on c.word_id = w.id and c.user_id = w.user_id
    where c.id = incoming.card_id and c.user_id = actor for share of w;
  if not found then raise exception 'card_not_available' using errcode = '42501'; end if;
  select * into card from public.study_cards where id = incoming.card_id and user_id = actor for update;
  if not found then raise exception 'card_not_available' using errcode = '42501'; end if;
  select * into existing from public.review_events where id = incoming.id and user_id = actor;
  if found then
    if row(existing.card_id, existing.reviewed_at, existing.mode, existing.is_correct, existing.rating,
      existing.response_ms, existing.answer_text, existing.scheduler_version, existing.scheduler_log,
      existing.card_version, existing.state_after, existing.due_after, existing.stage_after)
      is distinct from row(incoming.card_id, incoming.reviewed_at, incoming.mode, incoming.is_correct,
      incoming.rating, incoming.response_ms, incoming.answer_text, incoming.scheduler_version,
      incoming.scheduler_log, p_expected_version, p_fsrs_state, p_due_at, p_stage)
    then raise exception 'event_id_payload_conflict' using errcode = '23505'; end if;
    return existing;
  end if;
  if word.archived_at is not null then raise exception 'word_archived'; end if;
  if p_expected_version is distinct from card.version then raise exception 'card_version_conflict' using errcode = '40001'; end if;
  if incoming.mode is distinct from card.card_type then raise exception 'card_mode_mismatch'; end if;
  if incoming.reviewed_at < coalesce(card.last_review_at, card.created_at)
    or incoming.reviewed_at > now() + interval '5 minutes' then raise exception 'invalid_review_time'; end if;
  if incoming.mode <> 'recognition' then
    objective := lower(regexp_replace(incoming.answer_text, '^[[:space:]]+|[[:space:]]+$', '', 'g')) = word.lemma;
    if incoming.is_correct is distinct from objective then raise exception 'objective_answer_mismatch'; end if;
  end if;
  if p_due_at is null or p_due_at <= incoming.reviewed_at
    or (p_fsrs_state->>'dueAt')::timestamptz is distinct from p_due_at
    or (p_fsrs_state->>'lastReviewAt')::timestamptz is distinct from incoming.reviewed_at
    or p_stage is distinct from (case p_fsrs_state->>'state'
      when '1' then 'learning' when '2' then 'review' when '3' then 'relearning' else null end)
    or p_stage is null
  then raise exception 'inconsistent_schedule'; end if;
  insert into public.review_events(id, user_id, card_id, reviewed_at, mode, is_correct, rating,
    response_ms, answer_text, scheduler_version, scheduler_log, card_version, state_after, due_after, stage_after)
  values (incoming.id, actor, card.id, incoming.reviewed_at, incoming.mode, incoming.is_correct,
    incoming.rating, incoming.response_ms, incoming.answer_text, incoming.scheduler_version,
    incoming.scheduler_log, p_expected_version, p_fsrs_state, p_due_at, p_stage)
  returning * into existing;
  update public.study_cards set fsrs_state = p_fsrs_state, due_at = p_due_at, stage = p_stage,
    last_review_at = incoming.reviewed_at, review_count = review_count + 1,
    version = version + 1, updated_at = now() where id = card.id and user_id = actor;
  return existing;
end;
$$;

revoke all on function public.submit_review(jsonb, bigint, jsonb, timestamptz, text) from public, anon;
grant execute on function public.submit_review(jsonb, bigint, jsonb, timestamptz, text) to authenticated;

create function public.touch_word_updated_at() returns trigger
language plpgsql set search_path = '' as $$
begin new.updated_at := clock_timestamp(); return new; end;
$$;
create trigger words_updated_at before update on public.words for each row execute function public.touch_word_updated_at();

commit;
