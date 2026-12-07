-- ── The paint PM sees the paint a PM books ───────────────────────────────────
-- Applied after paint_role.sql and paint_crew.sql (idempotent).
--
-- A PM sends a job to paint by booking it on the Subs tab: the Paint crew, any
-- sub whose trade is painting, or a service that reads as paint / stain /
-- touch-up. Until now the paint PM could read only the bookings they made
-- themselves (data.paint, sub_tasks_paint_all), so those bookings never
-- reached the paint app. This lets the paint PM READ them (not change or
-- delete them): the service, dates, notes, client and address. Same words as
-- src/lib/paintRequests.js isPaintBooking.

drop policy if exists sub_tasks_paint_requests on public.sub_tasks;
create policy sub_tasks_paint_requests on public.sub_tasks for select using (
  org_id = (select public.auth_org())
  and (select public.auth_role()) = 'paint'
  and deleted_at is null
  and not coalesce((data->>'paint')::boolean, false)
  and (
    coalesce(data->>'trade', '') ilike '%paint%'
    or coalesce(data->>'title', '') ~* '\m(paint|painting|repaint|stain|staining|touch[ -]?ups?)\M'
  )
);
