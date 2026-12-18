-- Provas: free exam PDFs unlocked by a rewarded ad, one ad per download.
-- Separate from paid products: no cart, order, access_grants or license links any of these rows.
-- Additive only: no existing table, row, bucket or policy is altered except two CHECK lists
-- (admin audit actions and request budget actions) and the budget function, which gain new values.
-- All p_user_id / p_actor_id values must originate from server-validated getUser(), not JSON.
begin;
set local lock_timeout='5s';
set local statement_timeout='120s';

do $$ begin
  if to_regclass('public.admin_audit_events') is null or to_regclass('teorema_private.request_limits') is null
    or to_regprocedure('teorema_private.commerce_assert_admin(uuid)') is null
    or to_regprocedure('teorema_private.commerce_assert_user(uuid)') is null
    or to_regclass('storage.objects') is null or to_regclass('storage.buckets') is null then
    raise exception 'Missing commerce/storage baseline. No changes committed.';
  end if;
  if exists(select 1 from storage.buckets where id='teorema-provas' and public) then
    raise exception 'Exam bucket is public. Stop and correct through Storage before migrating.';
  end if;
end $$;

-- Private bucket for exam PDFs. Created only when absent; an existing bucket is never altered.
insert into storage.buckets(id,name,public,file_size_limit,allowed_mime_types)
  values('teorema-provas','teorema-provas',false,20971520,array['application/pdf'])
  on conflict(id) do nothing;
do $$ begin
  if not exists(select 1 from storage.buckets where id='teorema-provas' and not public
    and file_size_limit=20971520 and allowed_mime_types=array['application/pdf']) then
    raise exception 'Exam bucket configuration mismatch. No changes committed.';
  end if;
end $$;
-- Client credentials never read, list or write exam PDFs; downloads use short signed URLs.
create policy teorema_exam_objects_guard on storage.objects as restrictive for all to anon,authenticated
  using(bucket_id<>'teorema-provas') with check(bucket_id<>'teorema-provas');

alter table public.admin_audit_events drop constraint admin_audit_events_action_check;
alter table public.admin_audit_events add constraint admin_audit_events_action_check check(action in
  ('ORDER_CONFIRMED','ORDER_CANCELED','ACCESS_REVOKED','ACCESS_RESTORED','PRODUCT_PUBLISHED','PRODUCT_UNPUBLISHED',
   'PRODUCT_ARCHIVED','FILE_VALIDATED','FILE_REJECTED','FILE_REPLACED','PRODUCT_CREATED','PRODUCT_UPDATED','COVER_VALIDATED','COVER_REJECTED',
   'EXAM_CREATED','EXAM_UPDATED','EXAM_PUBLISHED','EXAM_UNPUBLISHED','EXAM_ARCHIVED',
   'EXAM_FILE_VALIDATED','EXAM_FILE_REJECTED','EXAM_FILE_REPLACED','EXAM_COVER_VALIDATED','EXAM_COVER_REJECTED'));

create table public.exams (
  id uuid primary key,
  slug text not null unique check(slug ~ '^[a-z0-9]+(-[a-z0-9]+)*$' and length(slug) between 3 and 120),
  title text not null check(title=btrim(title) and length(title) between 3 and 160),
  description text not null default '' check(description=btrim(description) and length(description)<=2000),
  subject text not null check(subject=btrim(subject) and length(subject) between 2 and 60),
  grade text check(grade is null or (grade=btrim(grade) and length(grade) between 1 and 60)),
  exam_year integer check(exam_year is null or exam_year between 1950 and 2100),
  board text check(board is null or (board=btrim(board) and length(board) between 2 and 80)),
  state text not null default 'DRAFT' check(state in ('DRAFT','PUBLISHED','UNPUBLISHED','ARCHIVED')),
  cover_url text check(cover_url is null or (cover_url ~ '^https://' and length(cover_url)<=2000)),
  revision integer not null default 1 check(revision>0),
  created_by uuid not null references auth.users(id) on delete restrict,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  published_at timestamptz,
  check(state<>'PUBLISHED' or published_at is not null)
);
create index exams_published_idx on public.exams(published_at desc,id) where state='PUBLISHED';
create index exams_subject_idx on public.exams(subject,published_at desc) where state='PUBLISHED';
create index exams_created_by_idx on public.exams(created_by);

