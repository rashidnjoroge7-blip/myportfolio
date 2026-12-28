ALTER TABLE public.contract_versions
  ADD COLUMN IF NOT EXISTS issued_document TEXT;

COMMENT ON COLUMN public.contract_versions.issued_document IS
  'Client-facing immutable agreement snapshot prepared for issue. Kept separately from the original internal draft snapshot.';

CREATE TABLE IF NOT EXISTS public.contract_issues (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  contract_id UUID NOT NULL REFERENCES public.contracts(id) ON DELETE RESTRICT,
  version_id UUID NOT NULL,
  recipient_email TEXT NOT NULL,
  token_hash TEXT NOT NULL UNIQUE,
  token_expires_at TIMESTAMPTZ NOT NULL,
  status TEXT NOT NULL DEFAULT 'reserved'
    CHECK (status IN ('reserved', 'sent', 'failed', 'delivery_unknown', 'revoked')),
  approved_by_email TEXT NOT NULL,
  approved_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  provider_message_id TEXT,
  sent_at TIMESTAMPTZ,
  failure_reason TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  CONSTRAINT contract_issues_version_contract_fk
    FOREIGN KEY (version_id, contract_id)
    REFERENCES public.contract_versions(id, contract_id)
    ON UPDATE RESTRICT ON DELETE RESTRICT,
  CONSTRAINT contract_issues_token_hash_check
    CHECK (token_hash ~ '^[a-f0-9]{64}$'),
  CONSTRAINT contract_issues_recipient_email_check
    CHECK (position('@' in recipient_email) > 1),
  CONSTRAINT contract_issues_expiry_check
    CHECK (token_expires_at > created_at)
);

CREATE INDEX IF NOT EXISTS contract_issues_contract_created_idx
  ON public.contract_issues(contract_id, created_at DESC);

CREATE INDEX IF NOT EXISTS contract_issues_active_contract_idx
  ON public.contract_issues(contract_id)
  WHERE status IN ('reserved', 'sent', 'delivery_unknown');

ALTER TABLE public.contract_issues ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE public.contract_issues FROM PUBLIC, anon, authenticated;
GRANT ALL ON TABLE public.contract_issues TO service_role;

CREATE OR REPLACE FUNCTION public.reserve_contract_issue(
  p_contract_id UUID,
  p_version_id UUID,
  p_recipient_email TEXT,
  p_token_hash TEXT,
  p_token_expires_at TIMESTAMPTZ,
  p_approved_by_email TEXT,
  p_issued_document TEXT,
  p_document_sha256 TEXT
)
RETURNS UUID
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path = pg_catalog, public
AS $function$
DECLARE
  v_contract_status TEXT;
  v_current_version_id UUID;
  v_client_email TEXT;
  v_document TEXT;
  v_active_issue UUID;
  v_issue_id UUID;
  v_recipient TEXT;
  v_approver TEXT;
