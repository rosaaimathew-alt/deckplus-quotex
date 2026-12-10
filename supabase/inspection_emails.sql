-- County permit / inspection emails read from the company's inspection inbox
-- (Settings › Inspection inbox, api/_inspection-inbox.js). The server writes
-- them with the service key; the office can read their own company's.
create table if not exists public.inspection_emails (
  id           uuid primary key default gen_random_uuid(),
  org_id       uuid not null,
  gmail_id     text not null,
  from_addr    text,
  subject      text,
  received_at  timestamptz,
  body         text,
  job_id       text,                 -- the job it was matched to, once matched
  created_at   timestamptz not null default now(),
  unique (org_id, gmail_id)
);
create index if not exists inspection_emails_org_received on public.inspection_emails (org_id, received_at desc);

alter table public.inspection_emails enable row level security;
drop policy if exists inspection_emails_read on public.inspection_emails;
create policy inspection_emails_read on public.inspection_emails
  for select to authenticated using (org_id = public.auth_org());
