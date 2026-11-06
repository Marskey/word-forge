-- Optional metadata inside existing enrichment; no rewriting words or schedules.
begin;
create function public.word_forms_valid(value jsonb) returns boolean
language plpgsql immutable set search_path = pg_catalog as $$
declare item jsonb; ids text[] := '{}'; identity_key text;
begin
  if value is null then return true; end if;
  if jsonb_typeof(value) <> 'array' then return false; end if;
  if jsonb_array_length(value) > 40 then return false; end if;
  for item in select * from jsonb_array_elements(value) loop
    if not coalesce(jsonb_typeof(item) = 'object'
      and jsonb_typeof(item->'lemma') = 'string' and length(item->>'lemma') between 1 and 100
      and item->>'relation' in ('inflection', 'derived', 'base')
      and jsonb_typeof(item->'label') = 'string' and length(item->>'label') <= 120
      and jsonb_typeof(item->'partOfSpeech') = 'string' and length(item->>'partOfSpeech') <= 80
      and jsonb_typeof(item->'source') = 'object'
      and jsonb_typeof(item->'source'->'name') = 'string'
      and jsonb_typeof(item->'source'->'url') = 'string', false) then return false; end if;
    identity_key := concat_ws(':', item->>'relation', item->>'lemma', item->>'partOfSpeech');
    if identity_key = any(ids) then return false; end if;
    ids := array_append(ids, identity_key);
  end loop;
  return true;
end;
$$;
alter table public.words add constraint words_word_forms_shape
  check (public.word_forms_valid(enrichment->'wordForms'));
commit;
