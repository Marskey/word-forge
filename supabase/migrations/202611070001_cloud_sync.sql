-- Authenticated personal-library RPCs. Apply after all earlier migrations.
begin;

-- Word lists may intentionally contain pending content after TXT import or
-- restoring an export whose restricted dictionary fields were removed.
alter table public.words drop constraint words_meaning_zh_check;
alter table public.words add constraint words_meaning_zh_check check (length(meaning_zh) <= 500);
alter table public.review_events alter column response_ms type double precision;
alter table public.review_events add constraint review_events_finite_response check (response_ms < 'Infinity'::double precision);

-- Older backups retain events and the final schedule, not every intermediate
-- state. Mark that history explicitly instead of inventing intermediate states.
alter table public.review_events add column imported boolean not null default false;
alter table public.review_events alter column card_version drop not null;
alter table public.review_events alter column state_after drop not null;
alter table public.review_events alter column due_after drop not null;
alter table public.review_events alter column stage_after drop not null;
alter table public.review_events add constraint review_event_schedule_presence check (
  (imported and card_version is null and state_after is null and due_after is null and stage_after is null)
  or (not imported and card_version is not null and state_after is not null and due_after is not null and stage_after is not null)
);

-- Reads continue to use RLS; writes go through owner-checked transactions.
revoke insert, update, delete on public.words, public.study_cards from authenticated;

create function public.wordforge_snapshot() returns jsonb
language plpgsql stable security invoker set search_path = '' as $$
declare actor uuid := auth.uid();
begin
  if actor is null then raise exception 'authentication_required' using errcode = '42501'; end if;
  return jsonb_build_object(
    'words', coalesce((select jsonb_agg(to_jsonb(w) order by w.id) from public.words w where user_id = actor), '[]'::jsonb),
    'cards', coalesce((select jsonb_agg(to_jsonb(c) order by c.id) from public.study_cards c where user_id = actor), '[]'::jsonb),
    'events', coalesce((select jsonb_agg(to_jsonb(e) order by e.reviewed_at, e.id) from public.review_events e where user_id = actor), '[]'::jsonb)
  );
end;
$$;

create function public.wordforge_save_word(p_word jsonb, p_cards jsonb, p_expected_updated_at timestamptz default null)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  actor uuid := auth.uid(); incoming public.words; previous public.words;
  saved public.words; item jsonb; card public.study_cards;
begin
  if actor is null then raise exception 'authentication_required' using errcode = '42501'; end if;
  perform pg_advisory_xact_lock(hashtextextended(actor::text, 0));
  incoming := jsonb_populate_record(null::public.words, p_word);
  select * into previous from public.words where id = incoming.id and user_id = actor for update;
  if found then
    if p_expected_updated_at is null or previous.updated_at is distinct from p_expected_updated_at then
      raise exception 'word_changed' using errcode = '40001';
    end if;
    update public.words set lemma = incoming.lemma, meaning_zh = incoming.meaning_zh, definition = incoming.definition,
      example_text = incoming.example_text, example_translation = incoming.example_translation, phonetic = incoming.phonetic,
      content_source = incoming.content_source, tags = incoming.tags, enrichment = incoming.enrichment,
      part_of_speech = incoming.part_of_speech, senses = incoming.senses
      where id = previous.id and user_id = actor returning * into saved;
  else
    if p_expected_updated_at is not null then raise exception 'word_not_available' using errcode = '42501'; end if;
    if jsonb_typeof(p_cards) is distinct from 'array' or jsonb_array_length(p_cards) <> 3
      or (select count(distinct c->>'card_type') from jsonb_array_elements(p_cards) c) <> 3 then raise exception 'three_cards_required'; end if;
    insert into public.words(id, user_id, lemma, meaning_zh, definition, example_text, example_translation,
      phonetic, content_source, tags, enrichment, part_of_speech, senses, created_at, updated_at)
    values (incoming.id, actor, incoming.lemma, incoming.meaning_zh, incoming.definition, incoming.example_text,
      incoming.example_translation, incoming.phonetic, incoming.content_source, incoming.tags, incoming.enrichment,
      incoming.part_of_speech, incoming.senses, now(), clock_timestamp()) returning * into saved;
    for item in select * from jsonb_array_elements(p_cards) loop
      card := jsonb_populate_record(null::public.study_cards, item);
      if card.word_id is distinct from saved.id or card.version is distinct from 0 or card.review_count is distinct from 0
        or card.stage is distinct from 'new' or card.last_review_at is not null
        or card.fsrs_state->>'state' is distinct from '0'
        or card.fsrs_state->>'scheduleStatus' is distinct from 'new'
        or (card.fsrs_state->>'dueAt')::timestamptz is distinct from card.due_at then raise exception 'invalid_initial_card'; end if;
      insert into public.study_cards(id, user_id, word_id, card_type, fsrs_state, stage, due_at,
        last_review_at, review_count, created_at, updated_at, version)
      values (card.id, actor, saved.id, card.card_type, card.fsrs_state, card.stage, card.due_at, null, 0, now(), now(), 0);
    end loop;
  end if;
  return to_jsonb(saved);
