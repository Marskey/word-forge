-- Additive only: existing words, scheduling state, history and RLS stay intact.
begin;
alter table public.words drop constraint words_content_source_check;
alter table public.words add constraint words_content_source_check check (content_source in ('user', 'dictionary', 'ai', 'mixed'));
alter table public.words add column part_of_speech text not null default '' check (length(part_of_speech) <= 80);
alter table public.words add column senses jsonb not null default '[]'::jsonb;

create function public.word_senses_valid(value jsonb) returns boolean
language plpgsql immutable set search_path = pg_catalog as $$
declare item jsonb; ids text[] := '{}';
begin
  if jsonb_typeof(value) <> 'array' or octet_length(value::text) > 150000 then return false; end if;
  if jsonb_array_length(value) > 12 then return false; end if;
  for item in select * from jsonb_array_elements(value) loop
    if jsonb_typeof(item) <> 'object' then return false; end if;
    if not coalesce(jsonb_typeof(item->'id') = 'string' and length(item->>'id') between 1 and 300
      and jsonb_typeof(item->'partOfSpeech') = 'string' and length(item->>'partOfSpeech') <= 80
      and jsonb_typeof(item->'definition') = 'string' and length(item->>'definition') <= 1000
      and jsonb_typeof(item->'meaningZh') = 'string' and length(item->>'meaningZh') <= 500
      and jsonb_typeof(item->'exampleText') = 'string' and length(item->>'exampleText') <= 2000
      and jsonb_typeof(item->'exampleTranslation') = 'string' and length(item->>'exampleTranslation') <= 2000
      and jsonb_typeof(item->'sources') = 'object', false) then return false; end if;
    if item->>'id' = any(ids) then return false; end if;
    ids := array_append(ids, item->>'id');
  end loop;
  return true;
end;
$$;
alter table public.words add constraint words_senses_shape check (public.word_senses_valid(senses));
comment on column public.words.senses is 'Independent bilingual senses with POS, matching examples and field-level dictionary/AI provenance. Legacy words use [] and scalar fields. No audio bytes.';
commit;
