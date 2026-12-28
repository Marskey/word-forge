begin;
insert into auth.users (id) values ('ab101010-1111-4111-8111-111111111111');
set local role authenticated;
select set_config('request.jwt.claim.sub', 'ab101010-1111-4111-8111-111111111111', true);
select set_config('test.ticket', public.ai_word_draft('create', null, 'patch')->>'token', true);
set local role anon;
select set_config('request.jwt.claim.sub', '', true);
do $$
declare t uuid := current_setting('test.ticket')::uuid;
begin
  assert not has_table_privilege('public.ai_word_drafts', 'select');
  assert public.ai_word_draft('create') is null;
  assert public.ai_word_draft('describe', t)->>'lemma' = 'patch';
  assert public.ai_word_draft('submit', t, 'edit', '{"lemma":"edit"}') is null;
  assert public.ai_word_draft('submit', t, 'patch', '{"lemma":"patch","meaningZh":"补丁"}') is not null;
  assert public.ai_word_draft('submit', t, 'patch', '{"lemma":"patch"}') is null;
  assert public.ai_word_draft('describe', t) is null;
  assert public.ai_word_draft('read', t) is null;
  assert public.ai_word_draft('cancel', t) is null;
end $$;
set local role authenticated;
select set_config('request.jwt.claim.sub', 'ab101010-2222-4222-8222-111111111111', true);
do $$
declare t uuid := current_setting('test.ticket')::uuid;
begin
  assert public.ai_word_draft('read', t) is null;
  assert public.ai_word_draft('cancel', t) is null;
  perform set_config('request.jwt.claim.sub', 'ab101010-1111-4111-8111-111111111111', true);
  assert public.ai_word_draft('read', t)->'draft'->>'meaningZh' = '补丁';
  assert public.ai_word_draft('cancel', t) is not null;
  assert public.ai_word_draft('read', t) is null;
end $$;
reset role;
do $$
declare t uuid := (public.ai_word_draft('create')->>'token')::uuid;
begin
  update public.ai_word_drafts set expires_at = now() where token = t;
  assert public.ai_word_draft('describe', t) is null;
  assert public.ai_word_draft('submit', t, 'patch', '{"lemma":"patch"}') is null;
end $$;
rollback;