create table public.exam_files (
  id uuid primary key,
  exam_id uuid not null references public.exams(id) on delete restrict,
  version integer not null check(version>0),
  bucket_id text not null default 'teorema-provas' check(bucket_id='teorema-provas'),
  object_key text not null unique,
  size_bytes bigint not null check(size_bytes between 1 and 20971520),
  mime_type text not null check(mime_type='application/pdf'),
  sha256 text check(sha256 ~ '^[a-f0-9]{64}$'),
  pages integer check(pages is null or pages between 1 and 2000),
  validation_status text not null default 'UPLOADING' check(validation_status in ('UPLOADING','VALIDATED','REJECTED')),
  validated_at timestamptz,
  is_current boolean not null default false,
  uploaded_by uuid not null references auth.users(id) on delete restrict,
  created_at timestamptz not null default now(),
  unique(exam_id,version),
  check(object_key='exams/'||exam_id::text||'/'||id::text||'.pdf'),
  check(validation_status<>'VALIDATED' or (validated_at is not null and sha256 is not null)),
  check(not is_current or validation_status='VALIDATED')
);
create unique index exam_files_current_idx on public.exam_files(exam_id) where is_current;
create index exam_files_uploaded_by_idx on public.exam_files(uploaded_by);

-- Upload reservations, same contract as product_uploads (staging → validation → final object).
create table public.exam_uploads (
  id uuid primary key,
  exam_id uuid not null references public.exams(id) on delete restrict,
  uploaded_by uuid not null references auth.users(id) on delete restrict,
  kind text not null check(kind in ('PDF','COVER')),
  original_name text not null check(length(original_name) between 1 and 160),
  expected_size bigint not null,
  mime_type text not null,
  state text not null default 'UPLOADING' check(state in ('UPLOADING','VALIDATED','REJECTED')),
  rejection_reason text,
  created_at timestamptz not null default now(),
  cleaned_at timestamptz,
  check((kind='PDF' and expected_size between 1 and 20971520 and mime_type='application/pdf')
    or (kind='COVER' and expected_size between 1 and 5242880 and mime_type in ('image/jpeg','image/png','image/webp')))
);
create index exam_uploads_exam_idx on public.exam_uploads(exam_id,created_at desc);
create index exam_uploads_actor_idx on public.exam_uploads(uploaded_by);
create index exam_uploads_cleanup_idx on public.exam_uploads(created_at) where cleaned_at is null;

-- One row per ad session. Its random id is the single-use nonce; it is never listed to clients.
-- Only the account UUID is stored: no IP, e-mail or device data.
create table teorema_private.exam_unlocks (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  exam_id uuid not null references public.exams(id) on delete restrict,
  state text not null default 'STARTED' check(state in ('STARTED','USED')),
  outcome text check(outcome in ('GRANTED','NO_FILL')),
  file_id uuid references public.exam_files(id) on delete restrict,
  started_at timestamptz not null default now(),
  expires_at timestamptz not null default now()+interval '10 minutes',
  used_at timestamptz,
  check(expires_at>started_at),
  check((state='STARTED' and outcome is null and file_id is null and used_at is null)
    or (state='USED' and outcome is not null and file_id is not null and used_at is not null))
);
create index exam_unlocks_user_idx on teorema_private.exam_unlocks(user_id,started_at desc);
create index exam_unlocks_exam_idx on teorema_private.exam_unlocks(exam_id);
create index exam_unlocks_file_idx on teorema_private.exam_unlocks(file_id) where file_id is not null;

