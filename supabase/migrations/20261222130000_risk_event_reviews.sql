-- Clinician review of risk signals. Additive: deployed code keeps working
-- before and after this migration.
--
-- Until now nothing ever moved risk_events out of `open`, so one critical event
-- kept a patient in "acute" for good. A clinician can now acknowledge a signal
-- while the patient has no open session, with a mandatory note, and reopen it.
--
-- Notes live in their own table because patients can read their own risk_events
-- rows; this table is readable by clinicians only.
create table public.risk_event_reviews (
  id uuid primary key default gen_random_uuid(),
  risk_event_id uuid not null references public.risk_events(id) on delete cascade,
  action text not null check (action in ('acknowledged','reopened')),
  note text not null check (char_length(note) between 3 and 1000),
  reviewed_by uuid references auth.users(id) on delete set null,
  created_at timestamptz not null default clock_timestamp()
);
create index risk_event_reviews_event_recent on public.risk_event_reviews(risk_event_id, created_at desc);
create index risk_event_reviews_reviewer on public.risk_event_reviews(reviewed_by);

alter table public.risk_event_reviews enable row level security;
revoke all on public.risk_event_reviews from public, anon, authenticated;
grant select on public.risk_event_reviews to authenticated;
grant all on public.risk_event_reviews to service_role;
create policy risk_event_reviews_read_clinician on public.risk_event_reviews
  for select to authenticated using ((select public.is_clinician()));

comment on table public.risk_event_reviews is
  'Append-only clinician decisions on risk signals. Written only by review_risk_event; never visible to patients.';

create function public.review_risk_event(p_event_id uuid, p_action text, p_note text)
returns void language plpgsql security definer set search_path = public, pg_temp as $$
declare
  event public.risk_events%rowtype;
  clean_note text := btrim(p_note);
begin
  if auth.uid() is null or not public.is_clinician() then
    raise exception 'Clinician required' using errcode = '42501';
  end if;
  if p_action is null or p_action not in ('acknowledged','reopened') then
    raise exception 'Invalid action' using errcode = '23514';
  end if;
  if clean_note is null or char_length(clean_note) not between 3 and 1000 then
    raise exception 'Note required' using errcode = '23514';
  end if;
  select * into event from public.risk_events where id = p_event_id for update;
  if not found then
    raise exception 'Risk event not found' using errcode = '23514';
  end if;
  -- The chat rebuilds its context every turn: never lower a signal while the
  -- patient is in any open session.
  if p_action = 'acknowledged' and exists (
    select 1 from public.clinical_sessions where user_id = event.user_id and status <> 'closed'
  ) then
    raise exception 'Session still open' using errcode = '23514';
  end if;
  if (p_action = 'acknowledged' and event.status <> 'open')
    or (p_action = 'reopened' and event.status <> 'acknowledged') then
    raise exception 'Risk event already changed; reload' using errcode = '23514';
  end if;
  update public.risk_events
    set status = case when p_action = 'acknowledged' then 'acknowledged'::public.risk_status else 'open'::public.risk_status end,
        acknowledged_at = case when p_action = 'acknowledged' then now() end
    where id = event.id;
  insert into public.risk_event_reviews(risk_event_id, action, note, reviewed_by)
    values (event.id, p_action, clean_note, auth.uid());
end $$;
revoke all on function public.review_risk_event(uuid, text, text) from public, anon;
grant execute on function public.review_risk_event(uuid, text, text) to authenticated;
