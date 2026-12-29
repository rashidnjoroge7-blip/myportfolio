-- Contract signing workflow foundation.
-- Client signs first; service provider countersigns second.
-- Signing is separate from the client's review acceptance.

create table public.contract_signing_sessions (
  id uuid primary key default gen_random_uuid(),
  contract_id uuid not null references public.contracts(id) on delete restrict,
  version_id uuid not null references public.contract_versions(id) on delete restrict,
  provider_key text not null default 'gopaperless'
    check (provider_key in ('gopaperless', 'manual', 'other')),
  status text not null default 'draft'
    check (status in (
      'draft', 'ready', 'awaiting_client', 'awaiting_provider',
      'completed', 'declined', 'cancelled', 'expired', 'failed'
    )),
  provider_document_id text,
  provider_envelope_id text,
  provider_status text,
  idempotency_key text not null unique default gen_random_uuid()::text,
  original_document_path text,
  original_document_sha256 char(64)
    check (
      original_document_sha256 is null
      or original_document_sha256 ~ '^[0-9a-f]{64}$'
    ),
  signed_document_path text,
  signed_document_sha256 char(64)
    check (
      signed_document_sha256 is null
      or signed_document_sha256 ~ '^[0-9a-f]{64}$'
    ),
  evidence_document_path text,
  certificate_path text,
  submitted_at timestamptz,
  completed_at timestamptz,
  last_webhook_at timestamptz,
  last_error text,
  metadata jsonb not null default '{}'::jsonb,
  created_by uuid references auth.users(id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create unique index contract_signing_sessions_one_active_per_version
  on public.contract_signing_sessions (contract_id, version_id)
  where status in (
    'draft', 'ready', 'awaiting_client', 'awaiting_provider'
  );

create unique index contract_signing_sessions_provider_envelope_unique
  on public.contract_signing_sessions (provider_key, provider_envelope_id)
  where provider_envelope_id is not null;

create index contract_signing_sessions_contract_created_idx
  on public.contract_signing_sessions (contract_id, created_at desc);


create table public.contract_signing_parties (
  id uuid primary key default gen_random_uuid(),
  session_id uuid not null
    references public.contract_signing_sessions(id) on delete restrict,
  sequence_number smallint not null
    check (sequence_number in (1, 2)),
  signer_role text not null
    check (signer_role in ('client', 'provider')),
  signer_name text not null,
  signer_email text not null,
  auth_user_id uuid references auth.users(id) on delete set null,
  provider_signer_id text,
  status text not null default 'pending'
    check (status in (
      'pending', 'invited', 'viewed', 'signed',
      'declined', 'expired', 'cancelled'
    )),
  invite_sent_at timestamptz,
  viewed_at timestamptz,
  signed_at timestamptz,
  signature_record_id uuid
    references public.contract_signatures(id) on delete set null,
  decline_reason text,
  metadata jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),

  constraint contract_signing_parties_order_matches_role
    check (
      (signer_role = 'client' and sequence_number = 1)
      or
      (signer_role = 'provider' and sequence_number = 2)
    )
);

create unique index contract_signing_parties_one_role_per_session
  on public.contract_signing_parties (session_id, signer_role);

create unique index contract_signing_parties_one_sequence_per_session
  on public.contract_signing_parties (session_id, sequence_number);

create index contract_signing_parties_session_order_idx
  on public.contract_signing_parties (session_id, sequence_number);


create table public.contract_signing_webhook_events (
  id uuid primary key default gen_random_uuid(),
  provider_key text not null
    check (provider_key in ('gopaperless', 'manual', 'other')),
  provider_event_id text not null,
  session_id uuid
    references public.contract_signing_sessions(id) on delete set null,
  contract_id uuid
    references public.contracts(id) on delete set null,
  event_type text not null,
  payload_sha256 char(64) not null
    check (payload_sha256 ~ '^[0-9a-f]{64}$'),
  sanitized_payload jsonb not null default '{}'::jsonb,
  signature_verified boolean not null default false,
  processing_status text not null default 'received'
    check (processing_status in (
      'received', 'processed', 'ignored', 'failed', 'rejected'
    )),
  received_at timestamptz not null default now(),
  processed_at timestamptz,
  error_message text,

  constraint contract_signing_webhook_provider_event_unique
    unique (provider_key, provider_event_id)
);

create index contract_signing_webhook_session_received_idx
  on public.contract_signing_webhook_events (session_id, received_at desc);


-- Restrict direct table access. Application operations use the server-side
-- service-role client; RLS remains enabled as defence in depth.

alter table public.contract_signing_sessions enable row level security;
alter table public.contract_signing_parties enable row level security;
alter table public.contract_signing_webhook_events enable row level security;

revoke all on table public.contract_signing_sessions
  from public, anon, authenticated;
revoke all on table public.contract_signing_parties
  from public, anon, authenticated;
revoke all on table public.contract_signing_webhook_events
  from public, anon, authenticated;

grant all on table public.contract_signing_sessions to service_role;
grant all on table public.contract_signing_parties to service_role;
grant all on table public.contract_signing_webhook_events to service_role;

create policy "Service role manages contract signing sessions"
  on public.contract_signing_sessions
  for all
  to service_role
  using (true)
  with check (true);

create policy "Service role manages contract signing parties"
  on public.contract_signing_parties
  for all
  to service_role
  using (true)
  with check (true);

create policy "Service role manages contract signing webhook events"
  on public.contract_signing_webhook_events
  for all
  to service_role
  using (true)
  with check (true);


-- Private archive bucket for original agreements, signed PDFs and evidence.
insert into storage.buckets (
  id,
  name,
  public,
  file_size_limit,
  allowed_mime_types
)
values (
  'contract-archive',
  'contract-archive',
  false,
  20971520,
  array['application/pdf']
)
on conflict (id) do update
set
  name = excluded.name,
  public = false,
  file_size_limit = excluded.file_size_limit,
  allowed_mime_types = excluded.allowed_mime_types;
