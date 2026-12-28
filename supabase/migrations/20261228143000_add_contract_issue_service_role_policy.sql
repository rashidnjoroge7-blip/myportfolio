BEGIN;

CREATE POLICY "Service role manages contract issues"
ON public.contract_issues
FOR ALL
TO service_role
USING (true)
WITH CHECK (true);

COMMIT;
