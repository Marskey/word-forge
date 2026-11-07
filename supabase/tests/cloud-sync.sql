\set ON_ERROR_STOP on
begin;
create function pg_temp.assert_true(condition boolean, message text) returns void language plpgsql as $$
begin if condition is distinct from true then raise exception 'Assertion failed: %', message; end if; end;
$$;
create function pg_temp.expect_error(statement text, expected_state text) returns void language plpgsql as $$
declare caught boolean := false;
begin
  begin execute statement;
  exception when others then
    caught := true;
    if sqlstate <> expected_state then raise exception 'Expected %, received %: %', expected_state, sqlstate, sqlerrm; end if;
  end;
  if not caught then raise exception 'Expected error, statement succeeded: %', statement; end if;
end;
$$;
create function pg_temp.word(value uuid, term text) returns jsonb language sql as $$
 select jsonb_build_object('id', value, 'lemma', term, 'meaning_zh', '释义', 'definition', '', 'example_text', '',
 'example_translation', '', 'phonetic', '', 'tags', '[]'::jsonb, 'content_source', 'user', 'enrichment', null,
 'senses', '[]'::jsonb, 'part_of_speech', '', 'created_at', now(), 'updated_at', now(), 'archived_at', null)
$$;
create function pg_temp.state(value uuid, reps integer, state integer, reviewed timestamptz, due timestamptz) returns jsonb language sql as $$
 select jsonb_build_object('cardId', value, 'reps', reps, 'state', state, 'lastReviewAt', reviewed, 'dueAt', due,
 'stability', case when reps = 0 then 0 else 3 end, 'stabilityFast', case when reps = 0 then 0 else 2 end,
 'difficulty', 4, 'lapses', 0, 'scheduledDays', 1, 'learningStep', 0,
 'scheduleStatus', case when state = 0 then 'new' when state in (1,3) then 'learning' else 'review' end)
$$;
create function pg_temp.cards(word_id uuid) returns jsonb language sql as $$
 select jsonb_agg(jsonb_build_object('id', id, 'word_id', word_id, 'card_type', kind, 'fsrs_state', pg_temp.state(id, 0, 0, null, now()),
 'stage', 'new', 'due_at', now(), 'last_review_at', null, 'review_count', 0, 'version', 0, 'created_at', now(), 'updated_at', now()))
 from (select gen_random_uuid() id, kind from unnest(array['recognition','spelling','listening']) kind) c
$$;

insert into auth.users(id) values ('00000000-0000-4000-8000-000000000001'), ('00000000-0000-4000-8000-000000000002');
set local role authenticated;
select set_config('request.jwt.claim.sub', '00000000-0000-4000-8000-000000000001', true);
\echo 'Cloud RPC: atomic create, edit CAS, pending words and write restrictions'
select public.wordforge_save_word(pg_temp.word('10000000-0000-4000-8000-000000000001', 'meditate'), pg_temp.cards('10000000-0000-4000-8000-000000000001')) is not null;
select pg_temp.assert_true(jsonb_array_length(public.wordforge_snapshot()->'words') = 1, 'one new cloud word');
select pg_temp.assert_true(jsonb_array_length(public.wordforge_snapshot()->'cards') = 3, 'three atomic cards');
select public.wordforge_save_word(pg_temp.word('10000000-0000-4000-8000-000000000001', 'meditate') || '{"meaning_zh":"修改释义"}', '[]', (select updated_at from public.words where lemma = 'meditate')) is not null;
select pg_temp.assert_true((select meaning_zh = '修改释义' from public.words), 'word edit persists');
select pg_temp.expect_error($s$select public.wordforge_save_word(pg_temp.word('10000000-0000-4000-8000-000000000001', 'meditate'), '[]', '2000-01-01')$s$, '40001');
select pg_temp.expect_error($s$select public.wordforge_save_word(pg_temp.word('10000000-0000-4000-8000-000000000002', 'bad'), '[]')$s$, 'P0001');
select pg_temp.assert_true((select count(*) = 1 from public.words), 'invalid card batch rolls word back');
select pg_temp.expect_error($s$update public.words set meaning_zh = 'bypass'$s$, '42501');
select pg_temp.expect_error($s$delete from public.study_cards$s$, '42501');
select public.wordforge_save_word(pg_temp.word('10000000-0000-4000-8000-000000000003', 'pending') || '{"meaning_zh":""}', pg_temp.cards('10000000-0000-4000-8000-000000000003')) is not null;
select pg_temp.assert_true((select meaning_zh = '' from public.words where lemma = 'pending'), 'pending content allowed');
select public.wordforge_delete_word('10000000-0000-4000-8000-000000000003');

-- A real review via the existing atomic RPC; the clock is held by this transaction.
do $$
declare id uuid := (select id from public.study_cards where card_type = 'spelling');
begin
  perform public.submit_review(jsonb_build_object('id', '30000000-0000-4000-8000-000000000001', 'card_id', id, 'reviewed_at', now(),
    'mode', 'spelling', 'rating', 3, 'is_correct', true, 'answer_text', 'meditate', 'response_ms', 123.5,
    'scheduler_version', 'ts-fsrs@6.0.0/FSRS-7/retention-0.9/steps-1m-10m/v1', 'scheduler_log', jsonb_build_object('cardId', id)),
    0, pg_temp.state(id, 1, 2, now(), now() + interval '1 day'), now() + interval '1 day', 'review');