-- Grants: minimal privileges plus restrictive policies, as in the commerce tables.
alter table public.exams enable row level security;
revoke all on public.exams from public,anon,authenticated,service_role;
grant select,insert,update on public.exams to service_role;
-- Visitors read published exams and public columns only (no state, revision or author).
grant select(id,slug,title,description,subject,grade,exam_year,board,cover_url,published_at,updated_at)
  on public.exams to anon,authenticated;
create policy exams_public_read on public.exams for select to anon,authenticated using(state='PUBLISHED');
create policy exams_public_read_guard on public.exams as restrictive for select to anon,authenticated using(state='PUBLISHED');
create policy exams_no_client_insert on public.exams as restrictive for insert to anon,authenticated with check(false);
create policy exams_no_client_update on public.exams as restrictive for update to anon,authenticated using(false) with check(false);
create policy exams_no_client_delete on public.exams as restrictive for delete to anon,authenticated using(false);

do $$ declare tbl text;
begin
  foreach tbl in array array['exam_files','exam_uploads'] loop
    execute format('alter table public.%I enable row level security',tbl);
    execute format('revoke all on public.%I from public,anon,authenticated,service_role',tbl);
    execute format('grant select,insert,update on public.%I to service_role',tbl);
    execute format('create policy %I on public.%I as restrictive for all to anon,authenticated using(false) with check(false)',
      tbl||'_no_clients',tbl);
  end loop;
end $$;
alter table teorema_private.exam_unlocks enable row level security;
revoke all on teorema_private.exam_unlocks from public,anon,authenticated,service_role;
grant select,insert,update on teorema_private.exam_unlocks to service_role;
create policy exam_unlocks_no_clients on teorema_private.exam_unlocks as restrictive for all
  to anon,authenticated using(false) with check(false);

create function teorema_private.exam_upload_guard() returns trigger
language plpgsql security invoker set search_path='' as $$
begin
  if tg_op='DELETE' then raise exception 'Upload history cannot be deleted' using errcode='23514'; end if;
  if row(new.id,new.exam_id,new.uploaded_by,new.kind,new.original_name,new.expected_size,new.mime_type,new.created_at)
    is distinct from row(old.id,old.exam_id,old.uploaded_by,old.kind,old.original_name,old.expected_size,old.mime_type,old.created_at)
    or (old.state<>'UPLOADING' and new.state<>old.state) then
    raise exception 'Upload identity or final state is immutable' using errcode='23514'; end if;
  return new;
end $$;
create trigger exam_upload_guard before update or delete on public.exam_uploads
  for each row execute function teorema_private.exam_upload_guard();

-- A used unlock is history: it cannot be reopened, moved to another exam/account or reused.
-- Deletion stays possible so that deleting an Auth account cascades.
create function teorema_private.exam_unlock_guard() returns trigger
language plpgsql security invoker set search_path='' as $$
begin
  if row(new.id,new.user_id,new.exam_id,new.started_at) is distinct from row(old.id,old.user_id,old.exam_id,old.started_at)
    or old.state='USED' then
    raise exception 'Unlock identity or used state is immutable' using errcode='23514'; end if;
  return new;
end $$;
create trigger exam_unlock_guard before update on teorema_private.exam_unlocks
  for each row execute function teorema_private.exam_unlock_guard();

create function public.teorema_save_exam(p_actor_id uuid,p_exam_id uuid,p_revision integer,p_slug text,
  p_title text,p_description text,p_subject text,p_grade text,p_exam_year integer,p_board text) returns jsonb
language plpgsql security invoker set search_path='' as $$
declare
  e public.exams; event text;
  v_slug text:=lower(btrim(p_slug)); v_title text:=btrim(p_title); v_desc text:=btrim(coalesce(p_description,''));
  v_subject text:=btrim(p_subject); v_grade text:=nullif(btrim(coalesce(p_grade,'')),'');
  v_board text:=nullif(btrim(coalesce(p_board,'')),'');
