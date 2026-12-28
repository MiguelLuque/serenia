#!/usr/bin/env python3
"""Portable PostgreSQL regression harness. No remote URLs, volumes or patient data.

Uses the locally installed postgres:17.6-bookworm image. auth.uid() is a test
shim, not a test of GoTrue/JWT/PostgREST. Each migration is its own transaction.
"""
import argparse
import pathlib
import subprocess
import uuid
import json
import shutil
import hashlib
import sys
from concurrent.futures import ThreadPoolExecutor
from chat_lease_regression import run_chat_lease_regressions
from chat_turn_resolution_regression import run_chat_turn_resolution_regressions
from chat_view_close_concurrency import run_chat_view_close_concurrency
from database_test_processes import cleanup_container, finish_query_session, run_timed_process

ROOT = pathlib.Path(__file__).resolve().parents[1]
parser = argparse.ArgumentParser()
parser.add_argument('--baseline-security', action='store_true', help='Historical baseline without the two nonportable data operations or hardening migration')
parser.add_argument('--baseline-chat', action='store_true', help='Historical pre-Task-2 chat schema; excludes Task 2 migration and assertions')
parser.add_argument('--baseline-flows', action='store_true', help='Historical baseline without Task 2 schema-dependent assertions')
parser.add_argument('--profile-history', action='store_true', help='Focused profile history regression on the full migrated ephemeral schema')
parser.add_argument('--safety-red', action='store_true', help='Focused Task 2 RED check: replay all migrations except conversation_safety_answer and run its SQL assertions')
args = parser.parse_args()
historical_baseline = args.baseline_security or args.baseline_chat or args.baseline_flows
if args.safety_red and (historical_baseline or args.profile_history):
    parser.error('--safety-red cannot be combined with a historical baseline or --profile-history')
name = 'serenia-sql-test-' + uuid.uuid4().hex[:12]
container_started = False
container_start_attempted = False

def docker(*argv, sql=None, check=True, timeout=None):
    executable = ['rtk', 'proxy', 'docker'] if shutil.which('rtk') else ['docker']
    command = [*executable, *argv]
    if timeout is None:
        result = subprocess.run(command, input=sql, text=True, capture_output=True)
    else:
        result = run_timed_process(command, input_text=sql, timeout=timeout)
    if check and result.returncode:
        raise RuntimeError('Docker failed (exit ' + str(result.returncode) + '):\n' + result.stdout + result.stderr)
    return result

def query(sql, timeout=None):
    result = docker('exec', '-i', name, 'psql', '-X', '-q', '-v', 'ON_ERROR_STOP=1', '-U', 'postgres', sql=sql, check=False, timeout=timeout)
    if result.returncode:
        raise RuntimeError(result.stdout + result.stderr)
    return result.stdout

def open_query_session(sql):
    executable = ['rtk', 'proxy', 'docker'] if shutil.which('rtk') else ['docker']
    process = subprocess.Popen(
        [*executable, 'exec', '-i', name, 'psql', '-X', '-q', '-v', 'ON_ERROR_STOP=1', '-U', 'postgres'],
        stdin=subprocess.PIPE, stdout=subprocess.DEVNULL, stderr=subprocess.PIPE, text=True, bufsize=1,
        start_new_session=True,
    )
    if process.stdin is None:
        raise RuntimeError('Could not open the PostgreSQL holder input stream')
    process.stdin.write("set statement_timeout='15s'; set idle_in_transaction_session_timeout='30s';\n" + sql + '\n')
    process.stdin.flush()
    return process

