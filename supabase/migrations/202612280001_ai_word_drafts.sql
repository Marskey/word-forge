-- Single-use links can submit a draft, never read a library or save a word.
create table public.ai_word_drafts (
  token uuid primary key default gen_random_uuid(),
  owner_id uuid not null references auth.users(id) on delete cascade,
  lemma text not null check (length(lemma) <= 100),
  expires_at timestamptz not null default (now() + interval '10 minutes'),
  draft jsonb
);
alter table public.ai_word_drafts enable row level security;
revoke all on public.ai_word_drafts from public, anon, authenticated;
create index ai_word_drafts_expiry on public.ai_word_drafts(expires_at);

create function public.ai_word_draft(p_action text, p_token uuid default null, p_lemma text default '', p_draft jsonb default null)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  result jsonb;
begin
  if p_action = 'create' and auth.uid() is not null then
    delete from public.ai_word_drafts where expires_at <= now();
    insert into public.ai_word_drafts (owner_id, lemma) values (auth.uid(), p_lemma)
      returning jsonb_build_object('token', token) into result;
  elsif p_action = 'describe' then
    select jsonb_build_object('lemma', lemma) into result from public.ai_word_drafts
      where token = p_token and expires_at > now() and draft is null;
  elsif p_action = 'submit' and jsonb_typeof(p_draft) = 'object'
    and octet_length(p_draft::text) <= 65536 and length(p_lemma) between 1 and 100
    and p_draft->>'lemma' = p_lemma then
    update public.ai_word_drafts set draft = p_draft
      where token = p_token and draft is null and expires_at > now() and (lemma = '' or lemma = p_lemma)
      returning '{"submitted":true}'::jsonb into result;
  elsif p_action = 'read' then
    select jsonb_build_object('draft', draft) into result from public.ai_word_drafts
      where token = p_token and owner_id = auth.uid() and expires_at > now();
  elsif p_action = 'cancel' then
    delete from public.ai_word_drafts where token = p_token and owner_id = auth.uid()
      returning '{"cancelled":true}'::jsonb into result;
  end if;
  return result;
end
$$;
revoke all on function public.ai_word_draft(text, uuid, text, jsonb) from public;
grant execute on function public.ai_word_draft(text, uuid, text, jsonb) to authenticated, anon;