BEGIN
  v_recipient := lower(btrim(coalesce(p_recipient_email, '')));
  v_approver := lower(btrim(coalesce(p_approved_by_email, '')));

  IF p_contract_id IS NULL OR p_version_id IS NULL THEN
    RAISE EXCEPTION 'A contract and current version are required.';
  END IF;

  IF v_recipient = '' OR position('@' in v_recipient) <= 1 OR position(' ' in v_recipient) > 0 THEN
    RAISE EXCEPTION 'A valid client email address is required.';
  END IF;

  IF v_approver = '' OR position('@' in v_approver) <= 1 THEN
    RAISE EXCEPTION 'The approving administrator email is required.';
  END IF;

  IF coalesce(p_token_hash, '') !~ '^[a-f0-9]{64}$'
     OR coalesce(p_document_sha256, '') !~ '^[a-f0-9]{64}$' THEN
    RAISE EXCEPTION 'The secure token and document fingerprint are invalid.';
  END IF;

  IF p_token_expires_at IS NULL
     OR p_token_expires_at <= now()
     OR p_token_expires_at > now() + interval '31 days' THEN
    RAISE EXCEPTION 'The client review link expiry must be within the next 30 days.';
  END IF;

  IF p_issued_document IS NULL
     OR length(btrim(p_issued_document)) < 1000
     OR length(p_issued_document) > 100000
     OR position('INTERNAL DRAFT' in upper(p_issued_document)) > 0
     OR position('ISSUED TO CLIENT FOR REVIEW' in upper(p_issued_document)) = 0 THEN
    RAISE EXCEPTION 'A complete client-facing issued agreement snapshot is required.';
  END IF;

  SELECT c.status, c.current_version_id, cl.email
  INTO v_contract_status, v_current_version_id, v_client_email
  FROM public.contracts AS c
  JOIN public.clients AS cl ON cl.id = c.client_id
  WHERE c.id = p_contract_id
  FOR UPDATE OF c;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'The contract or its client profile could not be found.';
  END IF;

  IF v_contract_status <> 'draft' THEN
    RAISE EXCEPTION 'Only an internal draft contract can be issued.';
  END IF;

  IF v_current_version_id IS DISTINCT FROM p_version_id THEN
    RAISE EXCEPTION 'Only the current contract version can be issued.';
  END IF;

  IF lower(btrim(coalesce(v_client_email, ''))) <> v_recipient THEN
    RAISE EXCEPTION 'The recipient must match the email address on the client profile.';
  END IF;

  SELECT id
  INTO v_active_issue
  FROM public.contract_issues
  WHERE contract_id = p_contract_id
    AND status IN ('reserved', 'sent', 'delivery_unknown')
  ORDER BY created_at DESC
  LIMIT 1
  FOR UPDATE;

  IF FOUND THEN
    RAISE EXCEPTION 'A contract issue is already active or its delivery outcome requires reconciliation.';
  END IF;

  SELECT contract_document
  INTO v_document
  FROM public.contract_versions
  WHERE id = p_version_id
    AND contract_id = p_contract_id
  FOR UPDATE;

  IF NOT FOUND OR v_document IS NULL OR length(btrim(v_document)) < 1000 THEN
    RAISE EXCEPTION 'The current version has no complete agreement snapshot.';
  END IF;

  INSERT INTO public.contract_issues (
    contract_id,
    version_id,
    recipient_email,
    token_hash,
    token_expires_at,
    status,
    approved_by_email,
    approved_at
  )
  VALUES (
    p_contract_id,
    p_version_id,
    v_recipient,
    lower(p_token_hash),
    p_token_expires_at,
    'reserved',
    v_approver,
    now()
  )
  RETURNING id INTO v_issue_id;

  UPDATE public.contract_versions
  SET issued_document = p_issued_document,
      document_sha256 = lower(p_document_sha256)
  WHERE id = p_version_id
    AND contract_id = p_contract_id;

  INSERT INTO public.contract_events (
    contract_id,
    version_id,
    event_type,
    actor_role,
    client_visible,
    details
  )
  VALUES (
    p_contract_id,
    p_version_id,
    'issue_approved',
    'admin',
    false,
    jsonb_build_object(
      'issue_id', v_issue_id,
      'approved_by_email', v_approver,
      'recipient_email', v_recipient,
      'token_expires_at', p_token_expires_at,
      'document_sha256', lower(p_document_sha256)
    )
  );

  RETURN v_issue_id;
END;
$function$;

CREATE OR REPLACE FUNCTION public.mark_contract_issue_sent(
  p_issue_id UUID,
  p_provider_message_id TEXT
)
RETURNS BOOLEAN
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path = pg_catalog, public
AS $function$
DECLARE
  v_issue_status TEXT;
  v_contract_id UUID;
  v_version_id UUID;
  v_contract_status TEXT;
  v_current_version_id UUID;
  v_recipient TEXT;
  v_token_expires_at TIMESTAMPTZ;
