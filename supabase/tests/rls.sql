\set ON_ERROR_STOP on
begin;

create function pg_temp.assert_true(condition boolean, message text) returns void language plpgsql as $$
begin if condition is distinct from true then raise exception 'Assertion failed: %', message; end if; end;
$$;
create function pg_temp.expect_error(statement text, expected_state text) returns void language plpgsql as $$
declare caught boolean := false;
begin
  begin
    execute statement;
  exception when others then
    caught := true;
    if sqlstate <> expected_state then raise exception 'Expected SQLSTATE %, received %: %', expected_state, sqlstate, sqlerrm; end if;
  end;
  if not caught then raise exception 'Expected error %, but statement succeeded: %', expected_state, statement; end if;
end;
$$;
create function pg_temp.state(card_id uuid, reps integer, card_state integer, reviewed timestamptz, due timestamptz)
returns jsonb language sql as $$
  select jsonb_build_object('cardId', card_id, 'reps', reps, 'state', card_state,
    'lastReviewAt', reviewed, 'dueAt', due, 'stability', 3, 'stabilityFast', 2,
    'difficulty', 4, 'scheduleStatus', case when card_state = 0 then 'new' else 'review' end,
    'lapses', 0, 'scheduledDays', 1, 'learningStep', 0)
$$;
create function pg_temp.event(event_id uuid, card_id uuid, correct boolean, grade integer, answer text)
returns jsonb language sql as $$
  select jsonb_build_object('id', event_id, 'card_id', card_id, 'reviewed_at', now(),
    'mode', 'spelling', 'is_correct', correct, 'rating', grade, 'response_ms', 1200,
    'answer_text', answer, 'scheduler_version', 'ts-fsrs@6.0.0/FSRS-7/test',
    'scheduler_log', jsonb_build_object('rating', grade))
$$;

insert into auth.users(id) values ('00000000-0000-4000-8000-000000000001'), ('00000000-0000-4000-8000-000000000002');
insert into public.words(id, user_id, lemma, meaning_zh) values
  ('10000000-0000-4000-8000-000000000001', '00000000-0000-4000-8000-000000000001', 'meditate', '冥想'),
  ('10000000-0000-4000-8000-000000000002', '00000000-0000-4000-8000-000000000002', 'forge', '锻造');
insert into public.study_cards(id, user_id, word_id, card_type, fsrs_state, due_at) values
  ('20000000-0000-4000-8000-000000000001', '00000000-0000-4000-8000-000000000001', '10000000-0000-4000-8000-000000000001', 'spelling', pg_temp.state('20000000-0000-4000-8000-000000000001', 0, 0, null, now()), now()),
  ('20000000-0000-4000-8000-000000000002', '00000000-0000-4000-8000-000000000002', '10000000-0000-4000-8000-000000000002', 'spelling', pg_temp.state('20000000-0000-4000-8000-000000000002', 0, 0, null, now()), now());

set local role authenticated;
select set_config('request.jwt.claim.sub', '00000000-0000-4000-8000-000000000001', true);
\echo 'RLS: own rows visible; other user data hidden'
select pg_temp.assert_true((select count(*) = 1 from public.words), 'user A words isolation');
select pg_temp.assert_true((select count(*) = 1 from public.study_cards), 'user A card isolation');
update public.words set content_source = 'dictionary', enrichment =
  '{"lemma":"meditate","entryId":"wiktionary:meditate:verb:0","sources":{"definition":{"name":"Wiktionary","licenseName":"CC BY-SA 4.0","url":"https://en.wiktionary.org/wiki/meditate"}}}'
  where lemma = 'meditate';