begin
  perform teorema_private.commerce_assert_admin(p_actor_id);
  if p_exam_id is null or p_revision is null or p_revision<0 or v_slug is null or v_title is null or v_subject is null
    or v_slug !~ '^[a-z0-9]+(-[a-z0-9]+)*$' or length(v_slug) not between 3 and 120
    or length(v_title) not between 3 and 160 or length(v_desc)>2000 or length(v_subject) not between 2 and 60
    or (v_grade is not null and length(v_grade)>60) or (v_board is not null and length(v_board) not between 2 and 80)
    or (p_exam_year is not null and p_exam_year not between 1950 and 2100) then
    raise exception 'Invalid exam input' using errcode='22023'; end if;
  perform pg_advisory_xact_lock(hashtextextended('exam:'||p_exam_id::text,0));
  select * into e from public.exams where id=p_exam_id for update;
  if found then
    if e.state='ARCHIVED' then raise exception 'Archived exam' using errcode='23514'; end if;
    if e.revision=p_revision+1 and row(e.slug,e.title,e.description,e.subject,e.grade,e.exam_year,e.board)
      is not distinct from row(v_slug,v_title,v_desc,v_subject,v_grade,p_exam_year,v_board) then
      return to_jsonb(e); end if; -- Retry after a lost response, not a blind overwrite.
    if e.revision<>p_revision then raise exception 'Exam changed; refresh' using errcode='40001'; end if;
    if v_slug<>e.slug and e.published_at is not null then
      raise exception 'Published address cannot change' using errcode='23514'; end if;
    update public.exams set slug=v_slug,title=v_title,description=v_desc,subject=v_subject,grade=v_grade,
      exam_year=p_exam_year,board=v_board,revision=revision+1,updated_at=now() where id=e.id returning * into e;
    event:='EXAM_UPDATED';
  else
    if p_revision<>0 then raise exception 'Exam not found' using errcode='P0002'; end if;
    insert into public.exams(id,slug,title,description,subject,grade,exam_year,board,created_by)
      values(p_exam_id,v_slug,v_title,v_desc,v_subject,v_grade,p_exam_year,v_board,p_actor_id) returning * into e;
    event:='EXAM_CREATED';
  end if;
  insert into public.admin_audit_events(actor_id,operation_id,action,entity_id)
    values(p_actor_id,gen_random_uuid(),event,e.id);
  return to_jsonb(e);
end $$;

create function public.teorema_set_exam_state(p_actor_id uuid,p_exam_id uuid,p_state text,
  p_revision integer,p_operation_id uuid) returns jsonb
language plpgsql security invoker set search_path='' as $$
declare e public.exams; a public.admin_audit_events; event text;
begin
  perform teorema_private.commerce_assert_admin(p_actor_id);
  if p_exam_id is null or p_state is null or p_state not in ('PUBLISHED','UNPUBLISHED','ARCHIVED') or p_operation_id is null then
    raise exception 'Invalid publication state' using errcode='22023'; end if;
  event:=case p_state when 'PUBLISHED' then 'EXAM_PUBLISHED' when 'UNPUBLISHED' then 'EXAM_UNPUBLISHED' else 'EXAM_ARCHIVED' end;
  perform pg_advisory_xact_lock(hashtextextended('exam:'||p_exam_id::text,0));
  select * into e from public.exams where id=p_exam_id for update;
  if not found then raise exception 'Exam not found' using errcode='P0002'; end if;
  select * into a from public.admin_audit_events where actor_id=p_actor_id and operation_id=p_operation_id;
  if found then
    if a.entity_id<>e.id or a.action<>event then raise exception 'Operation reused' using errcode='22023'; end if;
    return to_jsonb(e);
  end if;
  if e.revision is distinct from p_revision then raise exception 'Exam changed; refresh' using errcode='40001'; end if;
  if e.state='ARCHIVED' then raise exception 'Archived exam' using errcode='23514'; end if;
  if p_state=e.state then raise exception 'Exam already in this state' using errcode='23514'; end if;
  -- A cover is optional (the page shows a subject placeholder); a validated private PDF is not.
  if p_state='PUBLISHED' and not exists(select 1 from public.exam_files f
    join storage.objects o on o.bucket_id=f.bucket_id and o.name=f.object_key
    join storage.buckets b on b.id=f.bucket_id
    where f.exam_id=e.id and f.is_current and f.validation_status='VALIDATED' and not b.public) then
    raise exception 'Validated PDF required' using errcode='23514'; end if;
  if p_state='UNPUBLISHED' and e.state<>'PUBLISHED' then
    raise exception 'Exam is not published' using errcode='23514'; end if;
  update public.exams set state=p_state,
    published_at=case when p_state='PUBLISHED' then coalesce(published_at,now()) else published_at end,
    revision=revision+1,updated_at=now() where id=e.id returning * into e;
  insert into public.admin_audit_events(actor_id,operation_id,action,entity_id) values(p_actor_id,p_operation_id,event,e.id);
  return to_jsonb(e);
