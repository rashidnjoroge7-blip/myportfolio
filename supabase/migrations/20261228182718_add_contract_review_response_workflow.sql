create table public.contract_review_responses (
  id uuid primary key default gen_random_uuid(),
  issue_id uuid not null references public.contract_issues(id) on delete restrict,
  contract_id uuid not null,
  version_id uuid not null,
  recipient_email text not null,
  reviewer_name text not null,
  decision text not null,
  comments text not null default '',
  acknowledged_not_signature boolean not null default false,
  created_at timestamptz not null default now(),
  constraint contract_review_responses_one_per_issue unique (issue_id),
  constraint contract_review_responses_version_contract_fk
    foreign key (version_id, contract_id)
    references public.contract_versions(id, contract_id)
    on update restrict on delete restrict,
  constraint contract_review_responses_recipient_email_check
    check (position('@' in recipient_email) > 1),
  constraint contract_review_responses_reviewer_name_check
    check (char_length(btrim(reviewer_name)) between 2 and 160),
  constraint contract_review_responses_decision_check
    check (decision in ('revision_requested', 'accepted_for_signature')),
  constraint contract_review_responses_comments_length_check
    check (char_length(comments) <= 5000),
  constraint contract_review_responses_revision_comment_check
    check (decision <> 'revision_requested' or char_length(btrim(comments)) > 0),
  constraint contract_review_responses_ack_check
    check (acknowledged_not_signature = true)
);

create index contract_review_responses_contract_created_idx
  on public.contract_review_responses (contract_id, created_at desc);

alter table public.contract_review_responses enable row level security;

revoke all on table public.contract_review_responses from public, anon, authenticated;
grant all on table public.contract_review_responses to service_role;

create policy "service_role_access_contract_review_responses"
  on public.contract_review_responses
  for all
  to service_role
  using (true)
  with check (true);

create or replace function public.submit_contract_review_response(
  p_token_hash text,
  p_reviewer_name text,
  p_decision text,
  p_comments text,
  p_acknowledged_not_signature boolean
)
returns uuid
language plpgsql
security invoker
set search_path = pg_catalog, public
as $function$
declare
  v_issue public.contract_issues%rowtype;
  v_contract public.contracts%rowtype;
  v_version public.contract_versions%rowtype;
  v_response_id uuid;
  v_reviewer_name text := btrim(regexp_replace(coalesce(p_reviewer_name, ''), '\s+', ' ', 'g'));
  v_comments text := btrim(coalesce(p_comments, ''));
begin
  if p_token_hash is null or p_token_hash !~ '^[a-f0-9]{64}$' then
    raise exception 'Review link is invalid or expired.';
  end if;

  if char_length(v_reviewer_name) < 2 or char_length(v_reviewer_name) > 160 then
    raise exception 'Enter your full name (2 to 160 characters).';
  end if;

  if p_decision is null or p_decision not in ('revision_requested', 'accepted_for_signature') then
    raise exception 'Choose a valid review response.';
  end if;

  if char_length(v_comments) > 5000 then
    raise exception 'Comments must be 5000 characters or fewer.';
  end if;

  if p_decision = 'revision_requested' and char_length(v_comments) = 0 then
    raise exception 'Add comments describing the requested revisions.';
  end if;

  if p_acknowledged_not_signature is distinct from true then
    raise exception 'Confirm that this response is not an electronic signature.';
  end if;

  select *
    into v_issue
    from public.contract_issues
   where token_hash = p_token_hash
     and status = 'sent'
     and token_expires_at > now()
   for update;

  if not found then
    raise exception 'Review link is invalid, expired, or no longer active.';
  end if;

  select *
    into v_contract
    from public.contracts
   where id = v_issue.contract_id
   for update;

  if not found
     or v_contract.status <> 'sent_to_client'
     or v_contract.current_version_id is distinct from v_issue.version_id then
    raise exception 'This contract is no longer awaiting a client review response.';
  end if;

  select *
    into v_version
    from public.contract_versions
   where id = v_issue.version_id
     and contract_id = v_issue.contract_id;

  if not found
     or v_version.issued_document is null
     or v_version.issued_at is null
     or v_version.document_sha256 is null then
    raise exception 'The issued contract snapshot is unavailable.';
  end if;

  if exists (
    select 1
      from public.contract_review_responses
     where issue_id = v_issue.id
  ) then
    raise exception 'A response has already been submitted for this review link.';
  end if;

  insert into public.contract_review_responses (
    issue_id,
    contract_id,
    version_id,
    recipient_email,
    reviewer_name,
    decision,
    comments,
    acknowledged_not_signature
  )
  values (
    v_issue.id,
    v_issue.contract_id,
    v_issue.version_id,
    v_issue.recipient_email,
    v_reviewer_name,
    p_decision,
    v_comments,
    true
  )
  returning id into v_response_id;

  insert into public.contract_events (
    contract_id,
    version_id,
    event_type,
    actor_role,
    client_visible,
    details
  )
  values (
    v_issue.contract_id,
    v_issue.version_id,
    case
      when p_decision = 'revision_requested' then 'client_revision_requested'
      else 'client_review_accepted_for_signature'
    end,
    'client',
    true,
    jsonb_build_object(
      'review_response_id', v_response_id,
      'issue_id', v_issue.id,
      'recipient_email', v_issue.recipient_email,
      'reviewer_name', v_reviewer_name,
      'decision', p_decision,
      'comments', v_comments,
      'submitted_at', now(),
      'note', 'Review response only. This does not create an electronic signature or execute the agreement.'
    )
  );

  return v_response_id;
end;
$function$;

revoke all on function public.submit_contract_review_response(text, text, text, text, boolean)
  from public, anon, authenticated;

grant execute on function public.submit_contract_review_response(text, text, text, text, boolean)
  to service_role;
