-- FDY-377 harness stub: the live tables AOA-01 reads (minimum columns).
create table public.source_registry (
  source_key text primary key, name text, fetcher text, subsystem text, status text not null default 'active',
  cadence text, expected_cadence interval, feed_url text, access_method text,
  last_fetch_at timestamptz, last_ok_at timestamptz, last_artifact_at timestamptz, last_downstream_at timestamptz,
  consecutive_failures int not null default 0, idf_domains text[], idf_subdomains text[] default '{}',
  updated_at timestamptz not null default now());
create table public.faraday_subdomains (subdomain_code text primary key, domain_code text, display_name text, theme_tags text[], active boolean default true);
create table public.automation_health_log (id bigserial primary key, auto_id text, crawler_id text, run_started_at timestamptz,
  run_completed_at timestamptz, artifacts_found int, artifacts_new int, artifacts_duped int, errors jsonb, success boolean, notes text);
create function public.cron_http_post(p_url text, p_body jsonb, p_secret_name text, p_timeout_ms integer, p_send_apikey boolean default true)
  returns bigint language sql as $$ select 1::bigint $$;
