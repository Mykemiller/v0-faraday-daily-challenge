-- Rollback for 20261201234800_fdy378_brief_feed_citability: reverses the two asserted replace()s.
-- Pre-patch pg_get_functiondef md5 = c6d156c3510588e8a3567e1432f023a3 (captured 2026-12-01 23:5x UTC); the gate asserts it.
do $mig$
declare
  v_def text := pg_get_functiondef('public.jw_brief_section_feeds(text,text,timestamptz)'::regprocedure);
  v_new text;
  a_old constant text := $a$e.payload->>'source_url' as source_url,$a$;
  a_new constant text := $a$coalesce(
             e.payload->>'source_url',
             e.payload->'payload'->>'source_url',
             case
               when e.signal_type = 'interconnection_queue_delta' then
                 (select r.url from reg r where r.source_key =
                    case upper(e.payload->'payload'->>'iso_rto') when 'ERCOT' then 'iso:ercot-gis'
                         else 'iso:' || lower(e.payload->'payload'->>'iso_rto') || '-queue' end limit 1)
               when e.signal_type = 'water_facts_delta'
                    and e.payload->'payload'->>'monitoring_location_id' ~ '^USGS-[0-9]+$' then
                 'https://waterdata.usgs.gov/monitoring-location/' || substr(e.payload->'payload'->>'monitoring_location_id', 6) || '/'
             end) as source_url,$a$;
  b_old constant text := $b$(select r.url from reg r where r.source_key = 'iso:' || lower(q.iso_rto) || '-queue' limit 1) as source_url,$b$;
  b_new constant text := $b$(select r.url from reg r where r.source_key =
              case upper(q.iso_rto) when 'ERCOT' then 'iso:ercot-gis' else 'iso:' || lower(q.iso_rto) || '-queue' end limit 1) as source_url,$b$;
begin
  if position(a_old in v_def) > 0 and position(a_new in v_def) = 0 then raise notice 'not patched'; return; end if;
  if (length(v_def) - length(replace(v_def, a_new, ''))) / length(a_new) <> 1 then raise exception 'FDY-378: anchor A not found exactly once'; end if;
  if (length(v_def) - length(replace(v_def, b_new, ''))) / length(b_new) <> 1 then raise exception 'FDY-378: anchor B not found exactly once'; end if;
  v_new := replace(replace(v_def, a_new, a_old), b_new, b_old);
  execute v_new;
  -- gate: body patched, signature/security unchanged
  if md5(pg_get_functiondef('public.jw_brief_section_feeds(text,text,timestamptz)'::regprocedure)) <> 'c6d156c3510588e8a3567e1432f023a3' then
    raise exception 'FDY-378 rollback: body does not match the pre-patch md5';
  end if;
  if not (select prosecdef from pg_proc where oid = 'public.jw_brief_section_feeds(text,text,timestamptz)'::regprocedure) then
    raise exception 'FDY-378: SECURITY DEFINER lost';
  end if;
end
$mig$;
