-- FDY-378 · AOA-02 prerequisite: make jw_brief_section_feeds surface the source URLs it already has.
-- Patches the DEPLOYED body with asserted replace() (repo rule: never retype a deployed function).
--   1. jw_signal_events: idf_bridge events nest source_url at payload->'payload'; read both levels.
--   2. interconnection_queue_delta events: the ISO's own queue publication (same registry rows the
--      ref_ferc_queue branch already cites), plus ERCOT → 'iso:ercot-gis' (the GIS report; ERCOT has
--      no 'iso:ercot-queue' key, so ERCOT rows were uncitable in BOTH branches).
--   3. water_facts_delta events: the gauge's own page, https://waterdata.usgs.gov/monitoring-location/<site>/
--      (verified 200 for a browser UA, 2026-12-01; the USGS- prefixed form 403s).
-- Not changed, deliberately: moratorium_inventory_delta / opposition_moratorium (the inventory carries
-- no source URL at all) and facility observations (URLs are non-government hosts) stay uncitable —
-- the citation allowlist is the canon, not something to loosen here.
-- Rollback: docs/aoa02/rollback-20261201234800.sql (re-creates the pre-patch body captured there).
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
  if position(a_new in v_def) > 0 then raise notice 'already patched'; return; end if;
  if (length(v_def) - length(replace(v_def, a_old, ''))) / length(a_old) <> 1 then raise exception 'FDY-378: anchor A not found exactly once'; end if;
  if (length(v_def) - length(replace(v_def, b_old, ''))) / length(b_old) <> 1 then raise exception 'FDY-378: anchor B not found exactly once'; end if;
  v_new := replace(replace(v_def, a_old, a_new), b_old, b_new);
  execute v_new;
  -- gate: body patched, signature/security unchanged
  if position('waterdata.usgs.gov/monitoring-location' in pg_get_functiondef('public.jw_brief_section_feeds(text,text,timestamptz)'::regprocedure)) = 0 then
    raise exception 'FDY-378: patch did not land';
  end if;
  if not (select prosecdef from pg_proc where oid = 'public.jw_brief_section_feeds(text,text,timestamptz)'::regprocedure) then
    raise exception 'FDY-378: SECURITY DEFINER lost';
  end if;
end
$mig$;
