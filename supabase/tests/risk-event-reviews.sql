\set ON_ERROR_STOP on
-- Clinician acknowledgement of risk signals. Self-contained and rolled back.
begin;
create function pg_temp.must_deny_review(statement text) returns void language plpgsql as $$
begin
 begin
  execute statement;
 exception when insufficient_privilege or check_violation then return;
 end;
 raise exception 'SECURITY REGRESSION: accepted %', statement;
end $$;
insert into auth.users(id) values
 ('a0000000-0000-0000-0000-000000000001'),('a0000000-0000-0000-0000-000000000003');
update user_profiles set role='clinician' where user_id='a0000000-0000-0000-0000-000000000003';
insert into conversations(id,user_id,status) values
 ('a1000000-0000-0000-0000-000000000001','a0000000-0000-0000-0000-000000000001','closed'),
 ('a1000000-0000-0000-0000-000000000002','a0000000-0000-0000-0000-000000000001','active');
insert into clinical_sessions(id,conversation_id,user_id,status,closed_at,closure_reason) values
 ('a2000000-0000-0000-0000-000000000001','a1000000-0000-0000-0000-000000000001','a0000000-0000-0000-0000-000000000001','closed',now()-interval '1 day','user_request'),
 ('a2000000-0000-0000-0000-000000000002','a1000000-0000-0000-0000-000000000002','a0000000-0000-0000-0000-000000000001','open',null,null);
insert into risk_events(id,user_id,session_id,conversation_id,source_type,risk_type,severity) values
 ('a3000000-0000-0000-0000-000000000001','a0000000-0000-0000-0000-000000000001','a2000000-0000-0000-0000-000000000001','a1000000-0000-0000-0000-000000000001','questionnaire','suicidal_ideation','critical'),
 ('a3000000-0000-0000-0000-000000000002','a0000000-0000-0000-0000-000000000001','a2000000-0000-0000-0000-000000000002','a1000000-0000-0000-0000-000000000002','conversation','suicidal_ideation','high');

set local role anon;
select pg_temp.must_deny_review($q$select review_risk_event('a3000000-0000-0000-0000-000000000001','acknowledged','nota')$q$);
reset role;
set local role authenticated;
select set_config('request.jwt.claim.sub','a0000000-0000-0000-0000-000000000001',true);
select pg_temp.must_deny_review($q$select review_risk_event('a3000000-0000-0000-0000-000000000001','acknowledged','nota')$q$);
select set_config('request.jwt.claim.sub','a0000000-0000-0000-0000-000000000003',true);
do $$ begin
 if not exists(select 1 from jsonb_array_elements(get_clinician_inbox_page(0,100,false)->'rows') r where r->>'sessionId'='a2000000-0000-0000-0000-000000000001' and r->>'riskState'='acute') then raise exception 'expected acute before review'; end if;
end $$;
select pg_temp.must_deny_review($q$select review_risk_event('a3000000-0000-0000-0000-000000000001','acknowledged','  a ')$q$);
select pg_temp.must_deny_review($q$select review_risk_event('a3000000-0000-0000-0000-000000000001','acknowledged',null)$q$);
select pg_temp.must_deny_review($q$select review_risk_event('a3000000-0000-0000-0000-000000000001','closed','nota')$q$);
select pg_temp.must_deny_review($q$select review_risk_event('a3000000-0000-0000-0000-000000000001','reopened','nota')$q$);
select pg_temp.must_deny_review($q$select review_risk_event('a3000000-0000-0000-0000-000000000002','acknowledged','sesión abierta')$q$);
select pg_temp.must_deny_review($q$update risk_events set status='closed' where id='a3000000-0000-0000-0000-000000000001'$q$);
select pg_temp.must_deny_review($q$insert into risk_event_reviews(risk_event_id,action,note) values('a3000000-0000-0000-0000-000000000001','acknowledged','directa')$q$);
-- Signal of a closed session, but the patient is talking in another one.
select pg_temp.must_deny_review($q$select review_risk_event('a3000000-0000-0000-0000-000000000001','acknowledged','otra sesión abierta')$q$);
reset role;
update clinical_sessions set status='closed',closed_at=now()-interval '2 days',closure_reason='user_request' where id='a2000000-0000-0000-0000-000000000002';
set local role authenticated;
select review_risk_event('a3000000-0000-0000-0000-000000000001','acknowledged','  Valorado por teléfono  ');
select pg_temp.must_deny_review($q$select review_risk_event('a3000000-0000-0000-0000-000000000001','acknowledged','otra vez')$q$);
do $$ begin
 if not exists(select 1 from risk_events where id='a3000000-0000-0000-0000-000000000001' and status='acknowledged' and acknowledged_at is not null) then raise exception 'event not acknowledged'; end if;
 if not exists(select 1 from risk_event_reviews where risk_event_id='a3000000-0000-0000-0000-000000000001' and note='Valorado por teléfono' and reviewed_by='a0000000-0000-0000-0000-000000000003') then raise exception 'review not recorded'; end if;
 -- The other, still open, high signal keeps the patient on watch.
 if not exists(select 1 from jsonb_array_elements(get_clinician_inbox_page(0,100,false)->'rows') r where r->>'sessionId'='a2000000-0000-0000-0000-000000000001' and r->>'riskState'='watch') then raise exception 'risk state did not follow the review'; end if;
end $$;
-- The patient still reads the event, never the note.
select set_config('request.jwt.claim.sub','a0000000-0000-0000-0000-000000000001',true);
do $$ begin
 if exists(select 1 from risk_event_reviews) then raise exception 'private note exposed to the patient'; end if;
end $$;
select set_config('request.jwt.claim.sub','a0000000-0000-0000-0000-000000000003',true);
select review_risk_event('a3000000-0000-0000-0000-000000000001','reopened','Marcada por error');
do $$ begin
 if not exists(select 1 from risk_events where id='a3000000-0000-0000-0000-000000000001' and status='open' and acknowledged_at is null) then raise exception 'event not reopened'; end if;
 if (select count(*) from risk_event_reviews where risk_event_id='a3000000-0000-0000-0000-000000000001')<>2 then raise exception 'history lost'; end if;
end $$;
rollback;
