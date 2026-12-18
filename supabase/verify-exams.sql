-- Read-only checks for the Provas module. Each violations value must be zero. No PII output.
with fns as (
  select p.oid,p.proname,p.prosecdef,p.proconfig from pg_proc p join pg_namespace n on n.oid=p.pronamespace
  where n.nspname='public' and p.proname in ('teorema_save_exam','teorema_set_exam_state','teorema_reserve_exam_upload',
    'teorema_finish_exam_upload','teorema_reject_exam_upload','teorema_start_exam_unlock','teorema_complete_exam_unlock',
    'teorema_exam_unlock_stats','teorema_consume_request')
)
select '01_missing_objects' as check_name,
  (case when to_regclass('public.exams') is null then 1 else 0 end)+
  (case when to_regclass('public.exam_files') is null then 1 else 0 end)+
  (case when to_regclass('public.exam_uploads') is null then 1 else 0 end)+
  (case when to_regclass('teorema_private.exam_unlocks') is null then 1 else 0 end)+
  (9-(select count(*) from fns))::integer as violations
union all
select '02_rls_disabled',count(*) from pg_class c join pg_namespace n on n.oid=c.relnamespace
where ((n.nspname='public' and c.relname in ('exams','exam_files','exam_uploads'))
  or (n.nspname='teorema_private' and c.relname='exam_unlocks')) and not c.relrowsecurity
union all
select '03_client_table_grants',count(*) from information_schema.table_privileges
where grantee in ('PUBLIC','anon','authenticated') and (
  (table_schema='public' and table_name in ('exams','exam_files','exam_uploads'))
  or (table_schema='teorema_private' and table_name='exam_unlocks'))
union all
select '04_client_private_columns',count(*) from information_schema.column_privileges
where grantee in ('PUBLIC','anon','authenticated') and (
  (table_schema='public' and table_name='exams' and (privilege_type<>'SELECT' or column_name in ('state','revision','created_by','created_at')))
  or (table_schema='public' and table_name in ('exam_files','exam_uploads'))
  or (table_schema='teorema_private' and table_name='exam_unlocks'))
union all
select '05_client_rpc_execution',count(*) from fns
where has_function_privilege('anon',oid,'EXECUTE') or has_function_privilege('authenticated',oid,'EXECUTE')
union all
select '06_rpc_invoker_empty_search_path',count(*) from fns
where prosecdef or not coalesce(proconfig @> array['search_path=""'],false) or not has_function_privilege('service_role',oid,'EXECUTE')
union all
select '07_exam_bucket_missing_or_public',case when exists(select 1 from storage.buckets where id='teorema-provas'
  and not public and file_size_limit=20971520 and allowed_mime_types=array['application/pdf']) then 0 else 1 end
union all
select '08_exam_storage_guard_missing',case when exists(select 1 from pg_policies where schemaname='storage'
  and tablename='objects' and policyname='teorema_exam_objects_guard' and permissive='RESTRICTIVE') then 0 else 1 end
union all
select '09_published_without_pdf',count(*) from public.exams e where e.state='PUBLISHED' and not exists(
  select 1 from public.exam_files f join storage.objects o on o.bucket_id=f.bucket_id and o.name=f.object_key
  where f.exam_id=e.id and f.is_current and f.validation_status='VALIDATED')
union all
select '10_service_auth_read',case when has_table_privilege('service_role','auth.users','SELECT') then 1 else 0 end;