end;
$$;

create function public.wordforge_archive_word(p_id uuid, p_archived boolean) returns void
language plpgsql security definer set search_path = '' as $$
declare actor uuid := auth.uid();
begin
  if actor is null then raise exception 'authentication_required' using errcode = '42501'; end if;
  perform pg_advisory_xact_lock(hashtextextended(actor::text, 0));
  update public.words set archived_at = case when p_archived then now() else null end where id = p_id and user_id = actor;
  if not found then raise exception 'word_not_available' using errcode = '42501'; end if;
end;
$$;

create function public.wordforge_delete_word(p_id uuid) returns void
language plpgsql security definer set search_path = '' as $$
declare actor uuid := auth.uid();
begin
  if actor is null then raise exception 'authentication_required' using errcode = '42501'; end if;
  perform pg_advisory_xact_lock(hashtextextended(actor::text, 0));
  -- Delete is idempotent, including a retry after a lost response.
  delete from public.words where id = p_id and user_id = actor;
end;
$$;

create function public.wordforge_import(p_snapshot jsonb, p_scheduler_version text) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  actor uuid := auth.uid(); word_item jsonb; card_item jsonb; event_item jsonb;
  word public.words; card public.study_cards; event public.review_events;
  new_word_id uuid; new_card_id uuid; old_word_id text; old_card_id text;
  word_map jsonb := '{}'; card_map jsonb := '{}'; added integer := 0; event_count integer := 0;
  word_keys jsonb; card_modes jsonb; card_groups jsonb; event_counts jsonb;