BEGIN
  SELECT i.status, i.contract_id, i.version_id, c.status, c.current_version_id,
         i.recipient_email, i.token_expires_at
  INTO v_issue_status, v_contract_id, v_version_id, v_contract_status,
       v_current_version_id, v_recipient, v_token_expires_at
  FROM public.contract_issues AS i
  JOIN public.contracts AS c ON c.id = i.contract_id
  WHERE i.id = p_issue_id
  FOR UPDATE OF i, c;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'The contract issue reservation could not be found.';
  END IF;

  IF v_issue_status = 'sent' THEN
    RETURN TRUE;
  END IF;

  IF v_issue_status <> 'reserved' THEN
    RAISE EXCEPTION 'The contract issue is not awaiting delivery confirmation.';
  END IF;

  IF v_contract_status <> 'draft' OR v_current_version_id IS DISTINCT FROM v_version_id THEN
    RAISE EXCEPTION 'The contract changed before delivery could be recorded.';
  END IF;

  UPDATE public.contract_issues
  SET status = 'sent',
      provider_message_id = nullif(left(coalesce(p_provider_message_id, ''), 255), ''),
      sent_at = now(),
      failure_reason = NULL,
      updated_at = now()
  WHERE id = p_issue_id;

  UPDATE public.contract_versions
  SET issued_at = coalesce(issued_at, now())
  WHERE id = v_version_id
    AND contract_id = v_contract_id;

  UPDATE public.contracts
  SET status = 'sent_to_client',
      updated_at = now()
  WHERE id = v_contract_id;

  INSERT INTO public.contract_events (
    contract_id,
    version_id,
    event_type,
    actor_role,
    client_visible,
    details
  )
  VALUES (
    v_contract_id,
    v_version_id,
    'sent_to_client',
    'admin',
    true,
    jsonb_build_object(
      'issue_id', p_issue_id,
      'recipient_email', v_recipient,
      'sent_at', now(),
      'token_expires_at', v_token_expires_at,
      'provider_message_id', nullif(left(coalesce(p_provider_message_id, ''), 255), '')
    )
  );

  RETURN TRUE;
END;
$function$;

CREATE OR REPLACE FUNCTION public.mark_contract_issue_delivery_unknown(
  p_issue_id UUID,
  p_failure_reason TEXT
)
RETURNS BOOLEAN
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path = pg_catalog, public
AS $function$
DECLARE
  v_contract_id UUID;
  v_version_id UUID;
BEGIN
  UPDATE public.contract_issues
  SET status = 'delivery_unknown',
      failure_reason = left(coalesce(nullif(btrim(p_failure_reason), ''), 'Email delivery could not be confirmed.'), 500),
      updated_at = now()
  WHERE id = p_issue_id
    AND status = 'reserved'
  RETURNING contract_id, version_id INTO v_contract_id, v_version_id;

  IF NOT FOUND THEN
    RETURN FALSE;
  END IF;

  INSERT INTO public.contract_events (
    contract_id,
    version_id,
    event_type,
    actor_role,
    client_visible,
    details
  )
  VALUES (
    v_contract_id,
    v_version_id,
    'delivery_outcome_unknown',
    'system',
    false,
    jsonb_build_object(
      'issue_id', p_issue_id,
      'note', 'Check the email provider before attempting any further delivery.'
    )
  );

  RETURN TRUE;
END;
$function$;

REVOKE ALL ON FUNCTION public.reserve_contract_issue(UUID, UUID, TEXT, TEXT, TIMESTAMPTZ, TEXT, TEXT, TEXT)
  FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.mark_contract_issue_sent(UUID, TEXT)
  FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.mark_contract_issue_delivery_unknown(UUID, TEXT)
  FROM PUBLIC, anon, authenticated;

GRANT EXECUTE ON FUNCTION public.reserve_contract_issue(UUID, UUID, TEXT, TEXT, TIMESTAMPTZ, TEXT, TEXT, TEXT)
  TO service_role;
GRANT EXECUTE ON FUNCTION public.mark_contract_issue_sent(UUID, TEXT)
  TO service_role;
GRANT EXECUTE ON FUNCTION public.mark_contract_issue_delivery_unknown(UUID, TEXT)
  TO service_role;