end $$;

create function public.teorema_reserve_exam_upload(p_actor_id uuid,p_exam_id uuid,p_upload_id uuid,p_kind text,
  p_name text,p_size bigint,p_mime text) returns jsonb
language plpgsql security invoker set search_path='' as $$
declare e public.exams; u public.exam_uploads; v integer;
begin
  perform teorema_private.commerce_assert_admin(p_actor_id);
  if p_exam_id is null or p_upload_id is null or p_name is null or length(p_name) not between 1 and 160 or
    p_kind is null or p_kind not in ('PDF','COVER') or p_size is null or p_mime is null then
    raise exception 'Invalid upload' using errcode='22023'; end if;
  perform pg_advisory_xact_lock(hashtextextended('exam:'||p_exam_id::text,0));
  select * into e from public.exams where id=p_exam_id for update;
  if not found then raise exception 'Exam not found' using errcode='P0002'; end if;
  if e.state='ARCHIVED' then raise exception 'Archived exam' using errcode='23514'; end if;
  select * into u from public.exam_uploads where id=p_upload_id;
  if found then
    if row(u.exam_id,u.uploaded_by,u.kind,u.original_name,u.expected_size,u.mime_type)
      is distinct from row(p_exam_id,p_actor_id,p_kind,p_name,p_size,p_mime) or u.state<>'UPLOADING'
      or u.created_at<now()-interval '2 hours' then raise exception 'Upload cannot be reused' using errcode='22023'; end if;
    return to_jsonb(u);
  end if;
  if (select count(*) from public.exam_uploads where exam_id=e.id and state='UPLOADING'
    and created_at>now()-interval '48 hours')>=3 then raise exception 'Too many pending uploads' using errcode='23514'; end if;
  insert into public.exam_uploads(id,exam_id,uploaded_by,kind,original_name,expected_size,mime_type)
    values(p_upload_id,e.id,p_actor_id,p_kind,p_name,p_size,p_mime) returning * into u;
  if p_kind='PDF' then
    select coalesce(max(version),0)+1 into v from public.exam_files where exam_id=e.id;
    insert into public.exam_files(id,exam_id,version,object_key,size_bytes,mime_type,uploaded_by)
      values(u.id,e.id,v,'exams/'||e.id::text||'/'||u.id::text||'.pdf',p_size,p_mime,p_actor_id);
  end if;
  return to_jsonb(u);
end $$;

create function public.teorema_finish_exam_upload(p_actor_id uuid,p_upload_id uuid,p_sha256 text,
  p_pages integer,p_cover_url text) returns jsonb
