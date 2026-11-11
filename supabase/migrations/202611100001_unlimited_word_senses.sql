-- Preserve every dictionary sense; keep field validation and unique IDs.
begin;
create or replace function public.word_senses_valid(value jsonb) returns boolean
language plpgsql immutable set search_path = pg_catalog as $$
declare item jsonb; ids text[] := '{}';
begin
  if jsonb_typeof(value) <> 'array' then return false; end if;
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
commit;
