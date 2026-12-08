-- ── Print jobs: packets sent straight to the office printer ─────────────────
-- A browser prints every page on the one paper picked in its print window, so
-- the crew packets (src/components/CrewPackets.jsx) go to the printer another
-- way: the app saves each part as a PDF in the job's folder of the private
-- 'job-photos' bucket (<org>/job-<proposal>/print-…pdf) and adds a row here
-- saying which paper each part goes on. The Deck Plus print helper on the
-- office computer (public/print/) asks /api/booking?print=next for waiting
-- jobs, prints each part on its own paper (letter, 11×17) at actual size, and
-- reports back (?print=done). The helper's key is kept hashed in app_kv
-- ('print-agent:<sha256>' → { orgId }).
-- Idempotent: safe to re-run.

create table if not exists print_jobs (
  id          uuid primary key default gen_random_uuid(),
  org_id      uuid not null default auth_org() references orgs(id) on delete cascade,
  created_by  uuid default auth.uid(),
  created_at  timestamptz not null default now(),
  title       text not null default '',
  files       jsonb not null default '[]'::jsonb,   -- [{ path, media: 'letter' | 'tabloid' | '<w>x<h>in' }]
  status      text not null default 'pending',      -- pending → sent → printed | failed | cancelled
  error       text,
  done_at     timestamptz
);
create index if not exists print_jobs_waiting on print_jobs (org_id, created_at) where status = 'pending';
alter table print_jobs enable row level security;

drop policy if exists print_jobs_add on print_jobs;
drop policy if exists print_jobs_read on print_jobs;
drop policy if exists print_jobs_cancel on print_jobs;
create policy print_jobs_add on print_jobs for insert to authenticated
  with check (org_id = auth_org() and created_by = auth.uid());
create policy print_jobs_read on print_jobs for select to authenticated
  using (org_id = auth_org() and created_by = auth.uid());
-- the sender may cancel a job that hasn't gone to the printer yet
create policy print_jobs_cancel on print_jobs for update to authenticated
  using (org_id = auth_org() and created_by = auth.uid() and status = 'pending')
  with check (org_id = auth_org() and created_by = auth.uid() and status in ('pending', 'cancelled'));
