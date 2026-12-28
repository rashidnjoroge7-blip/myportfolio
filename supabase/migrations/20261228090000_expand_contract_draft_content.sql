BEGIN;

-- Add a richer, structured internal-draft input without changing the existing
-- two-argument RPC used by earlier application versions.
CREATE OR REPLACE FUNCTION public.create_contract_draft_from_accepted_quote(
  p_quote_id UUID,
  p_contract_title TEXT,
  p_draft_details JSONB
)
RETURNS TABLE (
  contract_id UUID,
  contract_number TEXT,
  contract_version_id UUID,
  client_project_id UUID,
  created BOOLEAN
)
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path = pg_catalog, public
AS $function$
DECLARE
  v_quote public.quote_requests%ROWTYPE;
  v_project public.client_projects%ROWTYPE;
  v_client public.clients%ROWTYPE;
  v_contract public.contracts%ROWTYPE;
  v_version_id UUID;
  v_title TEXT;
  v_currency TEXT;
  v_details JSONB;
  v_scope_of_work TEXT;
  v_deliverables TEXT;
  v_exclusions TEXT;
  v_timeline TEXT;
  v_estimated_start_date TEXT;
  v_milestones TEXT;
  v_revision_rounds INTEGER;
  v_client_responsibilities TEXT;
  v_change_request_process TEXT;
  v_support_days INTEGER;
  v_hosting_responsibility TEXT;
  v_third_party_costs_responsibility TEXT;
  v_deposit_percent NUMERIC;
  v_deposit_due TEXT;
  v_balance_due TEXT;