language plpgsql security invoker set search_path='' as $$
declare u public.exam_uploads; e public.exams; old_file uuid; old_version integer; new_version integer; event text;
begin
  perform teorema_private.commerce_assert_admin(p_actor_id);
  select * into u from public.exam_uploads where id=p_upload_id;
  if not found then raise exception 'Upload not found' using errcode='P0002'; end if;
  perform pg_advisory_xact_lock(hashtextextended('exam:'||u.exam_id::text,0));
  select * into e from public.exams where id=u.exam_id for update;
  select * into u from public.exam_uploads where id=p_upload_id for update;
  if u.state='VALIDATED' then return to_jsonb(e); end if;
  if u.state<>'UPLOADING' or e.state='ARCHIVED' or u.created_at<now()-interval '48 hours'
    or p_sha256 is null or p_sha256 !~ '^[a-f0-9]{64}$' then
    raise exception 'Upload cannot be finalized' using errcode='23514'; end if;
  if u.kind='PDF' then
    if p_pages is not null and p_pages not between 1 and 2000 then
      raise exception 'Invalid page count' using errcode='22023'; end if;
    if not exists(select 1 from storage.objects o join storage.buckets b on b.id=o.bucket_id
      where b.id='teorema-provas' and not b.public and o.name='exams/'||e.id::text||'/'||u.id::text||'.pdf') then
      raise exception 'Private final object missing' using errcode='23514'; end if;
    select id,version into old_file,old_version from public.exam_files where exam_id=e.id and is_current for update;
    select version into new_version from public.exam_files where id=u.id;
    if old_version is not null and new_version<=old_version then
      raise exception 'Newer version already current; cancel stale upload' using errcode='23514'; end if;
    update public.exam_files set is_current=false where exam_id=e.id and is_current;
    update public.exam_files set validation_status='VALIDATED',sha256=p_sha256,pages=p_pages,validated_at=now(),is_current=true
      where id=u.id;
    event:='EXAM_FILE_VALIDATED';
    if old_file is not null then
      insert into public.admin_audit_events(actor_id,operation_id,action,entity_id)
        values(p_actor_id,gen_random_uuid(),'EXAM_FILE_REPLACED',old_file);
    end if;
  else
    if p_cover_url is null or p_cover_url !~ '^https://' or length(p_cover_url)>2000 or not exists
      (select 1 from storage.objects o join storage.buckets b on b.id=o.bucket_id where b.id='teorema-covers' and b.public
        and o.name='exams/'||e.id::text||'/'||u.id::text||'.webp') then
      raise exception 'Validated cover missing' using errcode='23514'; end if;
    update public.exams set cover_url=p_cover_url where id=e.id;
    event:='EXAM_COVER_VALIDATED';
  end if;
  update public.exam_uploads set state='VALIDATED' where id=u.id;
  update public.exams set revision=revision+1,updated_at=now() where id=e.id returning * into e;
  insert into public.admin_audit_events(actor_id,operation_id,action,entity_id) values(p_actor_id,u.id,event,u.id);
  return to_jsonb(e);
end $$;

create function public.teorema_reject_exam_upload(p_actor_id uuid,p_upload_id uuid,p_reason text) returns void
language plpgsql security invoker set search_path='' as $$
declare u public.exam_uploads;
begin
  perform teorema_private.commerce_assert_admin(p_actor_id);
  select * into u from public.exam_uploads where id=p_upload_id;
  if not found then raise exception 'Upload not found' using errcode='P0002'; end if;
  perform pg_advisory_xact_lock(hashtextextended('exam:'||u.exam_id::text,0));
  perform 1 from public.exams where id=u.exam_id for update;
  select * into u from public.exam_uploads where id=p_upload_id for update;
  if u.state='VALIDATED' then raise exception 'Validated history cannot be rejected' using errcode='23514'; end if;
  if u.state='REJECTED' then return; end if;
  if p_reason is null or length(btrim(p_reason)) not between 5 and 1000 then raise exception 'Reason required' using errcode='22023'; end if;
  update public.exam_uploads set state='REJECTED',rejection_reason=p_reason where id=u.id;
  if u.kind='PDF' then update public.exam_files set validation_status='REJECTED' where id=u.id and not is_current; end if;
  insert into public.admin_audit_events(actor_id,operation_id,action,entity_id,reason)
    values(p_actor_id,u.id,case u.kind when 'PDF' then 'EXAM_FILE_REJECTED' else 'EXAM_COVER_REJECTED' end,u.id,p_reason);
