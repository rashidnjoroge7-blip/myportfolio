BEGIN;

ALTER TABLE public.contract_versions
  ADD COLUMN IF NOT EXISTS template_data JSONB NOT NULL DEFAULT '{}'::jsonb,
  ADD COLUMN IF NOT EXISTS contract_document TEXT;

COMMENT ON COLUMN public.contract_versions.template_data IS
  'Versioned form data used to render the Website Design, Development & Digital Business Solutions Agreement.';
COMMENT ON COLUMN public.contract_versions.contract_document IS
  'Immutable rendered agreement text snapshot for this contract version.';

CREATE OR REPLACE FUNCTION public.create_contract_draft_from_accepted_quote(
  p_quote_id UUID,
  p_contract_title TEXT,
  p_draft_details JSONB,
  p_contract_document TEXT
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
  v_result RECORD;
  v_initial NUMERIC;
  v_development NUMERIC;
  v_final NUMERIC;
BEGIN
  IF p_contract_document IS NULL
     OR length(btrim(p_contract_document)) < 1000
     OR length(p_contract_document) > 100000 THEN
    RAISE EXCEPTION 'A complete service agreement document snapshot is required.';
  END IF;

  IF p_draft_details IS NULL OR jsonb_typeof(p_draft_details) <> 'object' THEN
    RAISE EXCEPTION 'Contract draft details must be a JSON object.';
  END IF;

  IF coalesce(p_draft_details->>'initialDepositPercent', '') !~ '^\d{1,3}(\.\d{1,2})?$'
     OR coalesce(p_draft_details->>'developmentMilestonePercent', '') !~ '^\d{1,3}(\.\d{1,2})?$'
     OR coalesce(p_draft_details->>'finalPaymentPercent', '') !~ '^\d{1,3}(\.\d{1,2})?$' THEN
    RAISE EXCEPTION 'All three payment schedule percentages are required and must be numeric.';
  END IF;

  v_initial := (p_draft_details->>'initialDepositPercent')::numeric;
  v_development := (p_draft_details->>'developmentMilestonePercent')::numeric;
  v_final := (p_draft_details->>'finalPaymentPercent')::numeric;

  IF v_initial < 1 OR v_development < 0 OR v_final < 1
     OR v_initial > 99 OR v_development > 99 OR v_final > 99
     OR round(v_initial + v_development + v_final, 2) <> 100 THEN
    RAISE EXCEPTION 'The initial deposit, development milestone and final payment percentages must total exactly 100.';
  END IF;

  -- Reuse the established eligibility, identity, accepted-quote and idempotency
  -- checks. This wrapper adds the complete template snapshot atomically.
  SELECT *
  INTO v_result
  FROM public.create_contract_draft_from_accepted_quote(
    p_quote_id,
    p_contract_title,
    p_draft_details
  );

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Contract draft creation did not return a result.';
  END IF;

  -- Never overwrite an existing version on an idempotent retry.
  IF v_result.created THEN
    UPDATE public.contract_versions AS cv
    SET template_data = p_draft_details,
        contract_document = replace(
          p_contract_document,
          '[System Generated Reference]',
          v_result.contract_number
        ),
        deposit_percent = v_initial,
        balance_percent = 100 - v_initial
    WHERE cv.id = v_result.contract_version_id
      AND cv.contract_id = v_result.contract_id;

    IF NOT FOUND THEN
      RAISE EXCEPTION 'The contract version could not be updated with its agreement snapshot.';
    END IF;
  END IF;

  RETURN QUERY
  SELECT
    v_result.contract_id,
    v_result.contract_number,
    v_result.contract_version_id,
    v_result.client_project_id,
    v_result.created;
END;
$function$;

REVOKE ALL ON FUNCTION
  public.create_contract_draft_from_accepted_quote(UUID, TEXT, JSONB, TEXT)
FROM PUBLIC, anon, authenticated;

GRANT EXECUTE ON FUNCTION
  public.create_contract_draft_from_accepted_quote(UUID, TEXT, JSONB, TEXT)
TO service_role;

COMMIT;