try:
    container_start_attempted = True
    docker('run', '--detach', '--rm', '--name', name, '--network', 'none', '--tmpfs', '/var/lib/postgresql/data:rw', '-e', 'POSTGRES_HOST_AUTH_METHOD=trust', 'postgres:17.6-bookworm')
    container_started = True
    import time
    for _ in range(80):
        # The image's temporary initialization server uses sockets only, then
        # restarts. TCP readiness waits for the final server, avoiding a race.
        if docker('exec', name, 'pg_isready', '-h', '127.0.0.1', '-U', 'postgres', check=False).returncode == 0:
            break
        time.sleep(.25)
    else:
        raise RuntimeError('PostgreSQL startup timed out:\n' + docker('logs', name, check=False).stdout)
    query((ROOT / 'supabase/tests/bootstrap.sql').read_text())
    for path in sorted((ROOT / 'supabase/migrations').glob('*.sql')):
        if ('chat_turn_lease_fencing' in path.name or 'resolve_expired_chat_turn' in path.name) and (args.baseline_security or args.baseline_chat or args.baseline_flows):
            continue
        if 'conversation_safety_answer' in path.name and (args.safety_red or historical_baseline):
            continue
        if 'profile_memory_safety_and_revocation_hardening' in path.name and (args.safety_red or historical_baseline):
            continue
        if args.baseline_flows and 'patient_flows_acceptance' in path.name:
            continue
        if args.baseline_security and (path.name.startswith('202610') or path.name.startswith('20260502000004') or path.name.startswith('20260502000005')):
            continue
        try:
            # Consolidating read policies must leave grants and every non-SELECT
            # policy role/command and predicate contract intact (normalizing only the
            # intended auth.uid() initplan rewrite).
            if 'acceptance_strict_rls_advisors' in path.name:
                invariant = """select jsonb_build_object(
                  'table_grants',(select jsonb_agg(to_jsonb(g) order by table_name,grantee,privilege_type) from information_schema.table_privileges g where table_schema='public'),
                  'column_grants',(select jsonb_agg(to_jsonb(g) order by table_name,column_name,grantee,privilege_type) from information_schema.column_privileges g where table_schema='public'),
                  'routine_grants',(select jsonb_agg(to_jsonb(g) order by specific_name,grantee,privilege_type) from information_schema.routine_privileges g where routine_schema='public'),
                  'write_policies',(select jsonb_agg(to_jsonb(p) || jsonb_build_object('qual',regexp_replace(qual, '\(\s*SELECT auth.uid\(\) AS uid\s*\)', 'auth.uid()', 'g'),'with_check',regexp_replace(with_check, '\(\s*SELECT auth.uid\(\) AS uid\s*\)', 'auth.uid()', 'g')) order by tablename,policyname) from pg_policies p where schemaname='public' and cmd<>'SELECT'))::text;"""
                before_contract = query(invariant)
            if 'robust_chat_questionnaires_recovery' in path.name:
                # New table grants must survive a hosted installation without
                # bootstrap's historical permissive default privileges.
                query('alter default privileges in schema public revoke all on tables from anon,authenticated,service_role;')
            if 'review_questionnaire_facts_immutable' in path.name:
                manifest = json.loads((ROOT / 'supabase/hosted/review-facts-forward.json').read_text())
                packet = (ROOT / manifest['packet']).read_bytes()
                if packet != path.read_bytes() or len(packet) != manifest['bytes'] or hashlib.sha256(packet).hexdigest() != manifest['sha256']:
                    raise RuntimeError('Review facts forward packet/source/manifest mismatch')
                print('PASS exact review forward packet bytes/hash/source mapping')
                signature = 'public.review_assessment_atomic(uuid,uuid,text,jsonb,text,jsonb,text)'
                contract = f"select (to_jsonb(p)-'prosrc')::text from pg_proc p where oid='{signature}'::regprocedure;"
                definition = f"select pg_get_functiondef('{signature}'::regprocedure);"
                before_metadata = query(contract)
                before_definition = query(definition)
                drifts = {
                    'body': f"do $drift$ declare d text; begin d=pg_get_functiondef('{signature}'::regprocedure); execute replace(d,E'begin\n if auth.uid()',E'begin\n -- deliberate drift\n if auth.uid()'); end $drift$;",
                    'config': f'alter function {signature} set search_path=public;',
                    'owner': f'alter function {signature} owner to service_role;',
                    'acl': f'grant execute on function {signature} to service_role;',
                    'security': f'alter function {signature} security invoker;',
                    'signature': 'create function public.review_assessment_atomic(text) returns uuid language sql as $extra$ select null::uuid $extra$;',
                }
                for label, drift in drifts.items():
                    try:
                        query('BEGIN;\n' + drift + '\n' + path.read_text() + '\nCOMMIT;')
                    except RuntimeError as error:
                        if 'Unexpected review facts forward baseline' not in str(error):
                            raise RuntimeError(f'Unexpected {label} guard failure: {error}') from error
                    else:
                        raise RuntimeError(f'Review forward accepted {label} drift')
                    if query(contract) != before_metadata or query(definition) != before_definition:
                        raise RuntimeError(f'Review {label} drift failure left partial changes')
                    if query("select count(*) from pg_proc p join pg_namespace n on n.oid=p.pronamespace where n.nspname='public' and p.proname='review_assessment_atomic';").splitlines()[2].strip() != '1':
                        raise RuntimeError('Review signature drift left an overload')
                print('PASS review forward rejects body/config/owner/ACL/security/signature drift atomically')
            if 'assessment_observed_chronology' in path.name:
                chronology_signature = 'public.get_clinician_inbox_page(integer,integer,boolean)'
                chronology_contract = f"select (to_jsonb(p)-'prosrc')::text from pg_proc p where oid='{chronology_signature}'::regprocedure;"
                chronology_definition = f"select pg_get_functiondef('{chronology_signature}'::regprocedure);"
                chronology_before_metadata = query(chronology_contract)
                chronology_before_definition = query(chronology_definition)
                drifts = {
                    'body': f"do $drift$ declare d text; begin d=pg_get_functiondef('{chronology_signature}'::regprocedure); execute replace(d,E'begin\n if auth.uid()',E'begin\n -- deliberate drift\n if auth.uid()'); end $drift$;",
                    'config': f'alter function {chronology_signature} set search_path=public;',
                    'owner': f'alter function {chronology_signature} owner to service_role;',
                    'acl': f'grant execute on function {chronology_signature} to service_role;',
                    'security': f'alter function {chronology_signature} security invoker;',
                    'volatility': f'alter function {chronology_signature} volatile;',
                    'defaults': f"do $drift$ declare d text; begin d=pg_get_functiondef('{chronology_signature}'::regprocedure); execute replace(d,'DEFAULT true','DEFAULT false'); end $drift$;",
                    'signature': 'create function public.get_clinician_inbox_page(text) returns jsonb language sql as $extra$ select null::jsonb $extra$;',
                }
                for label, drift in drifts.items():
                    try:
                        query('BEGIN;\n' + drift + '\n' + path.read_text() + '\nCOMMIT;')
                    except RuntimeError as error:
                        if 'Unexpected assessment chronology baseline' not in str(error):
                            raise RuntimeError(f'Unexpected chronology {label} guard failure: {error}') from error
                    else:
                        raise RuntimeError(f'Chronology forward accepted {label} drift')
                    if query(chronology_contract) != chronology_before_metadata or query(chronology_definition) != chronology_before_definition:
                        raise RuntimeError(f'Chronology {label} guard left partial changes')
                    if query("select count(*) from pg_proc p join pg_namespace n on n.oid=p.pronamespace where n.nspname='public' and p.proname='get_clinician_inbox_page';").splitlines()[2].strip() != '1':
                        raise RuntimeError('Chronology guard left an overload')
                print('PASS inbox chronology forward rejects body/config/owner/ACL/security/volatility/defaults/signature drift atomically')
            if 'profile_nonretryable_conflicts' in path.name:
                profile_signatures = [
                    'public.review_profile_observation(uuid,text,timestamptz)',
                    'public.start_profile_job(uuid,uuid)',
                    'public.update_profile_job(uuid,uuid,text,text)',
                ]
                profile_oids = ','.join("'" + signature + "'::regprocedure" for signature in profile_signatures)
                profile_contract = "select jsonb_agg(jsonb_build_object('metadata',to_jsonb(p)-'prosrc','definition',pg_get_functiondef(p.oid)) order by p.proname)::text from pg_proc p where oid in (" + profile_oids + ");"
                profile_before = query(profile_contract)
                for signature in profile_signatures:
                    routine_name = signature.split('.')[1].split('(')[0]
                    drifts = {
                        'body': f"do $drift$ declare d text; begin d=pg_get_functiondef('{signature}'::regprocedure); execute replace(d,E'\\ndeclare',E'\\n-- deliberate drift\\ndeclare'); end $drift$;",
                        'config': f'alter function {signature} set search_path=public;',
                        'owner': f'alter function {signature} owner to service_role;',
                        'acl': f'grant execute on function {signature} to anon;',
                        'security': f'alter function {signature} security invoker;',
                        'signature': f'create function public.{routine_name}(text) returns void language plpgsql as $extra$ begin return; end $extra$;',
                    }
                    for label, drift in drifts.items():
                        try:
                            query('BEGIN;\n' + drift + '\n' + path.read_text() + '\nCOMMIT;')
                        except RuntimeError as error:
                            if 'Unexpected profile conflict' not in str(error):
                                raise RuntimeError(f'Unexpected profile {routine_name} {label} guard failure: {error}') from error
                        else:
                            raise RuntimeError(f'Profile conflict forward accepted {routine_name} {label} drift')
                        if query(profile_contract) != profile_before:
                            raise RuntimeError(f'Profile conflict {routine_name} {label} drift left partial changes')
                        overloads = query("select count(*) from pg_proc p join pg_namespace n on n.oid=p.pronamespace where n.nspname='public' and p.proname='" + routine_name + "';")
                        if overloads.splitlines()[2].strip() != '1':
                            raise RuntimeError('Profile conflict signature drift left an overload')
                print('PASS all three profile conflict routines reject body/config/owner/ACL/security/signature drift atomically')
            if 'chat_turn_lease_fencing' in path.name:
                lease_contract = """select jsonb_agg(to_jsonb(p)-'prosrc' order by p.oid)::text
                    from pg_proc p where p.oid in (
                    'public.begin_chat_turn_after_onboarding(uuid,uuid,text,text,boolean,boolean)'::regprocedure,
                    'public.create_questionnaire_atomic(uuid,uuid,uuid,text,text,text,uuid)'::regprocedure,
                    'public.finish_chat_turn(uuid,text,uuid,jsonb,jsonb,text,text)'::regprocedure,
                    'public.close_chat_turn(uuid,text,uuid,text)'::regprocedure);"""
                lease_before_metadata = query(lease_contract)
                lease_source = path.read_text()
                lease_definition = 'public.close_chat_turn(uuid,text,uuid,text)'
                lease_drift_cases = (
                    "alter function " + lease_definition + " owner to service_role;",
                    "grant execute on function " + lease_definition + " to authenticated;",
                    "alter function " + lease_definition + " set search_path to pg_catalog;",
                    "alter function " + lease_definition + " immutable;",
                    "alter function " + lease_definition + " security definer;",
                    "create function public.close_chat_turn(uuid) returns boolean language sql as 'select false';",
                    "alter function " + lease_definition + " rename to moved_chat_close;",
                    """do $$ begin execute replace(pg_get_functiondef(
                        'public.close_chat_turn(uuid,text,uuid,text)'::regprocedure),
                        'return true;', 'return false;'); end $$;""",
                )
                lease_catalog = "select jsonb_agg(to_jsonb(p) order by p.oid)::text" + lease_contract[lease_contract.index('\n                    from pg_proc'):]
                lease_original = query(lease_catalog)
                for drift in lease_drift_cases:
                    try:
                        query('BEGIN;\n' + drift + '\n' + lease_source + '\nCOMMIT;')
                    except RuntimeError as error:
                        if 'Unexpected chat lease baseline' not in str(error):
                            raise
                    else:
                        raise RuntimeError('Chat lease guard accepted baseline drift: ' + drift)
                    if query(lease_catalog) != lease_original:
                        raise RuntimeError('Chat lease migration left changes after rejected baseline')
                try:
                    query('BEGIN;\n' + lease_source.replace(
                        'return true;', 'return false;', 1) + '\nCOMMIT;')
                except RuntimeError as error:
                    if 'Unexpected chat lease readback' not in str(error):
                        raise
                else:
                    raise RuntimeError('Chat lease guard accepted changed replacement')
                if query(lease_catalog) != lease_original:
                    raise RuntimeError('Chat lease migration left changes after rejected readback')
                print('PASS chat lease baseline/readback guards reject routine drift and roll back atomically')
            if 'resolve_expired_chat_turn' in path.name:
                try:
                    query("BEGIN;\nALTER FUNCTION public.create_questionnaire_atomic(uuid,uuid,uuid,text,text,text,uuid) SECURITY DEFINER;\n" + path.read_text() + '\nCOMMIT;')
                except RuntimeError as error:
                    if 'Unexpected chat resolution prerequisite' not in str(error):
                        raise
                else:
                    raise RuntimeError('Resolution migration accepted unfenced writer drift')
                if query("select to_regprocedure('public.resolve_expired_chat_turn(uuid,text,integer)') is null;").splitlines()[2].strip() != 't':
                    raise RuntimeError('Resolution prerequisite failure left function behind')
                try:
                    query("BEGIN;\nALTER FUNCTION public.get_chat_turn_recovery(uuid) SECURITY INVOKER;\n" + path.read_text() + '\nCOMMIT;')
                except RuntimeError as error:
                    if 'Unexpected chat recovery baseline' not in str(error):
                        raise
                else:
                    raise RuntimeError('Resolution migration accepted recovery projection drift')
                if query("select to_regprocedure('public.resolve_expired_chat_turn(uuid,text,integer)') is null;").splitlines()[2].strip() != 't':
                    raise RuntimeError('Recovery baseline failure left function behind')
                recovery_source = path.read_text()
                recovery_fragment = "'attempt',t.attempts"
                if recovery_source.count(recovery_fragment) != 1:
                    raise RuntimeError('Unexpected recovery readback test source')
                try:
                    query('BEGIN;\n' + recovery_source.replace(recovery_fragment, "'attempt',0", 1) + '\nCOMMIT;')
                except RuntimeError as error:
                    if 'Unexpected chat recovery readback' not in str(error):
                        raise
                else:
                    raise RuntimeError('Resolution migration accepted modified recovery projection')
                if query("select to_regprocedure('public.resolve_expired_chat_turn(uuid,text,integer)') is null;").splitlines()[2].strip() != 't':
                    raise RuntimeError('Recovery readback failure left function behind')
                print('PASS resolution prerequisite rejects drift and rolls back')
            if 'atomic_chat_view_close' in path.name:
                close_contract = """select jsonb_build_object(
                  'owner',pg_get_userbyid(p.proowner),
                  'acl',p.proacl::text,
                  'securityDefiner',p.prosecdef,
                  'config',p.proconfig,
                  'argNames',p.proargnames,
                  'argTypes',pg_get_function_identity_arguments(p.oid),
                  'defaults',p.pronargdefaults,
                  'returnType',pg_get_function_result(p.oid),
                  'language',l.lanname,
                  'volatility',p.provolatile,
                  'bodyMd5',md5(p.prosrc))::text
                  from pg_proc p join pg_namespace n on n.oid=p.pronamespace
                  join pg_language l on l.oid=p.prolang
                  where n.nspname='public' and p.oid='public.close_session_atomic(uuid,uuid,text)'::regprocedure;"""
                close_before = query(close_contract)
                close_source = path.read_text()
                close_view_drifts = (
                    ('unexpected close function ACL', "grant execute on function public.close_session_atomic(uuid,uuid,text) to anon;"),
                    ('changed close function body', """create or replace function public.close_session_atomic(
                      p_session_id uuid,p_user_id uuid,p_reason text)
                      returns void language plpgsql security definer set search_path=public,pg_temp
                      as $drift$ begin null; end $drift$;"""),
                    ('unexpected legacy close overload', """create function public.close_session_from_chat_view(uuid,text,boolean)
                      returns integer language sql as $drift$ select 1 $drift$;"""),
                )
                for label, drift in close_view_drifts:
                    try:
                        query('BEGIN;\n' + drift + '\n' + close_source + '\nROLLBACK;')
                    except RuntimeError as error:
                        if 'Unexpected close-session baseline' not in str(error):
                            raise RuntimeError(f'Unexpected close-session {label} guard failure: {error}') from error
                    else:
                        raise RuntimeError(f'Atomic chat-view close accepted {label}')
                    if query(close_contract) != close_before:
                        raise RuntimeError(f'Atomic chat-view close {label} left function changes after rejection')
                    if query("select to_regprocedure('public.close_session_from_chat_view(uuid,text,text,integer)') is null;").splitlines()[2].strip() != 't':
                        raise RuntimeError(f'Atomic chat-view close {label} left its replacement behind')
                    if query("select to_regprocedure('public.close_session_from_chat_view(uuid,text,boolean)') is null;").splitlines()[2].strip() != 't':
                        raise RuntimeError(f'Atomic chat-view close {label} left an unexpected overload behind')
                print('PASS atomic chat-view close rejects close-function drift and unexpected overloads atomically')
            if 'conversation_safety_answer' in path.name:
                safety_source = path.read_text()
                duplicate_rows = """insert into auth.users(id) values('90000000-0000-0000-0000-000000000001');
                insert into conversations(id,user_id,status) values('10000000-0000-0000-0000-000000000001','90000000-0000-0000-0000-000000000001','active');
                insert into clinical_sessions(id,conversation_id,user_id,status) values('20000000-0000-0000-0000-000000000001','10000000-0000-0000-0000-000000000001','90000000-0000-0000-0000-000000000001','open');
                insert into risk_events(user_id,conversation_id,session_id,source_type,risk_type,severity,payload_json)
                values
                  ('90000000-0000-0000-0000-000000000001','10000000-0000-0000-0000-000000000001','20000000-0000-0000-0000-000000000001','conversation','self_harm','moderate','{\"request_id\":\"duplicate-guard\",\"signal\":\"textual_crisis\"}'),
                  ('90000000-0000-0000-0000-000000000001','10000000-0000-0000-0000-000000000001','20000000-0000-0000-0000-000000000001','conversation','self_harm','moderate','{\"request_id\":\"duplicate-guard\",\"signal\":\"textual_crisis\"}');"""
                try:
                    query('BEGIN;\n' + duplicate_rows + '\n' + safety_source + '\nROLLBACK;')
                except RuntimeError as error:
                    if 'Duplicate conversation safety events before unique index' not in str(error):
                        raise RuntimeError(f'Safety-event duplicate preflight returned unexpected error: {error}') from error
                else:
                    raise RuntimeError('Conversation safety migration accepted duplicate indexed events')
                if query("select to_regclass('public.risk_events_chat_safety_request_unique') is null;").splitlines()[2].strip() != 't':
                    raise RuntimeError('Safety-event duplicate rejection left the index behind')
                if query("select count(*) from information_schema.columns where table_schema='public' and table_name='chat_turns' and column_name in ('safety_answer','safety_answer_risk_type');").splitlines()[2].strip() != '0':
                    raise RuntimeError('Safety-event duplicate rejection left columns behind')
                if query("select count(*) from risk_events where user_id='90000000-0000-0000-0000-000000000001';").splitlines()[2].strip() != '0':
                    raise RuntimeError('Safety-event duplicate rejection left fixture rows behind')
                print('PASS conversation safety migration rejects duplicate index keys atomically')
            if 'profile_memory_safety_and_revocation_hardening' in path.name:
                # Seed a legacy active job before the new fail-closed column is
                # added. The migration must cancel it, rotate its token, and
                # preserve its message so no unproven source reaches the model.
                query("""insert into auth.users(id) values('9b000000-0000-4000-8000-000000000001');
                insert into conversations(id,user_id) values('1b000000-0000-4000-8000-000000000001','9b000000-0000-4000-8000-000000000001');
                insert into clinical_sessions(id,conversation_id,user_id) values('2b000000-0000-4000-8000-000000000001','1b000000-0000-4000-8000-000000000001','9b000000-0000-4000-8000-000000000001');
                insert into profile_settings(user_id,enabled) values('9b000000-0000-4000-8000-000000000001',true);
                insert into messages(id,session_id,conversation_id,role,parts) values('4b000000-0000-4000-8000-000000000001','2b000000-0000-4000-8000-000000000001','1b000000-0000-4000-8000-000000000001','user','[{"type":"text","text":"Legacy source"}]');
                update profile_extraction_jobs set status='running',token='5b000000-0000-4000-8000-000000000001',lease_until=clock_timestamp()+interval '1 minute'
                where source_message_id='4b000000-0000-4000-8000-000000000001';""")
            query('BEGIN;\n' + path.read_text() + '\nCOMMIT;')
            if 'profile_memory_safety_and_revocation_hardening' in path.name:
                if query("""select (j.status='cancelled' and j.token<>'5b000000-0000-4000-8000-000000000001' and j.lease_until is null and j.error_code='source_ineligible'
                    and not m.profile_memory_eligible and m.id='4b000000-0000-4000-8000-000000000001'::uuid)::text
                    from profile_extraction_jobs j join messages m on m.id=j.source_message_id
                    where j.source_message_id='4b000000-0000-4000-8000-000000000001';""").splitlines()[2].strip() != 'true':
                    raise RuntimeError('Profile hardening did not cancel/fence the legacy job while preserving its message')
                print('PASS profile hardening cancels and fences unproven legacy jobs without deleting sources')
                query("delete from auth.users where id='9b000000-0000-4000-8000-000000000001';")
            if 'chat_turn_lease_fencing' in path.name and query(lease_contract) != lease_before_metadata:
                raise RuntimeError('Chat lease fencing changed routine metadata or grants')
            if 'assessment_observed_chronology' in path.name and query(chronology_contract) != chronology_before_metadata:
                raise RuntimeError('Chronology forward changed metadata/ACL/signature')
            if 'profile_nonretryable_conflicts' in path.name:
                expected_contract = profile_before.replace("errcode='40001'", "errcode='PT409'")
                if query(profile_contract) != expected_contract:
                    raise RuntimeError('Profile conflict forward changed more than the deterministic error codes')
                print('PASS profile conflict forward changes only deterministic error codes and preserves complete metadata')
            if 'review_questionnaire_facts_immutable' in path.name and query(contract) != before_metadata:
                raise RuntimeError('Review facts forward changed metadata/ACL/signature')
            if 'acceptance_strict_rls_advisors' in path.name and query(invariant) != before_contract:
                raise RuntimeError('Advisor fix changed grants or non-SELECT policy contracts')
        except RuntimeError as error:
            raise RuntimeError(f'Migration {path.name}: {error}') from error
    print('PASS migrations from empty auth.users')
    query((ROOT / 'supabase/seed.sql').read_text())
    query((ROOT / 'supabase/seed.sql').read_text())
    query("do $$ begin if exists(select 1 from questionnaire_definitions where code='ASQ') or (select count(*) from questionnaire_definitions where code in ('PHQ9','GAD7','BDI2','BAI','CSSRS'))<>5 or exists(select 1 from auth.users) then raise exception 'Seed lost instruments, reenabled ASQ or created accounts'; end if; end $$;")
    print('PASS seed from empty, repeatable and without ASQ/accounts')
    if args.profile_history:
        query((ROOT / 'supabase/tests/profile-memory-page.sql').read_text())
        print('PASS profile history pagination, precision, ownership, disputes and stale review')
        raise SystemExit(0)
    if args.safety_red:
        print('RED: running Task 2 assertions without conversation_safety_answer migration', flush=True)
        query((ROOT / 'supabase/tests/conversation-safety-routing.sql').read_text())
        raise RuntimeError('Task 2 RED check unexpectedly passed without its migration')
    # Keep the temporary must_deny helper and fixtures on one SQL connection.
    query((ROOT / 'supabase/tests/authorization-review.sql').read_text() + '\n' +
          (ROOT / 'supabase/tests/relationships.sql').read_text() + '\n' +
          (ROOT / 'supabase/tests/review-task-progress.sql').read_text() + '\n' +
          (ROOT / 'supabase/tests/review-questionnaire-facts.sql').read_text())
    print('PASS authorization, ownership, closure, review, rollback and regeneration')
    print('PASS elevated cross-parent writes and foreign inherited task rollback')
    print('PASS review preserves completed/partial tasks and rejects incompatible agreements')
    print('PASS questionnaire facts immutable across direct review, narrative edits, retries and legacy missing/null/empty')
    # Replay the two repaired historical data migrations against existing rows:
    # preserve accounts/clinician roles and repair only a missing profile.
    query("delete from user_profiles where user_id='00000000-0000-0000-0000-000000000002';")
    query((ROOT / 'supabase/migrations/20260502000004_wipe_legacy_test_data.sql').read_text())
    query((ROOT / 'supabase/migrations/20260502000005_restore_preserved_profiles.sql').read_text())
    query((ROOT / 'supabase/migrations/20260502000005_restore_preserved_profiles.sql').read_text())
    query("""do $$ begin
      if (select count(*) from auth.users)<>3 then raise exception 'historical repair changed accounts'; end if;
      if (select count(*) from user_profiles)<>3 then raise exception 'historical repair invented or lost profiles'; end if;
      if not exists(select 1 from user_profiles where user_id='00000000-0000-0000-0000-000000000002' and role='patient') then raise exception 'missing profile not repaired safely'; end if;
      if not exists(select 1 from user_profiles where user_id='00000000-0000-0000-0000-000000000003' and role='clinician') then raise exception 'historical repair changed clinician'; end if;
      if (select count(*) from clinical_sessions)<>2 then raise exception 'historical wipe lost sessions'; end if;
    end $$;""")
    print('PASS historical repair preserves accounts, roles, sessions and patient default')
    query((ROOT / 'supabase/tests/patient-flows.sql').read_text())
    print('PASS adult acceptance and private report projections')
    parity = json.loads((ROOT / 'tests/fixtures/risk-parity.json').read_text())
    def literal(value):
        return 'null' if value is None else "'" + str(value).replace("'", "''") + "'"
    for v in parity['vectors']:
        latest = max((e['createdAt'] for e in v['events']), default=None)
        high = max((e['createdAt'] for e in v['events'] if e['severity']=='high'), default=None)
        prev = v['previous'] or {}
        params = [v['observedAt'],v['suicidality'],None,latest,high,prev.get('closedAt'),prev.get('closureReason'),parity['now']]
        terms = [literal(x) for x in params]
        terms[2] = 'true' if any(e['severity']=='critical' for e in v['events']) else 'false'
        query("do $$ begin if derive_patient_risk_state_sql(" + ','.join(terms) + ")<>" + literal(v['expected']) + " then raise exception 'SQL risk parity failed: " + v['name'] + "'; end if; end $$;")
    for item in json.loads((ROOT / 'tests/fixtures/assessment-risk-parity.json').read_text()):
        query("do $$ begin if assessment_summary_valid_for_risk(" + literal(json.dumps(item['summary'])) + "::jsonb) is distinct from " + ('true' if item['expected'] else 'false') + " then raise exception 'Full schema parity failed: " + item['name'] + "'; end if; end $$;")
    query((ROOT / 'supabase/tests/assessment-chronology.sql').read_text())
    print('PASS late review preserves observed session chronology and later risk events')
    query((ROOT / 'supabase/tests/clinician-inbox-page.sql').read_text())
    print('PASS globally prioritized bounded inbox, old pending pagination, snapshots and 12 SQL/TypeScript parity vectors')
    # Non-binding synthetic acknowledgement for existing Task 2 actor fixtures.
    query("update user_profiles set informal_name='Synthetic',pronouns='elle',birth_date='1990-01-01',reason_for_consulting='Synthetic test reason'; insert into consents(user_id,consent_version,server_recorded,payload_json) select user_id,'technical-draft-2026-10-11',true,'{\"birthDate\":\"1990-01-01\"}'::jsonb from user_profiles;")
    # Two independent database connections compete for the same row lock.
    actor = "set role authenticated; select set_config('request.jwt.claim.sub','00000000-0000-0000-0000-000000000003',false);"
    session = '20000000-0000-0000-0000-000000000002'
    assessment = '30000000-0000-0000-0000-000000000002'
    query(f"update assessments set status='draft_ai',summary_json='{{\"proposed_tasks\":[{{\"descripcion\":\"Concurrent task\"}}]}}' where id='{assessment}';")
    confirm = actor + f"select review_assessment_atomic('{session}','{assessment}','confirm');"
    modify = actor + f"select review_assessment_atomic('{session}','{assessment}','modify','{{\"proposed_tasks\":[{{\"descripcion\":\"Concurrent replacement\"}}]}}');"
    with ThreadPoolExecutor(max_workers=2) as pool:
        attempts = [pool.submit(query, sql) for sql in [confirm, modify]]
        for attempt in attempts:
            try:
                attempt.result()
            except RuntimeError as error:
                if 'Assessment already changed; reload' not in str(error):
                    raise
    query(f"""do $$ begin
      if (select count(*) from assessments where session_id='{session}' and status not in ('superseded','rejected')) <> 1 then raise exception 'concurrent live versions'; end if;
      if (select count(*) from patient_tasks where acordada_en_session_id='{session}' and closed_at is null) <> 1 then raise exception 'concurrent active tasks'; end if;
    end $$;""")
    # Identical modify retries return the same revision, including two concurrent callers.
    with ThreadPoolExecutor(max_workers=2) as pool:
        results = list(pool.map(query, [modify, modify]))
    if results[0] != results[1]:
        raise RuntimeError('Concurrent retry returned different revision IDs')
    print('PASS concurrent confirm/modify and duplicate modify retry')
    if not historical_baseline:
        query((ROOT / 'supabase/tests/patient-checkins.sql').read_text())
        print('PASS patient mood check-ins and agreement reports: own-only writes, clinician read, erasure')
    query((ROOT / 'supabase/tests/chat-questionnaire-recovery.sql').read_text())
    print('PASS atomic questionnaire validation/retry/rollback, CSSRS priority, chat consent/leases and durable recovery')
    if not historical_baseline:
        query((ROOT / 'supabase/tests/conversation-safety-routing.sql').read_text())
        print('PASS prompt-bound safety answer validation, replay, typed provisional events and RPC grants')
    run_chat_view_close_concurrency(query, open_query_session, finish_query_session)
    print('PASS concurrent chat-view close/admission in both lock acquisition orders')
    if not (args.baseline_security or args.baseline_chat or args.baseline_flows):
        run_chat_lease_regressions(query)
        run_chat_turn_resolution_regressions(query)
    # Independent connections contend for the same questionnaire/turn/job.
    sid = '20000000-0000-0000-0000-000000000020'
    cid = '10000000-0000-0000-0000-000000000020'
    uid = '00000000-0000-0000-0000-000000000001'
    query(f"insert into conversations(id,user_id) values('{cid}','{uid}'); insert into clinical_sessions(id,user_id,conversation_id) values('{sid}','{uid}','{cid}');")
    server = 'set role service_role;'
    quiz = server + f"select create_questionnaire_atomic('{sid}','{uid}','{cid}','PHQ9','Synthetic concurrency');"
    with ThreadPoolExecutor(max_workers=2) as pool:
        list(pool.map(query, [quiz, quiz]))
    query(f"do $$ begin if (select count(*) from questionnaire_instances where session_id='{sid}')<>1 then raise exception 'Concurrent duplicate quiz'; end if; end $$;")
    submission = server + f"""select submit_questionnaire_atomic(
      (select id from questionnaire_instances where session_id='{sid}'),'{uid}',
      (select jsonb_agg(jsonb_build_object('itemOrder',order_index,'valueNumeric',2,'valueRaw','2') order by order_index) from questionnaire_items where questionnaire_id=(select questionnaire_id from questionnaire_instances where session_id='{sid}')),
      '{{"totalScore":18,"severityBand":"moderately_severe","subscores":{{}},"flags":[{{"itemOrder":9,"reason":"suicidality"}}],"requiresReview":true}}','high');"""
    with ThreadPoolExecutor(max_workers=2) as pool:
        list(pool.map(query, [submission, submission]))
    query(f"do $$ begin if (select count(*) from questionnaire_results r join questionnaire_instances i on i.id=r.instance_id where i.session_id='{sid}')<>1 or (select count(*) from risk_events where session_id='{sid}')<>1 then raise exception 'Concurrent scoring duplicated effects'; end if; end $$;")
    turn = server + f"select begin_chat_turn('{sid}','{uid}','same','Quiero matarme esta noche',true);"
    successes = 0
    with ThreadPoolExecutor(max_workers=2) as pool:
        for attempt in [pool.submit(query, turn), pool.submit(query, turn)]:
            try:
                attempt.result(); successes += 1
            except RuntimeError as error:
                if 'turn_in_progress' not in str(error): raise
    if successes != 1: raise RuntimeError('Concurrent generation lease not exclusive')
    urgent = server + f"select begin_chat_turn('{sid}','{uid}','urgent','Voy a quitarme la vida',true,true);"
    old_token = query(f"select token from chat_turns where session_id='{sid}' and request_id='same';").splitlines()[2].strip()
    successes = 0
    with ThreadPoolExecutor(max_workers=2) as pool:
        for attempt in [pool.submit(query, urgent), pool.submit(query, urgent)]:
            try:
                attempt.result(); successes += 1
            except RuntimeError as error:
                if 'turn_in_progress' not in str(error): raise
    if successes != 1: raise RuntimeError('Urgent concurrent claim not exclusive')
    query(server + f"""do $$ begin
      begin
        perform finish_chat_turn('{sid}','same','{old_token}','[{{"type":"text","text":"stale"}}]','[]');
        raise exception 'Interrupted owner persisted';
      exception when insufficient_privilege then null; end;
    end $$;""")
    query(server + f"""select finish_chat_turn('{sid}','urgent',(select token from chat_turns where session_id='{sid}' and request_id='urgent'),'[{{"type":"text","text":"Línea 024"}}]','[]',null,'crisis_detected');""")
    claim = server + f"select count(*) from claim_assessment_jobs(1,'{sid}');"
    with ThreadPoolExecutor(max_workers=2) as pool:
        claims = list(pool.map(query, [claim, claim]))
    query(f"do $$ begin if (select attempts from assessment_jobs where session_id='{sid}')<>1 or (select count(*) from messages where session_id='{sid}' and role='user')<>2 then raise exception 'Concurrent chat/outbox duplicate'; end if; end $$;")
    begin_worker = server + f"select update_assessment_job('{sid}',(select token from assessment_jobs where session_id='{sid}'),'start');"
    with ThreadPoolExecutor(max_workers=2) as pool:
        starts = list(pool.map(query, [begin_worker, begin_worker]))
    import re
    if sum(bool(re.search(r'\n\s+t\s*\n', result)) for result in starts) != 1:
        raise RuntimeError('Concurrent workflow starts not exclusive')
    complete = server + f"select finish_assessment_job('{sid}',(select token from assessment_jobs where session_id='{sid}'),'draft_ai','{{}}');"
    with ThreadPoolExecutor(max_workers=2) as pool:
        list(pool.map(query, [complete, complete]))
    query(f"do $$ begin if (select count(*) from assessments where session_id='{sid}' and status='draft_ai')<>1 or (select status from assessment_jobs where session_id='{sid}')<>'completed' then raise exception 'Concurrent completion duplicate/lost job'; end if; end $$;")
    print('PASS concurrent quiz create/score, urgent chat fencing, assessment enqueue/worker claim and atomic completion')
    # Force the stale candidate close to wait behind renewed activity. Observe
    # pg_sleep only after touch acquired the session lock; no timing guess.
    race_sid = '20000000-0000-0000-0000-000000000021'
    race_cid = '10000000-0000-0000-0000-000000000021'
    query(f"insert into conversations(id,user_id) values('{race_cid}','{uid}'); insert into clinical_sessions(id,user_id,conversation_id,last_activity_at) values('{race_sid}','{uid}','{race_cid}',now()-interval '31 minutes');")
    touch_actor = f"set role authenticated; select set_config('request.jwt.claim.sub','{uid}',false);"
    with ThreadPoolExecutor(max_workers=1) as pool:
        touching = pool.submit(query, f"set application_name='serenia-touch-race'; begin; {touch_actor} select touch_session_atomic('{race_sid}'); select pg_sleep(1); commit;")
        deadline = time.monotonic() + 5
        while time.monotonic() < deadline:
            observed = query("select count(*) from pg_stat_activity where application_name='serenia-touch-race' and wait_event='PgSleep';")
            if re.search(r'\n\s+1\s*\n', observed): break
            time.sleep(.02)
        else: raise RuntimeError('Touch lock barrier not observed')
        try:
            query(server + f"select close_session_atomic('{race_sid}','{uid}','inactivity');")
        except RuntimeError as error:
            if 'Session activity resumed' not in str(error): raise
        else: raise RuntimeError('Stale inactivity close won after renewed activity')
        touching.result()
    query(f"do $$ begin if (select status from clinical_sessions where id='{race_sid}')<>'open' or exists(select 1 from assessment_jobs where session_id='{race_sid}') then raise exception 'Stale inactivity job created'; end if; end $$;")
    print('PASS concurrent touch/inactivity lock revalidation preserves active session without outbox')
    query((ROOT / 'supabase/tests/progressive-profile.sql').read_text())
    print('PASS progressive profile grants, sources, consent, fencing, ordering, corrections and cascades')
    query((ROOT / 'supabase/tests/profile-memory-page.sql').read_text())
    print('PASS profile history pagination, precision, ownership, disputes and stale review')
    # Profile queue/review races use independent connections and observed lock barriers.
    def profile_value(sql):
        result = docker('exec', '-i', name, 'psql', '-X', '-At', '-q', '-v', 'ON_ERROR_STOP=1', '-U', 'postgres', sql=sql, check=False)
        if result.returncode:
            raise RuntimeError(result.stdout + result.stderr)
        return result.stdout.strip()

    def profile_barrier(application):
        deadline = time.monotonic() + 5
        while time.monotonic() < deadline:
            if profile_value(f"select count(*) from pg_stat_activity where application_name='{application}' and wait_event='PgSleep';") == '1':
                return
            time.sleep(.02)
        raise RuntimeError('Profile lock barrier not observed: ' + application)

    pu = '00000000-0000-0000-0000-000000000201'
    pv = '00000000-0000-0000-0000-000000000202'
    pc = '10000000-0000-0000-0000-000000000201'
    pd = '10000000-0000-0000-0000-000000000202'
    ps = '20000000-0000-0000-0000-000000000201'
    pt = '20000000-0000-0000-0000-000000000202'
    owner = f"set role authenticated; select set_config('request.jwt.claim.sub','{pu}',false);"
    other = f"set role authenticated; select set_config('request.jwt.claim.sub','{pv}',false);"
    query(f"""insert into auth.users(id) values('{pu}'),('{pv}');
      update user_profiles set informal_name='Synthetic',pronouns='elle',birth_date='1990-01-01',reason_for_consulting='Synthetic profile races' where user_id in ('{pu}','{pv}');
      insert into consents(user_id,consent_version,server_recorded,payload_json) values('{pu}','technical-draft-2026-10-11',true,'{{"birthDate":"1990-01-01"}}'),('{pv}','technical-draft-2026-10-11',true,'{{"birthDate":"1990-01-01"}}');
      insert into conversations(id,user_id) values('{pc}','{pu}'),('{pd}','{pv}');
      insert into clinical_sessions(id,conversation_id,user_id) values('{ps}','{pc}','{pu}'),('{pt}','{pd}','{pv}');""")
    query(owner + 'select set_profile_enabled(true);')
    query(other + 'select set_profile_enabled(true);')
    query(f"""insert into messages(id,session_id,conversation_id,role,parts,created_at,profile_memory_eligible) values
      ('40000000-0000-0000-0000-000000000201','{ps}','{pc}','user','[{{"type":"text","text":"Vivo en Sevilla."}}]',now()-interval '1 minute',true),
      ('40000000-0000-0000-0000-000000000202','{ps}','{pc}','user','[{{"type":"text","text":"Ahora vivo en Cádiz. Ahora vivo en Málaga."}}]',now(),true),
      ('40000000-0000-0000-0000-000000000203','{pt}','{pd}','user','[{{"type":"text","text":"Otro usuario."}}]',now(),true);""")
    with ThreadPoolExecutor(max_workers=2) as pool:
        claims = list(pool.map(profile_value, [server + f"select count(*) from claim_profile_jobs('{pu}',1);"] * 2))
    if sorted(claims) != ['0', '1']:
        raise RuntimeError('Profile concurrent claims were not exclusive')
    with ThreadPoolExecutor(max_workers=1) as pool:
        holding = pool.submit(query, f"set application_name='profile-independent-user'; begin; select 1 from profile_settings where user_id='{pu}' for update; select pg_sleep(1); commit;")
        profile_barrier('profile-independent-user')
        if profile_value(server + f"select user_id from claim_profile_jobs(null,10);") != pv:
            raise RuntimeError('Profile locked owner blocked independent user')
        holding.result()
    job = json.loads(profile_value(f"select row_to_json(j) from profile_extraction_jobs j where source_message_id='40000000-0000-0000-0000-000000000201';"))
    start = server + f"select start_profile_job('{job['id']}','{job['token']}');"
    successes = 0
    with ThreadPoolExecutor(max_workers=2) as pool:
        for attempt in [pool.submit(query, start), pool.submit(query, start)]:
            try: attempt.result(); successes += 1
            except RuntimeError as error:
                if 'Profile worker already started' not in str(error): raise
    if successes != 1: raise RuntimeError('Profile concurrent start not exclusive')
    payload = json.dumps([{'category': 'context', 'quote': 'Vivo en Sevilla.', 'time_scope': 'current', 'supersedes_id': None}], ensure_ascii=False)
    finish = server + f"select finish_profile_job('{job['id']}','{job['token']}','{payload}','synthetic');"
    with ThreadPoolExecutor(max_workers=2) as pool:
        list(pool.map(query, [finish, finish]))
    obs = json.loads(profile_value(f"select row_to_json(o) from profile_observations o where job_id='{job['id']}';"))
    review = owner + f"select review_profile_observation('{obs['id']}','confirm','{obs['updated_at']}');"
    successes = 0
    with ThreadPoolExecutor(max_workers=2) as pool:
        for attempt in [pool.submit(query, review), pool.submit(query, review)]:
            try: attempt.result(); successes += 1
            except RuntimeError as error:
                if 'Profile observation changed; reload' not in str(error): raise
    if successes != 1: raise RuntimeError('Profile stale concurrent review accepted')
    job2 = json.loads(profile_value(server + f"select row_to_json(j) from claim_profile_jobs('{pu}',1) j;"))
    query(server + f"select start_profile_job('{job2['id']}','{job2['token']}');")
    payload = json.dumps([{'category': 'context', 'quote': quote, 'time_scope': 'current', 'supersedes_id': obs['id']} for quote in ['Ahora vivo en Cádiz.', 'Ahora vivo en Málaga.']], ensure_ascii=False)
    query(server + f"select finish_profile_job('{job2['id']}','{job2['token']}','{payload}','synthetic');")
    siblings = json.loads(profile_value(f"select json_agg(o) from profile_observations o where job_id='{job2['id']}';"))
    successes = 0
    with ThreadPoolExecutor(max_workers=2) as pool:
        attempts = [pool.submit(query, owner + f"select review_profile_observation('{o['id']}','confirm','{o['updated_at']}');") for o in siblings]
        for attempt in attempts:
            try: attempt.result(); successes += 1
            except RuntimeError as error:
                if 'Profile observation changed; reload' not in str(error): raise
    if successes != 1: raise RuntimeError('Profile sibling correction winners diverged')
    if profile_value(f"select count(*) from profile_observations where user_id='{pu}' and status='confirmed';") != '1':
        raise RuntimeError('Profile correction left multiple confirmed facts')
    query("delete from messages where id='40000000-0000-0000-0000-000000000201';")
    if profile_value(f"select count(*) from profile_observations where user_id='{pu}' and status='confirmed' and supersedes_id is null;") != '1':
        raise RuntimeError('Deleting old source erased independent correction')
    other_job = json.loads(profile_value(f"select row_to_json(j) from profile_extraction_jobs j where user_id='{pv}';"))
    query(server + f"select start_profile_job('{other_job['id']}','{other_job['token']}');")
    with ThreadPoolExecutor(max_workers=1) as pool:
        disabling = pool.submit(query, f"set application_name='profile-disable-finish'; begin; {other} select set_profile_enabled(false); select pg_sleep(1); commit;")
        profile_barrier('profile-disable-finish')
        try:
            query(server + f"select finish_profile_job('{other_job['id']}','{other_job['token']}','[]','synthetic');")
        except RuntimeError as error:
            if 'Profile consent inactive' not in str(error): raise
        else: raise RuntimeError('Concurrent opt-out permitted completion')
        disabling.result()
    query(other + 'select set_profile_enabled(true);')
    try:
        query(server + f"select finish_profile_job('{other_job['id']}','{other_job['token']}','[]','synthetic');")
    except RuntimeError as error:
        if 'Profile claim stale' not in str(error): raise
    else: raise RuntimeError('Re-enable resurrected old generation')
    if profile_value(f"select count(*) from profile_observations where user_id='{pv}';") != '0':
        raise RuntimeError('Opt-out race persisted observations')
    query(f"delete from auth.users where id in ('{pu}','{pv}');")
    print('PASS profile concurrent claims/start/replay/reviews, sibling correction winner, independent owners and opt-out fencing')
    query((ROOT / 'supabase/tests/risk-event-reviews.sql').read_text())
    print('PASS risk signal review: clinician only, no open session, private note, reopen and inbox priority')
    query((ROOT / 'supabase/tests/read-policy-equivalence.sql').read_text())
    print('PASS baseline/new read rowsets across owner, foreign, clinician, anon and inherited authenticated role')
finally:
    if container_start_attempted:
        active_error = sys.exc_info()[1]
        cleanup_error = cleanup_container(
            docker, name, active_error=active_error, timeout=10, allow_missing=not container_started,
        )
        if cleanup_error:
            print(cleanup_error, file=sys.stderr)