end $$;

-- Opens an ad session for a confirmed account and a published exam with a downloadable PDF.
-- A new session for the same account and exam closes the previous open one.
create function public.teorema_start_exam_unlock(p_user_id uuid,p_exam_id uuid) returns jsonb
language plpgsql security invoker set search_path='' as $$
declare u teorema_private.exam_unlocks;
begin
  perform teorema_private.commerce_assert_user(p_user_id);
  if p_exam_id is null then raise exception 'Invalid exam' using errcode='22023'; end if;
  if not exists(select 1 from public.exams e
    join public.exam_files f on f.exam_id=e.id and f.is_current and f.validation_status='VALIDATED'
    join storage.objects o on o.bucket_id=f.bucket_id and o.name=f.object_key
    where e.id=p_exam_id and e.state='PUBLISHED') then
    raise exception 'Exam not available' using errcode='P0002'; end if;
  update teorema_private.exam_unlocks set expires_at=now()
    where user_id=p_user_id and exam_id=p_exam_id and state='STARTED' and expires_at>now();
  insert into teorema_private.exam_unlocks(user_id,exam_id) values(p_user_id,p_exam_id) returning * into u;
  return jsonb_build_object('nonce',u.id,'expiresAt',u.expires_at,'minSeconds',5);
end $$;

-- Closes an ad session once and returns the current private file to sign for 60 seconds.
-- The web ad SDK offers no server-side verification: this is a deliberate soft barrier
-- (single use, bound to account and exam, 10 minute expiry, minimum 5 seconds after start).
create function public.teorema_complete_exam_unlock(p_user_id uuid,p_exam_id uuid,p_nonce uuid,p_outcome text) returns jsonb
language plpgsql security invoker set search_path='' as $$
declare u teorema_private.exam_unlocks; e public.exams; f public.exam_files;
begin
  perform teorema_private.commerce_assert_user(p_user_id);
  if p_exam_id is null or p_nonce is null or p_outcome is null or p_outcome not in ('GRANTED','NO_FILL') then
    raise exception 'Invalid unlock' using errcode='22023'; end if;
  select * into u from teorema_private.exam_unlocks where id=p_nonce for update;
  if not found or u.user_id<>p_user_id or u.exam_id<>p_exam_id then
    raise exception 'Unlock not found' using errcode='P0002'; end if;
  if u.state='USED' then raise exception 'Unlock already used' using errcode='23514'; end if;
  if u.expires_at<=now() then raise exception 'Unlock expired' using errcode='23514'; end if;
  if now()<u.started_at+interval '5 seconds' then raise exception 'Unlock too early' using errcode='23514'; end if;
  select * into e from public.exams where id=p_exam_id and state='PUBLISHED';
  if not found then raise exception 'Exam not available' using errcode='P0002'; end if;
  select f2.* into f from public.exam_files f2 join storage.objects o on o.bucket_id=f2.bucket_id and o.name=f2.object_key
    where f2.exam_id=e.id and f2.is_current and f2.validation_status='VALIDATED';
  if not found then raise exception 'Exam not available' using errcode='P0002'; end if;
  update teorema_private.exam_unlocks set state='USED',outcome=p_outcome,file_id=f.id,used_at=now() where id=u.id;
  return jsonb_build_object('fileId',f.id,'bucket',f.bucket_id,'objectKey',f.object_key,
    'sha256',f.sha256,'sizeBytes',f.size_bytes,'fileName',e.slug||'.pdf');
end $$;

