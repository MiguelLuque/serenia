-- Lo que la persona registra entre sesiones: cómo está de ánimo y cómo lleva
-- sus acuerdos. Aditiva: el código desplegado no usa estas tablas.
--
-- Sin texto libre a propósito. Nadie vigila estos registros en tiempo real, y
-- un campo abierto invitaría a pedir ayuda en un sitio que nadie lee.
create table patient_mood_checkins (
 id uuid primary key default gen_random_uuid(),
 user_id uuid not null references auth.users(id) on delete cascade,
 checkin_date date not null,
 mood smallint not null check(mood between 1 and 5),
 factors text[] not null default '{}'
  check(cardinality(factors)<=8 and factors <@ array['descanso','trabajo','familia','relaciones','salud','dinero','soledad','ocio']::text[]),
 created_at timestamptz not null default now(),
 updated_at timestamptz not null default now(),
 constraint patient_mood_checkins_one_per_day unique(user_id,checkin_date)
);

-- Lo que dice la persona de cada acuerdo. No cambia patient_tasks.estado, que
-- sigue siendo una valoración del profesional al revisar la sesión.
alter table patient_tasks add constraint patient_tasks_id_owner unique(id,user_id);
create table patient_task_reports (
 task_id uuid primary key,
 user_id uuid not null,
 status text not null check(status in ('hecho','a_medias','me_cuesta')),
 created_at timestamptz not null default now(),
 updated_at timestamptz not null default now(),
 constraint patient_task_reports_owner foreign key(task_id,user_id) references patient_tasks(id,user_id) on delete cascade
);
create index patient_task_reports_user on patient_task_reports(user_id);

create trigger trg_patient_mood_checkins_updated_at before update on patient_mood_checkins
 for each row execute function set_updated_at();
create trigger trg_patient_task_reports_updated_at before update on patient_task_reports
 for each row execute function set_updated_at();

alter table patient_mood_checkins enable row level security;
alter table patient_task_reports enable row level security;
revoke all on patient_mood_checkins,patient_task_reports from public,anon,authenticated;
grant select,delete on patient_mood_checkins,patient_task_reports to authenticated;
grant insert(user_id,checkin_date,mood,factors),update(user_id,checkin_date,mood,factors) on patient_mood_checkins to authenticated;
grant insert(task_id,user_id,status),update(task_id,user_id,status) on patient_task_reports to authenticated;
grant all on patient_mood_checkins,patient_task_reports to service_role;

create policy patient_mood_checkins_read on patient_mood_checkins for select to authenticated
 using(user_id=(select auth.uid()) or (select is_clinician()));
-- Solo se escribe el día en curso (hora de Madrid, como el resto de la app).
create policy patient_mood_checkins_insert on patient_mood_checkins for insert to authenticated
 with check(user_id=(select auth.uid()) and not (select is_clinician()) and checkin_date=(now() at time zone 'Europe/Madrid')::date);
create policy patient_mood_checkins_update on patient_mood_checkins for update to authenticated
 using(user_id=(select auth.uid()) and checkin_date=(now() at time zone 'Europe/Madrid')::date)
 with check(user_id=(select auth.uid()) and not (select is_clinician()) and checkin_date=(now() at time zone 'Europe/Madrid')::date);
create policy patient_mood_checkins_delete on patient_mood_checkins for delete to authenticated
 using(user_id=(select auth.uid()));

create policy patient_task_reports_read on patient_task_reports for select to authenticated
 using(user_id=(select auth.uid()) or (select is_clinician()));
-- Solo sobre acuerdos propios que el profesional mantiene abiertos.
create policy patient_task_reports_insert on patient_task_reports for insert to authenticated
 with check(user_id=(select auth.uid()) and not (select is_clinician())
  and exists(select 1 from patient_tasks t where t.id=task_id and t.user_id=(select auth.uid()) and t.estado in ('pendiente','parcial')));
create policy patient_task_reports_update on patient_task_reports for update to authenticated
 using(user_id=(select auth.uid()))
 with check(user_id=(select auth.uid()) and not (select is_clinician())
  and exists(select 1 from patient_tasks t where t.id=task_id and t.user_id=(select auth.uid()) and t.estado in ('pendiente','parcial')));
create policy patient_task_reports_delete on patient_task_reports for delete to authenticated
 using(user_id=(select auth.uid()));