select pg_temp.assert_true((select enrichment->'sources'->'definition'->>'licenseName' = 'CC BY-SA 4.0' from public.words), 'open-content credits persist');
select pg_temp.assert_true((select senses = '[]'::jsonb from public.words), 'legacy words have empty additive senses');
update public.words set part_of_speech = 'verb', senses = '[{"id":"one","partOfSpeech":"verb","definition":"To think quietly.","meaningZh":"冥想","exampleText":"I meditate daily.","exampleTranslation":"我每天冥想。","sources":{}}]' where lemma = 'meditate';
select pg_temp.assert_true((select senses->0->>'exampleTranslation' = '我每天冥想。' from public.words), 'bilingual senses persist');
update public.words set enrichment = jsonb_set(enrichment, '{wordForms}', '[{"lemma":"meditated","relation":"inflection","label":"past and past participle","partOfSpeech":"verb","source":{"name":"Merriam-Webster Learners Dictionary","url":"https://dictionaryapi.com/","exportable":false}}]') where lemma = 'meditate';
select pg_temp.assert_true((select enrichment->'wordForms'->0->>'lemma' = 'meditated' from public.words), 'word forms persist with provenance');
select pg_temp.expect_error($s$update public.words set enrichment = jsonb_set(enrichment, '{wordForms}', '{}') where lemma = 'meditate'$s$, '23514');
select pg_temp.expect_error($s$update public.words set enrichment = jsonb_set(enrichment, '{wordForms}', '[{"lemma":"bad","relation":"unknown"}]') where lemma = 'meditate'$s$, '23514');
select pg_temp.expect_error($s$update public.words set enrichment = jsonb_set(enrichment, '{wordForms}', (enrichment->'wordForms') || (enrichment->'wordForms')) where lemma = 'meditate'$s$, '23514');
select pg_temp.expect_error($s$update public.words set senses = '{}' where lemma = 'meditate'$s$, '23514');
select pg_temp.expect_error($s$update public.words set senses = '[{"id":"one"}]' where lemma = 'meditate'$s$, '23514');
select pg_temp.expect_error($s$update public.words set senses = senses || senses where lemma = 'meditate'$s$, '23514');
select pg_temp.expect_error($s$update public.words set enrichment = '{}' where lemma = 'meditate'$s$, '23514');
select pg_temp.expect_error($s$update public.words set enrichment = jsonb_set(enrichment, '{lemma}', '"another"') where lemma = 'meditate'$s$, '23514');
select pg_temp.expect_error($s$update public.words set enrichment = null where lemma = 'meditate'$s$, '23514');
select pg_temp.expect_error($s$insert into public.words(user_id, lemma, meaning_zh) values ('00000000-0000-4000-8000-000000000002', 'invalid', '伪造')$s$, '42501');
select pg_temp.expect_error($s$update public.words set user_id = '00000000-0000-4000-8000-000000000002' where lemma = 'meditate'$s$, '42501');
with changed as (update public.words set meaning_zh = '非法修改' where lemma = 'forge' returning id)
select pg_temp.assert_true((select count(*) = 0 from changed), 'cannot update another user');
with removed as (delete from public.words where lemma = 'forge' returning id)
select pg_temp.assert_true((select count(*) = 0 from removed), 'cannot delete another user');
select pg_temp.expect_error($s$insert into public.words(lemma, meaning_zh) values ('meditate', '重复')$s$, '23505');
select pg_temp.expect_error($s$insert into public.study_cards(id, user_id, word_id, card_type, fsrs_state, due_at) values
  ('20000000-0000-4000-8000-000000000003', '00000000-0000-4000-8000-000000000001', '10000000-0000-4000-8000-000000000002', 'listening', pg_temp.state('20000000-0000-4000-8000-000000000003', 0, 0, null, now()), now())$s$, '23503');
select pg_temp.expect_error($s$update public.study_cards set version = 99$s$, '42501');
select pg_temp.expect_error($s$insert into public.review_events(id) values (gen_random_uuid())$s$, '42501');

\echo 'RPC: correct answer, atomic schedule, immutable history and idempotent replay'
select pg_temp.assert_true((public.submit_review(
  pg_temp.event('30000000-0000-4000-8000-000000000001', '20000000-0000-4000-8000-000000000001', true, 3, ' MEDITATE '),
  0, pg_temp.state('20000000-0000-4000-8000-000000000001', 1, 2, now(), now() + interval '1 day'), now() + interval '1 day', 'review'
)).rating = 3, 'correct review accepted');
select pg_temp.assert_true((select version = 1 and review_count = 1 from public.study_cards), 'card advanced exactly once');
select pg_temp.assert_true((select count(*) = 1 from public.review_events), 'one immutable event');
select pg_temp.assert_true((public.submit_review(
  pg_temp.event('30000000-0000-4000-8000-000000000001', '20000000-0000-4000-8000-000000000001', true, 3, ' MEDITATE '),
  0, pg_temp.state('20000000-0000-4000-8000-000000000001', 1, 2, now(), now() + interval '1 day'), now() + interval '1 day', 'review'
)).card_version = 0, 'exact replay returns original event despite newer version');
select pg_temp.assert_true((select version = 1 and review_count = 1 from public.study_cards), 'replay does not advance');
select pg_temp.expect_error($s$update public.review_events set rating = 4$s$, '42501');
select pg_temp.expect_error($s$delete from public.review_events$s$, '42501');
select pg_temp.expect_error($s$select public.submit_review(
  pg_temp.event('30000000-0000-4000-8000-000000000001', '20000000-0000-4000-8000-000000000001', true, 4, ' MEDITATE '),
  0, pg_temp.state('20000000-0000-4000-8000-000000000001', 1, 2, now(), now() + interval '1 day'), now() + interval '1 day', 'review')$s$, '23505');