begin
  if actor is null then raise exception 'authentication_required' using errcode = '42501'; end if;
  if p_scheduler_version is distinct from 'ts-fsrs@6.0.0/FSRS-7/retention-0.9/steps-1m-10m/v1' then raise exception 'scheduler_version_mismatch'; end if;
  if jsonb_typeof(p_snapshot->'words') is distinct from 'array'
    or jsonb_typeof(p_snapshot->'cards') is distinct from 'array'
    or jsonb_typeof(p_snapshot->'events') is distinct from 'array' then raise exception 'invalid_snapshot'; end if;
  if jsonb_array_length(p_snapshot->'words') > 10000 or jsonb_array_length(p_snapshot->'events') > 1000000
    or jsonb_array_length(p_snapshot->'cards') <> 3 * jsonb_array_length(p_snapshot->'words') then raise exception 'invalid_snapshot_size'; end if;
  if (select count(distinct w->>'id') from jsonb_array_elements(p_snapshot->'words') w) <> jsonb_array_length(p_snapshot->'words')
    or (select count(distinct w->>'lemma') from jsonb_array_elements(p_snapshot->'words') w) <> jsonb_array_length(p_snapshot->'words')
    or (select count(distinct c->>'id') from jsonb_array_elements(p_snapshot->'cards') c) <> jsonb_array_length(p_snapshot->'cards')
    or (select count(distinct e->>'id') from jsonb_array_elements(p_snapshot->'events') e) <> jsonb_array_length(p_snapshot->'events') then raise exception 'duplicate_snapshot_ids'; end if;
  select coalesce(jsonb_object_agg(w->>'id', true), '{}') into word_keys from jsonb_array_elements(p_snapshot->'words') w;
  select coalesce(jsonb_object_agg(c->>'id', c->>'card_type'), '{}') into card_modes from jsonb_array_elements(p_snapshot->'cards') c;
  select coalesce(jsonb_object_agg(word_id, jsonb_build_object('count', total, 'types', kinds)), '{}') into card_groups
    from (select c->>'word_id' word_id, count(*) total, count(distinct c->>'card_type') kinds from jsonb_array_elements(p_snapshot->'cards') c group by c->>'word_id') groups;
  select coalesce(jsonb_object_agg(card_id, total), '{}') into event_counts
    from (select e->>'card_id' card_id, count(*) total from jsonb_array_elements(p_snapshot->'events') e group by e->>'card_id') counts;
  perform pg_advisory_xact_lock(hashtextextended(actor::text, 0));
  for word_item in select * from jsonb_array_elements(p_snapshot->'words') loop
    old_word_id := word_item->>'id';
    if (card_groups->old_word_id->>'count')::integer is distinct from 3
      or (card_groups->old_word_id->>'types')::integer is distinct from 3 then raise exception 'three_cards_required'; end if;
    if exists (select 1 from public.words where user_id = actor and lemma = word_item->>'lemma') then continue; end if;
    new_word_id := gen_random_uuid();
    word := jsonb_populate_record(null::public.words, word_item || jsonb_build_object('id', new_word_id));
    insert into public.words(id, user_id, lemma, meaning_zh, definition, example_text, example_translation,
      phonetic, content_source, tags, enrichment, part_of_speech, senses, created_at, updated_at, archived_at)
    values (word.id, actor, word.lemma, word.meaning_zh, word.definition, word.example_text, word.example_translation,
      word.phonetic, word.content_source, word.tags, word.enrichment, word.part_of_speech, word.senses,
      word.created_at, word.updated_at, word.archived_at);
    word_map := word_map || jsonb_build_object(old_word_id, new_word_id);
    added := added + 1;
  end loop;
  for card_item in select * from jsonb_array_elements(p_snapshot->'cards') loop
    old_word_id := card_item->>'word_id'; old_card_id := card_item->>'id';
    if old_word_id is null or not word_keys ? old_word_id then raise exception 'orphan_card'; end if;
    if not word_map ? old_word_id then continue; end if;
    new_card_id := gen_random_uuid();
    card := jsonb_populate_record(null::public.study_cards, card_item || jsonb_build_object('id', new_card_id, 'word_id', word_map->>old_word_id));
    card.fsrs_state := card.fsrs_state || jsonb_build_object('cardId', new_card_id);
    if card.version is distinct from card.review_count
      or (card.fsrs_state->>'dueAt')::timestamptz is distinct from card.due_at
      or (card.fsrs_state->>'lastReviewAt')::timestamptz is distinct from card.last_review_at
      or card.stage is distinct from (case card.fsrs_state->>'state' when '0' then 'new' when '1' then 'learning' when '2' then 'review' when '3' then 'relearning' end)
      or card.review_count is distinct from coalesce((event_counts->>old_card_id)::bigint, 0)
      then raise exception 'inconsistent_imported_schedule'; end if;
    insert into public.study_cards(id, user_id, word_id, card_type, fsrs_state, stage, due_at, last_review_at, review_count, created_at, updated_at, version)
    values (card.id, actor, card.word_id, card.card_type, card.fsrs_state, card.stage, card.due_at, card.last_review_at, card.review_count, card.created_at, card.updated_at, card.version);
    card_map := card_map || jsonb_build_object(old_card_id, new_card_id);
  end loop;
  for event_item in select * from jsonb_array_elements(p_snapshot->'events') loop
    old_card_id := event_item->>'card_id';
    if old_card_id is null or not card_modes ? old_card_id or card_modes->>old_card_id is distinct from event_item->>'mode' then raise exception 'orphan_event'; end if;
    if not card_map ? old_card_id then continue; end if;
    event := jsonb_populate_record(null::public.review_events, event_item || jsonb_build_object('id', gen_random_uuid(), 'card_id', card_map->>old_card_id));
    insert into public.review_events(id, user_id, card_id, reviewed_at, mode, is_correct, rating, response_ms,
      answer_text, scheduler_version, scheduler_log, created_at, imported)
    values (event.id, actor, event.card_id, event.reviewed_at, event.mode, event.is_correct, event.rating, event.response_ms,
      event.answer_text, event.scheduler_version, event.scheduler_log || jsonb_build_object('cardId', event.card_id), event.created_at, true);
    event_count := event_count + 1;
  end loop;
  return jsonb_build_object('added', added, 'skipped', jsonb_array_length(p_snapshot->'words') - added, 'events', event_count);
end;
$$;

revoke all on function public.wordforge_snapshot() from public, anon;
revoke all on function public.wordforge_save_word(jsonb, jsonb, timestamptz) from public, anon;
revoke all on function public.wordforge_archive_word(uuid, boolean) from public, anon;
revoke all on function public.wordforge_delete_word(uuid) from public, anon;
revoke all on function public.wordforge_import(jsonb, text) from public, anon;
grant execute on function public.wordforge_snapshot() to authenticated;
grant execute on function public.wordforge_save_word(jsonb, jsonb, timestamptz) to authenticated;
grant execute on function public.wordforge_archive_word(uuid, boolean) to authenticated;
grant execute on function public.wordforge_delete_word(uuid) to authenticated;
grant execute on function public.wordforge_import(jsonb, text) to authenticated;
comment on column public.words.enrichment is 'Account-private short learning content with attribution and paired pronunciation links. No audio bytes or complete dictionary articles.';
notify pgrst, 'reload schema';
commit;