end;
$$;
select pg_temp.assert_true((select response_ms = 123.5 and not imported from public.review_events), 'live reviews preserve answer timing');
select pg_temp.assert_true((select version = 1 from public.study_cards where card_type = 'spelling'), 'review advances once');

-- Stash a source backup as a transaction setting; authenticated users cannot
-- read other owners' tables, and the target import must generate fresh IDs.
select set_config('wordforge.test_snapshot', public.wordforge_snapshot()::text, true) is not null;
select public.wordforge_archive_word('10000000-0000-4000-8000-000000000001', true);
select pg_temp.assert_true((select archived_at is not null from public.words), 'archive preserves records');
select public.wordforge_archive_word('10000000-0000-4000-8000-000000000001', false);

\echo 'Cloud RPC: account isolation, restoring history, deduplication and atomic rollback'
select set_config('request.jwt.claim.sub', '00000000-0000-4000-8000-000000000002', true);
select pg_temp.assert_true(jsonb_array_length(public.wordforge_snapshot()->'words') = 0, 'second account empty');
select pg_temp.expect_error($s$select public.wordforge_archive_word('10000000-0000-4000-8000-000000000001', true)$s$, '42501');
select pg_temp.expect_error($s$select public.wordforge_save_word(pg_temp.word('10000000-0000-4000-8000-000000000001', 'forged'), '[]', now())$s$, '42501');
select public.wordforge_delete_word('10000000-0000-4000-8000-000000000001');
select pg_temp.assert_true(public.wordforge_import(current_setting('wordforge.test_snapshot')::jsonb,
  'ts-fsrs@6.0.0/FSRS-7/retention-0.9/steps-1m-10m/v1') = '{"added":1,"skipped":0,"events":1}', 'restore full history');
select pg_temp.assert_true((select count(*) = 1 and bool_and(id <> '10000000-0000-4000-8000-000000000001') from public.words), 'word ID remapped');
select pg_temp.assert_true((select count(*) = 3 and bool_and(fsrs_state->>'cardId' = id::text) from public.study_cards), 'all card IDs remapped');
select pg_temp.assert_true((select review_count = 1 and version = 1 from public.study_cards where card_type = 'spelling'), 'imported progress preserved');
select pg_temp.assert_true((select imported and state_after is null and scheduler_log->>'cardId' = card_id::text from public.review_events), 'history retained without invented intermediate state');
select pg_temp.assert_true(public.wordforge_import(current_setting('wordforge.test_snapshot')::jsonb,
  'ts-fsrs@6.0.0/FSRS-7/retention-0.9/steps-1m-10m/v1') = '{"added":0,"skipped":1,"events":0}', 'duplicate upload does not replace progress');
select pg_temp.expect_error($s$select public.wordforge_import('{}', 'wrong-version')$s$, 'P0001');
select pg_temp.expect_error($s$select public.wordforge_import(jsonb_set(jsonb_set(current_setting('wordforge.test_snapshot')::jsonb,
 '{words,0,lemma}', '"broken"'), '{cards,0,review_count}', '999'), 'ts-fsrs@6.0.0/FSRS-7/retention-0.9/steps-1m-10m/v1')$s$, 'P0001');
select pg_temp.assert_true((select count(*) = 1 from public.words), 'failed restore rolls all new words back');
select pg_temp.assert_true((select count(*) = 1 from public.review_events), 'failed restore leaves history unchanged');

-- Imported cards must remain reviewable through the normal versioned RPC.
do $$
declare id uuid := (select id from public.study_cards where card_type = 'spelling');
begin
  perform public.submit_review(jsonb_build_object('id', gen_random_uuid(), 'card_id', id, 'reviewed_at', now() + interval '1 minute',
    'mode', 'spelling', 'rating', 1, 'is_correct', false, 'answer_text', 'wrong', 'response_ms', 123,
    'scheduler_version', 'ts-fsrs@6.0.0/FSRS-7/retention-0.9/steps-1m-10m/v1', 'scheduler_log', '{}'::jsonb),
    1, pg_temp.state(id, 2, 2, now() + interval '1 minute', now() + interval '1 day'), now() + interval '1 day', 'review');
end;
$$;
select pg_temp.assert_true((select version = 2 from public.study_cards where card_type = 'spelling'), 'restored card continues scheduling');
select pg_temp.assert_true((select count(*) = 2 from public.review_events), 'old and new history coexist');

select set_config('request.jwt.claim.sub', '00000000-0000-4000-8000-000000000001', true);
select pg_temp.assert_true((select count(*) = 1 from public.words), 'cross-account delete did not affect source');
select public.wordforge_delete_word('10000000-0000-4000-8000-000000000001');
select pg_temp.assert_true(jsonb_array_length(public.wordforge_snapshot()->'cards') = 0, 'delete cascades cards');
select pg_temp.assert_true(jsonb_array_length(public.wordforge_snapshot()->'events') = 0, 'delete cascades history');
select set_config('request.jwt.claim.sub', '00000000-0000-4000-8000-000000000002', true);
select pg_temp.assert_true(jsonb_array_length(public.wordforge_snapshot()->'events') = 2, 'other account unaffected');
set local role anon;
select set_config('request.jwt.claim.sub', '', true);
select pg_temp.expect_error($s$select public.wordforge_snapshot()$s$, '42501');
select pg_temp.expect_error($s$select public.wordforge_import('{}', 'unknown')$s$, '42501');
select pg_temp.assert_true((select count(*) = 0 from public.words), 'anonymous reads still isolated');
rollback;
\echo 'PASS: cloud CRUD, account isolation, edit conflicts, history restore, deduplication and rollback'
