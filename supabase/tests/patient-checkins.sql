\set ON_ERROR_STOP on
-- Aislado: se ejecuta en una transacción que se deshace.
begin;
insert into auth.users(id) values('91000000-0000-0000-0000-000000000001'),('91000000-0000-0000-0000-000000000002'),('91000000-0000-0000-0000-000000000003');
insert into user_profiles(user_id,role) values
 ('91000000-0000-0000-0000-000000000001','patient'),('91000000-0000-0000-0000-000000000002','patient'),('91000000-0000-0000-0000-000000000003','clinician')
 on conflict(user_id) do update set role=excluded.role;
insert into conversations(id,user_id) values('92000000-0000-0000-0000-000000000001','91000000-0000-0000-0000-000000000001');
insert into clinical_sessions(id,conversation_id,user_id,status) values('93000000-0000-0000-0000-000000000001','92000000-0000-0000-0000-000000000001','91000000-0000-0000-0000-000000000001','closed');
insert into assessments(id,user_id,session_id,assessment_type,status,summary_json,reviewed_by,reviewed_at) values
 ('94000000-0000-0000-0000-000000000001','91000000-0000-0000-0000-000000000001','93000000-0000-0000-0000-000000000001','closure','reviewed_confirmed','{"proposed_tasks":[]}','91000000-0000-0000-0000-000000000003',now());
insert into patient_tasks(id,user_id,acordada_en_session_id,acordada_en_assessment_id,descripcion,estado) values
 ('95000000-0000-0000-0000-000000000001','91000000-0000-0000-0000-000000000001','93000000-0000-0000-0000-000000000001','94000000-0000-0000-0000-000000000001','Synthetic open','pendiente'),
 ('95000000-0000-0000-0000-000000000002','91000000-0000-0000-0000-000000000001','93000000-0000-0000-0000-000000000001','94000000-0000-0000-0000-000000000001','Synthetic closed','cumplida');
create function pg_temp.checkin_denied(q text) returns void language plpgsql as $$
begin
 begin execute q; exception when insufficient_privilege or check_violation or foreign_key_violation then return; end;
 raise exception 'Expected denial: %',q;
end $$;
grant execute on function pg_temp.checkin_denied(text) to authenticated;
create function pg_temp.today() returns date language sql as $$ select (now() at time zone 'Europe/Madrid')::date $$;
grant execute on function pg_temp.today() to authenticated;

set local role authenticated;
select set_config('request.jwt.claim.sub','91000000-0000-0000-0000-000000000001',true);
insert into patient_mood_checkins(user_id,checkin_date,mood,factors) values('91000000-0000-0000-0000-000000000001',pg_temp.today(),2,'{descanso}');
insert into patient_mood_checkins(user_id,checkin_date,mood,factors) values('91000000-0000-0000-0000-000000000001',pg_temp.today(),4,'{ocio}')
 on conflict(user_id,checkin_date) do update set user_id=excluded.user_id,checkin_date=excluded.checkin_date,mood=excluded.mood,factors=excluded.factors;
do $$ begin if (select array_agg(mood) from patient_mood_checkins)<>array[4]::smallint[] then raise exception 'one check-in per day'; end if; end $$;
select pg_temp.checkin_denied($q$insert into patient_mood_checkins(user_id,checkin_date,mood) values('91000000-0000-0000-0000-000000000001',pg_temp.today()-1,3)$q$);
select pg_temp.checkin_denied($q$insert into patient_mood_checkins(user_id,checkin_date,mood) values('91000000-0000-0000-0000-000000000002',pg_temp.today(),3)$q$);
select pg_temp.checkin_denied($q$update patient_mood_checkins set mood=6$q$);
select pg_temp.checkin_denied($q$update patient_mood_checkins set factors='{otro}'$q$);
insert into patient_task_reports(task_id,user_id,status) values('95000000-0000-0000-0000-000000000001','91000000-0000-0000-0000-000000000001','me_cuesta');
update patient_task_reports set status='hecho';
select pg_temp.checkin_denied($q$insert into patient_task_reports(task_id,user_id,status) values('95000000-0000-0000-0000-000000000002','91000000-0000-0000-0000-000000000001','hecho')$q$);
do $$ begin if (select estado from patient_tasks where id='95000000-0000-0000-0000-000000000001')<>'pendiente' then raise exception 'report changed the clinician state'; end if; end $$;

select set_config('request.jwt.claim.sub','91000000-0000-0000-0000-000000000002',true);
do $$ declare n integer; begin
 if exists(select 1 from patient_mood_checkins) or exists(select 1 from patient_task_reports) then raise exception 'cross-patient read'; end if;
 delete from patient_mood_checkins; get diagnostics n=row_count; if n<>0 then raise exception 'cross-patient delete'; end if;
 update patient_task_reports set status='a_medias'; get diagnostics n=row_count; if n<>0 then raise exception 'cross-patient update'; end if;
end $$;
select pg_temp.checkin_denied($q$insert into patient_task_reports(task_id,user_id,status) values('95000000-0000-0000-0000-000000000001','91000000-0000-0000-0000-000000000002','hecho')$q$);

select set_config('request.jwt.claim.sub','91000000-0000-0000-0000-000000000003',true);
do $$ begin if (select count(*) from patient_mood_checkins)<>1 or (select count(*) from patient_task_reports)<>1 then raise exception 'clinician read'; end if; end $$;
select pg_temp.checkin_denied($q$insert into patient_mood_checkins(user_id,checkin_date,mood) values('91000000-0000-0000-0000-000000000003',pg_temp.today(),3)$q$);

set local role anon;
select pg_temp.checkin_denied($q$select 1 from patient_mood_checkins$q$);
reset role;
delete from auth.users where id='91000000-0000-0000-0000-000000000001';
do $$ begin if exists(select 1 from patient_mood_checkins) or exists(select 1 from patient_task_reports) then raise exception 'erasure left check-ins'; end if; end $$;
rollback;