BEGIN
  IF p_quote_id IS NULL THEN
    RAISE EXCEPTION 'Quotation ID is required.';
  END IF;

  IF p_draft_details IS NULL OR jsonb_typeof(p_draft_details) <> 'object' THEN
    RAISE EXCEPTION 'Contract draft details must be a JSON object.';
  END IF;

  v_details := p_draft_details;

  SELECT *
  INTO v_quote
  FROM public.quote_requests
  WHERE id = p_quote_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Quotation not found.';
  END IF;

  IF v_quote.client_response IS DISTINCT FROM 'accepted'
     OR v_quote.status NOT IN ('quoted', 'completed') THEN
    RAISE EXCEPTION 'An accepted quotation is required before contract drafting.';
  END IF;

  SELECT *
  INTO v_project
  FROM public.client_projects
  WHERE quote_request_id = p_quote_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Create the client project record before drafting its contract.';
  END IF;

  IF v_project.status IS DISTINCT FROM 'draft' THEN
    RAISE EXCEPTION 'Only a draft client project can enter the new contract workflow.';
  END IF;

  IF v_project.client_id IS NULL THEN
    RAISE EXCEPTION 'The client project is not linked to a client profile.';
  END IF;

  SELECT *
  INTO v_client
  FROM public.clients
  WHERE id = v_project.client_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'The project client profile could not be found.';
  END IF;

  IF lower(btrim(coalesce(v_project.client_email, ''))) <> lower(btrim(v_client.email))
     OR lower(btrim(coalesce(v_quote.email, ''))) <> lower(btrim(v_client.email)) THEN
    RAISE EXCEPTION 'The quotation, project and client profile email addresses do not match.';
  END IF;

  IF v_quote.quote_amount IS NULL OR v_quote.quote_amount <= 0 THEN
    RAISE EXCEPTION 'A positive, administrator-approved quotation amount is required.';
  END IF;

  v_currency := upper(coalesce(nullif(btrim(v_quote.quote_currency), ''), 'KES'));

  IF v_currency NOT IN ('KES', 'USD', 'EUR', 'GBP') THEN
    RAISE EXCEPTION 'The quotation currency is not supported for contract drafting.';
  END IF;

  SELECT *
  INTO v_contract
  FROM public.contracts
  WHERE quote_request_id = p_quote_id
  FOR UPDATE;

  IF FOUND THEN
    IF v_contract.current_version_id IS NULL THEN
      RAISE EXCEPTION 'An existing contract has no current version and requires administrative reconciliation.';
    END IF;

    RETURN QUERY
    SELECT
      v_contract.id,
      v_contract.contract_number,
      v_contract.current_version_id,
      v_contract.client_project_id,
      false;
    RETURN;
  END IF;

  v_title := coalesce(
    nullif(btrim(p_contract_title), ''),
    nullif(btrim(v_project.title), ''),
    nullif(btrim(v_quote.project_name), ''),
    'Service Agreement'
  );

  IF length(v_title) > 180 THEN
    RAISE EXCEPTION 'Contract title must not exceed 180 characters.';
  END IF;

  v_scope_of_work := nullif(btrim(v_details->>'scopeOfWork'), '');
  v_deliverables := nullif(btrim(v_details->>'deliverables'), '');
  v_exclusions := nullif(btrim(v_details->>'exclusions'), '');
  v_timeline := coalesce(
    nullif(btrim(v_details->>'timeline'), ''),
    nullif(btrim(v_quote.timeline), ''),
    'To be agreed after requirements confirmation'
  );
  v_estimated_start_date := nullif(btrim(v_details->>'estimatedStartDate'), '');
  v_milestones := nullif(btrim(v_details->>'milestones'), '');
  v_client_responsibilities := nullif(btrim(v_details->>'clientResponsibilities'), '');
  v_change_request_process := nullif(btrim(v_details->>'changeRequestProcess'), '');
  v_deposit_due := nullif(btrim(v_details->>'depositDue'), '');
  v_balance_due := nullif(btrim(v_details->>'balanceDue'), '');

  IF v_scope_of_work IS NULL OR v_deliverables IS NULL OR v_milestones IS NULL
     OR v_client_responsibilities IS NULL OR v_change_request_process IS NULL
     OR v_deposit_due IS NULL OR v_balance_due IS NULL THEN
    RAISE EXCEPTION 'Scope, deliverables, milestones, responsibilities, change process and payment triggers are required.';
  END IF;

  IF length(v_scope_of_work) > 8000
     OR length(v_deliverables) > 8000
     OR length(coalesce(v_exclusions, '')) > 6000
     OR length(v_timeline) > 500
     OR length(v_milestones) > 6000
     OR length(v_client_responsibilities) > 6000
     OR length(v_change_request_process) > 4000
     OR length(v_deposit_due) > 500
     OR length(v_balance_due) > 500 THEN
    RAISE EXCEPTION 'One or more contract draft fields exceed the permitted length.';
  END IF;

  IF v_estimated_start_date IS NOT NULL THEN
    IF v_estimated_start_date !~ '^\d{4}-\d{2}-\d{2}$' THEN
      RAISE EXCEPTION 'The proposed project start date is invalid.';
    END IF;
    BEGIN
      PERFORM v_estimated_start_date::date;
    EXCEPTION WHEN others THEN
      RAISE EXCEPTION 'The proposed project start date is invalid.';
    END;
  END IF;

  IF coalesce(v_details->>'depositPercent', '50') !~ '^\d{1,2}$' THEN
    RAISE EXCEPTION 'The proposed deposit percentage must be a whole number.';
  END IF;
  v_deposit_percent := coalesce((v_details->>'depositPercent')::numeric, 50);
  IF v_deposit_percent < 1 OR v_deposit_percent > 99 THEN
    RAISE EXCEPTION 'The proposed deposit percentage must be between 1 and 99.';
  END IF;

  IF coalesce(v_details->>'revisionRounds', '2') !~ '^\d{1,2}$' THEN
    RAISE EXCEPTION 'Included revision rounds must be a whole number.';
  END IF;
  v_revision_rounds := coalesce((v_details->>'revisionRounds')::integer, 2);
  IF v_revision_rounds < 0 OR v_revision_rounds > 10 THEN
    RAISE EXCEPTION 'Included revision rounds must be between 0 and 10.';
  END IF;

  IF coalesce(v_details->>'supportDays', '30') !~ '^\d{1,3}$' THEN
    RAISE EXCEPTION 'The proposed support period must be a whole number of days.';
  END IF;
  v_support_days := coalesce((v_details->>'supportDays')::integer, 30);
  IF v_support_days < 0 OR v_support_days > 365 THEN
    RAISE EXCEPTION 'The proposed support period must be between 0 and 365 days.';
  END IF;

  v_hosting_responsibility := coalesce(nullif(v_details->>'hostingResponsibility', ''), 'to_be_agreed');
  v_third_party_costs_responsibility := coalesce(nullif(v_details->>'thirdPartyCostsResponsibility', ''), 'to_be_agreed');

  IF v_hosting_responsibility NOT IN ('client', 'unihost', 'to_be_agreed')
     OR v_third_party_costs_responsibility NOT IN ('client', 'unihost', 'to_be_agreed') THEN
    RAISE EXCEPTION 'Hosting and third-party cost responsibility selections are invalid.';
  END IF;

  INSERT INTO public.contracts (
    quote_request_id,
    client_id,
    client_project_id,
    status
  )
  VALUES (
    p_quote_id,
    v_client.id,
    v_project.id,
    'draft'
  )
  RETURNING * INTO v_contract;

  INSERT INTO public.contract_versions (
    contract_id,
    version_number,
    title,
    scope_snapshot,
    quote_snapshot,
    terms_text,
    total_amount,
    currency,
    deposit_percent,
    balance_percent
  )
  VALUES (
    v_contract.id,
    1,
    v_title,
    jsonb_build_object(
      'client_project_id', v_project.id,
      'project_title', v_project.title,
      'project_type', v_quote.project_type,
      'project_description', v_quote.project_description,
      'features', v_quote.features,
      'timeline', v_timeline,
      'budget_range', v_quote.budget_range,
      'scope_of_work', v_scope_of_work,
      'deliverables', v_deliverables,
      'exclusions', v_exclusions,
      'estimated_start_date', v_estimated_start_date,
      'milestones', v_milestones,
      'revision_rounds', v_revision_rounds,
      'client_responsibilities', v_client_responsibilities,
      'change_request_process', v_change_request_process,
      'support_days', v_support_days,
      'hosting_responsibility', v_hosting_responsibility,
      'third_party_costs_responsibility', v_third_party_costs_responsibility,
      'payment_terms', jsonb_build_object(
        'deposit_due', v_deposit_due,
        'balance_due', v_balance_due
      )
    ),
    jsonb_build_object(
      'quote_request_id', v_quote.id,
      'client_name', v_quote.name,
      'client_email', v_quote.email,
      'company', v_quote.company,
      'phone', v_quote.phone,
      'quote_amount', v_quote.quote_amount,
      'quote_currency', v_currency,
      'quote_valid_until', v_quote.quote_valid_until,
      'quote_notes', v_quote.quote_notes,
      'accepted_at', v_quote.client_response_at
    ),
    E'INTERNAL DRAFT ONLY\n\nThe commercial and delivery details in this version are administrator-proposed working terms. They have not been approved for client issue. Governing law, intellectual property, confidentiality, data protection, liability, termination, dispute resolution and signature provisions require appropriate legal review and explicit administrator approval before this document can be issued or signed.',
    v_quote.quote_amount,
    v_currency,
    v_deposit_percent,
    100 - v_deposit_percent
  )
  RETURNING id INTO v_version_id;

  UPDATE public.contracts
  SET current_version_id = v_version_id,
      updated_at = now()
  WHERE id = v_contract.id;

  INSERT INTO public.contract_events (
    contract_id,
    version_id,
    event_type,
    actor_role,
    client_visible,
    details
  )
  VALUES (
    v_contract.id,
    v_version_id,
    'draft_created',
    'admin',
    false,
    jsonb_build_object(
      'source', 'accepted_quote',
      'quote_request_id', v_quote.id,
      'client_project_id', v_project.id,
      'note', 'Structured internal draft created; legal terms have not been approved.'
    )
  );

  RETURN QUERY
  SELECT
    v_contract.id,
    v_contract.contract_number,
    v_version_id,
    v_project.id,
    true;
END;
$function$;

REVOKE ALL ON FUNCTION
  public.create_contract_draft_from_accepted_quote(UUID, TEXT, JSONB)
FROM PUBLIC, anon, authenticated;

GRANT EXECUTE ON FUNCTION
  public.create_contract_draft_from_accepted_quote(UUID, TEXT, JSONB)
TO service_role;

COMMIT;