select pg_temp.expect_error($s$select public.submit_review(
  pg_temp.event('30000000-0000-4000-8000-000000000002', '20000000-0000-4000-8000-000000000001', true, 3, 'meditate'),
  0, pg_temp.state('20000000-0000-4000-8000-000000000001', 2, 2, now(), now() + interval '1 day'), now() + interval '1 day', 'review')$s$, '40001');

\echo 'RPC: objective truth and transaction rollback'
select pg_temp.expect_error($s$select public.submit_review(
  pg_temp.event('30000000-0000-4000-8000-000000000002', '20000000-0000-4000-8000-000000000001', true, 3, 'mediatate'),
  1, pg_temp.state('20000000-0000-4000-8000-000000000001', 2, 2, now(), now() + interval '1 day'), now() + interval '1 day', 'review')$s$, 'P0001');
select pg_temp.expect_error($s$select public.submit_review(
  pg_temp.event('30000000-0000-4000-8000-000000000002', '20000000-0000-4000-8000-000000000001', false, 3, 'mediatate'),
  1, pg_temp.state('20000000-0000-4000-8000-000000000001', 2, 2, now(), now() + interval '1 day'), now() + interval '1 day', 'review')$s$, '23514');
-- Fails AFTER inserting an event: invalid resulting reps must roll back both.
select pg_temp.expect_error($s$select public.submit_review(
  pg_temp.event('30000000-0000-4000-8000-000000000002', '20000000-0000-4000-8000-000000000001', true, 3, 'meditate'),
  1, pg_temp.state('20000000-0000-4000-8000-000000000001', 99, 2, now(), now() + interval '1 day'), now() + interval '1 day', 'review')$s$, '23514');
select pg_temp.assert_true((select count(*) = 1 from public.review_events), 'failed transaction leaves no event');
select pg_temp.assert_true((select version = 1 and review_count = 1 from public.study_cards), 'failed transaction leaves card intact');
select pg_temp.expect_error($s$select public.submit_review(
  pg_temp.event('30000000-0000-4000-8000-000000000002', '20000000-0000-4000-8000-000000000002', true, 3, 'forge'),
  0, pg_temp.state('20000000-0000-4000-8000-000000000002', 1, 2, now(), now() + interval '1 day'), now() + interval '1 day', 'review')$s$, '42501');

\echo 'RLS: second user and anonymous access'
select set_config('request.jwt.claim.sub', '00000000-0000-4000-8000-000000000002', true);
select pg_temp.assert_true((select count(*) = 1 from public.words where lemma = 'forge'), 'B sees own word');
select pg_temp.assert_true((select count(*) = 0 from public.words where lemma = 'meditate'), 'B cannot see A word');
select pg_temp.assert_true((select count(*) = 0 from public.words where senses->0->>'id' = 'one'), 'B cannot see A bilingual senses');
select pg_temp.assert_true((select count(*) = 0 from public.review_events), 'B cannot see A review history');
select pg_temp.assert_true((select version = 0 from public.study_cards), 'B card untouched');
set local role anon;
select set_config('request.jwt.claim.sub', '', true);
select pg_temp.assert_true((select count(*) = 0 from public.words), 'anonymous words denied');
select pg_temp.assert_true((select count(*) = 0 from public.study_cards), 'anonymous cards denied');
select pg_temp.assert_true((select count(*) = 0 from public.review_events), 'anonymous events denied');
select pg_temp.expect_error($s$select public.submit_review('{}', 0, '{}', now(), 'review')$s$, '42501');

rollback;
\echo 'PASS: RLS, ownership FKs, immutable events, version conflicts and atomic replay'