-- Aggregated counters for the admin tab. No account identifiers leave the database.
create function public.teorema_exam_unlock_stats(p_actor_id uuid) returns jsonb
language plpgsql security invoker set search_path='' as $$
declare result jsonb;
begin
  perform teorema_private.commerce_assert_admin(p_actor_id);
  select coalesce(jsonb_agg(s order by s."examId"),'[]'::jsonb) into result from (
    select exam_id as "examId",count(*)::integer as started,
      count(*) filter(where outcome='GRANTED')::integer as granted,
      count(*) filter(where outcome='NO_FILL')::integer as "noFill",
      count(*) filter(where state='USED')::integer as downloads
    from teorema_private.exam_unlocks group by exam_id) s;
  return result;
end $$;

-- Budgets: two new actions. Function body is unchanged apart from the two new cases.
alter table teorema_private.request_limits drop constraint request_limits_action_check;
alter table teorema_private.request_limits add constraint request_limits_action_check check (action in
  ('LIBRARY_READ','PDF_DOWNLOAD','CART_READ','CART_WRITE','ORDER_CREATE','PRODUCT_UPLOAD','EXAM_UNLOCK','EXAM_DOWNLOAD'));
create or replace function public.teorema_consume_request(p_user_id uuid,p_action text)
returns jsonb language plpgsql security invoker set search_path='' as $$
declare
  v_now timestamptz := clock_timestamp();
  v_limit integer;
  v_seconds integer;
  v_start timestamptz;
  v_requests integer;
begin
  perform teorema_private.commerce_assert_user(p_user_id);
  case p_action
    when 'LIBRARY_READ' then v_limit:=120; v_seconds:=60;
    when 'PDF_DOWNLOAD' then v_limit:=20; v_seconds:=60;
    when 'CART_READ' then v_limit:=120; v_seconds:=60;
    when 'CART_WRITE' then v_limit:=60; v_seconds:=60;
    when 'ORDER_CREATE' then v_limit:=10; v_seconds:=900;
    when 'PRODUCT_UPLOAD' then v_limit:=30; v_seconds:=900;
    when 'EXAM_UNLOCK' then v_limit:=30; v_seconds:=900;
    when 'EXAM_DOWNLOAD' then v_limit:=15; v_seconds:=900;
    else raise exception 'Unknown request action' using errcode='22023';
  end case;

  insert into teorema_private.request_limits as r(user_id,action,window_start,requests)
  values(p_user_id,p_action,v_now,1)
  on conflict(user_id,action) do update set
    requests=case when r.window_start+make_interval(secs=>v_seconds)<=v_now then 1
      else least(r.requests+1,v_limit+1) end,
    window_start=case when r.window_start+make_interval(secs=>v_seconds)<=v_now then v_now
      else r.window_start end
  returning window_start,requests into v_start,v_requests;
  return jsonb_build_object('allowed',v_requests<=v_limit,'retryAfterSeconds',
    case when v_requests<=v_limit then 0
      else greatest(1,least(v_seconds,ceil(extract(epoch from (v_start+make_interval(secs=>v_seconds)-v_now)))::integer)) end);
end $$;

-- Locked-down EXECUTE: server (service_role) only.
do $$ declare f record;
begin
  for f in select p.oid::regprocedure signature from pg_proc p join pg_namespace n on n.oid=p.pronamespace
    where (n.nspname='public' and p.proname in ('teorema_save_exam','teorema_set_exam_state','teorema_reserve_exam_upload',
      'teorema_finish_exam_upload','teorema_reject_exam_upload','teorema_start_exam_unlock','teorema_complete_exam_unlock',
      'teorema_exam_unlock_stats','teorema_consume_request'))
      or (n.nspname='teorema_private' and p.proname in ('exam_upload_guard','exam_unlock_guard')) loop
    execute format('revoke all on function %s from public,anon,authenticated',f.signature);
    execute format('grant execute on function %s to service_role',f.signature);
  end loop;
end $$;
notify pgrst,'reload schema';
commit;
