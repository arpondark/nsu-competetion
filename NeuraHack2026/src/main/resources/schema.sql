-- NeuraHack 2026 schema (BACKEND.md section 5). Runs at every startup; idempotent.
-- Every data table carries `source` (sample | generated | scenario_a..e | holdout | upload).

create table if not exists dma (
  dma_id text primary key, name text not null, zone_code text not null,
  centroid_lat double precision, centroid_lon double precision,
  population_est int, pipe_km_est double precision, parent_dma_id text,
  boundary_geojson jsonb, source text not null default 'sample'
);

create table if not exists dma_metrics (
  dma_id text not null references dma, ts timestamptz not null,
  metered_consumption_kl double precision, night_flow_kl_h double precision not null,
  inflow_kl double precision, apparent_loss_kl double precision,
  data_quality_flags text[] not null, ground_truth_tag text,          -- ground truth: tests/validation only
  is_synthetic boolean not null default false, source text not null,
  ingested_at timestamptz not null default now(),
  primary key (dma_id, ts)
);

create table if not exists metric_flag_overlay (
  dma_id text not null references dma, ts timestamptz not null,
  data_quality_flags text[] not null, source text not null,
  primary key (dma_id, ts)
);

create table if not exists feed_status (
  sensor_id text primary key, dma_id text not null references dma,
  feed_status text not null check (feed_status in ('live','stale','offline')),
  last_live_at timestamptz, source text not null
);

create table if not exists system_flags (key text primary key, value text not null);

create table if not exists pressure_events (
  event_id text primary key, dma_id text not null references dma,
  ts_start timestamptz not null, ts_end timestamptz,
  severity text not null, pressure_kpa double precision, sensor_id text, feed_status text,
  source text not null
);

create table if not exists citizen_reports (
  report_id text primary key, ts timestamptz not null, channel text not null,
  text text not null, language text not null, landmark text, dma_id_hint text,
  lat double precision, lon double precision, duplicate_of text,
  source text not null
);

create table if not exists work_orders (
  wo_id text primary key, dma_id text not null references dma,
  opened_at timestamptz not null, type text not null, status text not null,
  priority_hint text, sla_hours_remaining double precision, assignee_role text,
  closed_at timestamptz, resolution_code text, notes text, source text not null
);

create table if not exists critical_sites (site_id text primary key, name text, site_type text,
  dma_id text references dma, lat double precision, lon double precision);

create table if not exists crews (crew_id text primary key, crew_name text, crew_type text, assignee_role text,
  shift text, shift_start timestamptz, shift_end timestamptz, status text,
  base_zone_code text, max_jobs_per_shift int);

create table if not exists landmark_gazetteer (landmark_id text primary key, landmark text not null,
  aliases text[] not null, dma_id text references dma, lat double precision, lon double precision);

create table if not exists ingest_batch (
  batch_id uuid primary key, file_name text not null, entity text not null, source text not null,
  started_at timestamptz not null, accepted int not null, rejected int not null
);

create table if not exists ingest_rejects (
  id bigserial primary key, batch_id uuid references ingest_batch, file_name text not null,
  row_number int not null, reason_code text not null, reason_detail text not null,
  raw_row text not null, rejected_at timestamptz not null default now()
);

create table if not exists ranking_run (
  run_id uuid primary key, sim_now timestamptz not null, computed_at timestamptz not null,
  policy_version text not null, trigger text not null, fallback_used boolean not null,
  duration_ms int not null
);

create table if not exists ranking_item (
  run_id uuid references ranking_run on delete cascade, dma_id text references dma,
  rank int not null, priority_score double precision not null, confidence double precision not null,
  risk_type text not null, review_required boolean not null,
  assessment jsonb not null,
  primary key (run_id, dma_id)
);

alter table ranking_item alter column confidence drop not null;
alter table feed_status add column if not exists effective_at timestamptz;

create sequence if not exists python_checkpoint_revision;
create table if not exists python_checkpoint (
  timeline_id uuid not null,
  replay_at timestamptz not null,
  revision bigint not null,
  assessments jsonb not null,
  primary key (timeline_id, replay_at)
);

create table if not exists cases (
  case_id text primary key,
  dma_id text not null references dma, wo_id text references work_orders,
  status text not null,
  owner_role text, assigned_crew_id text references crews, sent_to text,
  next_step text, opened_from_run uuid, created_at timestamptz not null, updated_at timestamptz not null,
  closed_at timestamptz, resolution_code text
);

create table if not exists case_audit (
  id bigserial primary key, case_id text references cases, wo_id text,
  actor_role text not null, action text not null, from_status text, to_status text,
  note text, sim_time timestamptz not null, wall_time timestamptz not null default now()
);

create index if not exists idx_ranking_run_computed on ranking_run (computed_at desc);
create index if not exists idx_case_audit_case on case_audit (case_id);
create index if not exists idx_ingest_rejects_batch on ingest_rejects (batch_id);
