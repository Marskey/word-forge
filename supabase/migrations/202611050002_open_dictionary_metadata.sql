-- Preserve open-content attribution and paired pronunciation metadata when
-- the online client is implemented. Does not enable cloud sync by itself.
begin;

alter table public.words drop constraint words_content_source_check;
alter table public.words add constraint words_content_source_check
  check (content_source in ('user', 'dictionary'));
alter table public.words add column enrichment jsonb;
alter table public.words add constraint words_enrichment_shape check (
  enrichment is null or coalesce(
    jsonb_typeof(enrichment) = 'object'
    and enrichment->>'lemma' = lemma
    and length(enrichment->>'entryId') between 1 and 300
    and jsonb_typeof(enrichment->'sources') = 'object'
    and octet_length(enrichment::text) <= 30000,
    false
  )
);
alter table public.words add constraint words_dictionary_attribution
  check (content_source <> 'dictionary' or enrichment is not null);

-- Keep audio_source's browser-tts baseline until the sync client explicitly
-- maps this optional paired recording metadata. Audio bytes are never stored.
comment on column public.words.enrichment is
  'Open dictionary text credits, license URLs, modification markers and paired pronunciation metadata. No audio bytes or MW licensed payloads.';

commit;
