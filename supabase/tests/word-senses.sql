do $$
declare senses jsonb;
begin
  select jsonb_agg(jsonb_build_object('id', 'sense-' || i, 'partOfSpeech', 'noun',
    'definition', repeat('d', 1000), 'meaningZh', '释义', 'exampleText', repeat('e', 1000),
    'exampleTranslation', '例句翻译', 'sources', '{}'::jsonb)) into senses from generate_series(1, 100) i;
  if not public.word_senses_valid(senses) then raise exception 'all 100 senses must be accepted'; end if;
  if public.word_senses_valid(senses || senses) then raise exception 'duplicate sense IDs must still be rejected'; end if;
  if public.word_senses_valid(jsonb_set(senses, '{0,definition}', to_jsonb(repeat('d', 1001)))) then
    raise exception 'oversized individual fields must still be rejected';
  end if;
  if public.word_senses_valid('{}'::jsonb) then raise exception 'non-array senses must still be rejected'; end if;
end;
$$;
