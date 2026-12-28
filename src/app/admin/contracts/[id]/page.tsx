import Link from "next/link";
import { notFound } from "next/navigation";
import { requireAdmin } from "@/lib/adminAuth";
import { getSupabaseAdmin } from "@/lib/supabaseAdmin";
import { issueContractToClient } from "../actions";

const UUID_REGEX = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
type JsonRecord = Record<string, unknown>;

function getString(record: JsonRecord | null | undefined, key: string) {
  const value = record?.[key];
  return typeof value === "string" ? value : "";
}

function getValue(record: JsonRecord | null | undefined, key: string) {
  const value = record?.[key];
  return value === null || value === undefined || value === "" ? "Not provided" : String(value);
}

function responsibilityLabel(value: string) {
  if (value === "client") return "Client";
  if (value === "unihost") return "UniHost Technologies";
  if (value === "to_be_agreed") return "To be agreed";
  return "Not specified";
}

function vatTreatmentLabel(value: string) {
  if (value === "included") return "Included";
  if (value === "excluded") return "Excluded";
  if (value === "not_applicable") return "Not applicable";
  if (value === "to_be_confirmed") return "To be confirmed before approval";
  return "Not specified";
}

export default async function AdminContractDetailPage({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>;
  searchParams: Promise<{ created?: string; issue?: string; issueError?: string }>;
}) {
  await requireAdmin();
  const { id } = await params;
  const { created, issue, issueError } = await searchParams;
  if (!UUID_REGEX.test(id)) notFound();

  const supabase = getSupabaseAdmin();
  const { data: contract, error } = await supabase
    .from("contracts")
    .select("id, contract_number, status, current_version_id, client_id, client_project_id, quote_request_id, created_at, updated_at")
    .eq("id", id)
    .maybeSingle();

  if (error || !contract) notFound();

  const [clientResult, projectResult, quoteResult, versionResult, versionsResult, signaturesResult, eventsResult, issuesResult, reviewResponsesResult] = await Promise.all([
    supabase.from("clients").select("id, full_name, email, company_name, phone").eq("id", contract.client_id).maybeSingle(),
    supabase.from("client_projects").select("id, title, status, created_at").eq("id", contract.client_project_id).maybeSingle(),
    supabase.from("quote_requests").select("id, name, email, project_type, project_description, features, timeline, budget_range, quote_amount, quote_currency, quote_valid_until, quote_notes, client_response, client_response_at").eq("id", contract.quote_request_id).maybeSingle(),
    contract.current_version_id
      ? supabase.from("contract_versions").select("id, version_number, title, scope_snapshot, quote_snapshot, terms_text, template_data, contract_document, total_amount, currency, deposit_percent, balance_percent, document_path, document_sha256, issued_at, expires_at, created_at").eq("id", contract.current_version_id).maybeSingle()
      : Promise.resolve({ data: null, error: null }),
    supabase.from("contract_versions").select("id, version_number, title, created_at, document_sha256").eq("contract_id", id).order("version_number", { ascending: false }),
    supabase.from("contract_signatures").select("id, version_id, signer_role, signer_name, signature_method, consent_text, document_sha256, signed_at").eq("contract_id", id).order("signed_at", { ascending: false }),
    supabase.from("contract_events").select("id, event_type, actor_role, client_visible, details, created_at").eq("contract_id", id).order("created_at", { ascending: false }),
    supabase.from("contract_issues").select("id, status, recipient_email, token_expires_at, provider_message_id, sent_at, approved_by_email, approved_at, failure_reason, created_at").eq("contract_id", id).order("created_at", { ascending: false }),
    supabase.from("contract_review_responses").select("id, issue_id, version_id, recipient_email, reviewer_name, decision, comments, acknowledged_not_signature, created_at").eq("contract_id", id).order("created_at", { ascending: false }),
  ]);

  if (clientResult.error || projectResult.error || quoteResult.error || versionResult.error || reviewResponsesResult.error) {
    console.error("Unable to load related contract records.", {
      client: clientResult.error?.message,
      project: projectResult.error?.message,
      quote: quoteResult.error?.message,
      version: versionResult.error?.message,
      reviewResponses: reviewResponsesResult.error?.message,
    });
  }

  const client = clientResult.data;
  const project = projectResult.data;
  const quote = quoteResult.data;
  const version = versionResult.data as (JsonRecord & {
    id: string; version_number: number; title: string; scope_snapshot: JsonRecord;
    quote_snapshot: JsonRecord; terms_text: string; template_data: JsonRecord; contract_document: string | null; total_amount: number | string;
    currency: string; deposit_percent: number | string; balance_percent: number | string;
    created_at: string; document_sha256: string | null;
  }) | null;
  const scope = version?.scope_snapshot ?? {};
  const templateData = version?.template_data ?? {};
  const financeTerms = (templateData.finance && typeof templateData.finance === "object"
    ? templateData.finance
    : {}) as JsonRecord;
  const quoteSnapshot = version?.quote_snapshot ?? {};
  const signatures = signaturesResult.data ?? [];
  const events = eventsResult.data ?? [];
  const versions = versionsResult.data ?? [];
  const issues = issuesResult.data ?? [];
  const reviewResponses = reviewResponsesResult.data ?? [];
  const latestIssue = issues[0] ?? null;
  const canIssueContract = contract.status === "draft"
    && Boolean(version?.contract_document)
    && (!latestIssue || latestIssue.status === "failed" || latestIssue.status === "revoked");

  return (
    <main className="min-h-screen bg-[var(--bg)] px-4 py-8 sm:px-6 sm:py-12">
      <div className="mx-auto max-w-5xl">
        <div className="mb-8">
          <Link href="/admin/contracts" className="text-sm text-[var(--muted)] hover:text-[var(--accent)]">← Back to contracts</Link>
          <div className="mt-3 flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
            <div>
              <p className="text-sm font-semibold uppercase tracking-widest text-[var(--accent)]">{contract.status === "sent_to_client" ? "Client issue workspace" : "Internal draft workspace"}</p>
              <h1 className="mt-2 text-3xl font-bold text-[var(--text)]">{contract.contract_number}</h1>
              <p className="mt-1 text-sm capitalize text-[var(--muted)]">{contract.status.replaceAll("_", " ")}</p>
            </div>
            <Link href={`/admin/quotes/${contract.quote_request_id}`} className="w-fit rounded-lg border border-[var(--card-border)] px-4 py-2 text-sm font-medium text-[var(--text)] hover:border-[var(--accent)]">View originating quotation</Link>
          </div>
        </div>

        {created === "1" && (
          <div role="status" className="mb-6 rounded-xl border border-emerald-500/30 bg-emerald-500/10 px-5 py-4 text-sm font-medium text-emerald-700 dark:text-emerald-400">Internal contract draft created. It has not been sent or signed.</div>
        )}
        {created === "0" && (
          <div role="status" className="mb-6 rounded-xl border border-blue-500/30 bg-blue-500/10 px-5 py-4 text-sm font-medium text-blue-700 dark:text-blue-300">An existing contract was found for this quotation; no duplicate was created.</div>
        )}

        {contract.status === "sent_to_client" ? (
          <div className="mb-6 rounded-xl border border-blue-500/30 bg-blue-500/10 px-5 py-4 text-sm text-blue-800 dark:text-blue-300">
            <strong>Issued to client for review.</strong> The client-facing agreement snapshot is fixed for this version. Acceptance and electronic signing are separate workflow stages and are not available yet.
          </div>
        ) : (
          <div className="mb-6 rounded-xl border border-amber-500/30 bg-amber-500/10 px-5 py-4 text-sm text-amber-800 dark:text-amber-300">
            <strong>Not for client distribution.</strong> This remains an internal draft until an administrator has reviewed the full agreement and explicitly approves issue. The original draft snapshot is retained separately from the client copy.
          </div>
        )}

        {issue === "sent" && (
          <div role="status" className="mb-6 rounded-xl border border-emerald-500/30 bg-emerald-500/10 px-5 py-4 text-sm font-medium text-emerald-700 dark:text-emerald-400">
            Contract issued successfully. Resend confirmed the email request and the client review link is now active.
          </div>
        )}
        {issueError && (
          <div role="alert" className="mb-6 rounded-xl border border-red-500/30 bg-red-500/10 px-5 py-4 text-sm text-red-700 dark:text-red-400">
            {issueError === "approval-required" ? "Confirm the administrator approval statement before issuing the contract." :
             issueError === "invalid-expiry" ? "Choose a valid review-link expiry period." :
             issueError === "email-not-configured" ? "Resend is not configured in this environment. No contract email was sent." :
             issueError === "admin-email" ? "The signed-in administrator email could not be verified." :
             issueError === "not-found" ? "The contract could not be found." :
             issueError === "not-draft" ? "Only an internal draft can be issued. Check the current contract status." :
             issueError === "details-unavailable" ? "The current client, project, quote or contract version could not be loaded." :
             issueError === "recipient-mismatch" ? "The typed email must exactly match the client profile and originating accepted quotation." :
             issueError === "quote-not-accepted" ? "The originating quotation is no longer recorded as accepted." :
             issueError === "document-unavailable" ? "A complete Version 2.0 agreement snapshot is required before issue." :
             issueError === "already-issued" ? "This agreement version has already been issued." :
             issueError === "draft-marker-missing" || issueError === "document-preparation-failed" ? "The document could not be safely prepared as a client-facing issue copy." :
             issueError === "issue-in-progress" ? "An issue is already active or its email outcome needs reconciliation. Do not resend until checked." :
             issueError === "email-delivered-unmarked" ? "Resend accepted the email, but the database could not record the issue. Do not send again; reconcile this issue first." :
             issueError === "delivery-unknown" ? "The email outcome could not be confirmed. Check Resend before taking any further action; the system has blocked another send." :
             "The contract could not be issued. Review the server logs and issue status."}
          </div>
        )}

        <div className="grid gap-6 lg:grid-cols-3">
          <div className="space-y-6 lg:col-span-2">
            <section className="rounded-2xl border border-[var(--card-border)] bg-[var(--surface)] p-6">
              <h2 className="text-lg font-semibold text-[var(--text)]">Client and project</h2>
              <dl className="mt-4 grid gap-4 text-sm sm:grid-cols-2">
                <div><dt className="text-[var(--muted)]">Client</dt><dd className="mt-1 font-medium text-[var(--text)]">{client?.full_name || client?.email || "Client record unavailable"}</dd></div>
                <div><dt className="text-[var(--muted)]">Email</dt><dd className="mt-1 font-medium text-[var(--text)]">{client?.email || "Not provided"}</dd></div>
                <div><dt className="text-[var(--muted)]">Company</dt><dd className="mt-1 font-medium text-[var(--text)]">{client?.company_name || "Not provided"}</dd></div>
                <div><dt className="text-[var(--muted)]">Phone</dt><dd className="mt-1 font-medium text-[var(--text)]">{client?.phone || "Not provided"}</dd></div>
                <div className="sm:col-span-2"><dt className="text-[var(--muted)]">Project</dt><dd className="mt-1 font-medium text-[var(--text)]">{project?.title || "Project record unavailable"}</dd><dd className="mt-1 text-xs capitalize text-[var(--muted)]">Project status: {project?.status || "Unknown"}</dd></div>
              </dl>
            </section>

            <section className="rounded-2xl border border-[var(--card-border)] bg-[var(--surface)] p-6">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <h2 className="text-lg font-semibold text-[var(--text)]">Version {version?.version_number ?? "unavailable"} · {version?.title || "Untitled draft"}</h2>
                <span className="rounded-full border border-[var(--card-border)] px-3 py-1 text-xs text-[var(--muted)]">Current version</span>
              </div>
              <div className="mt-5 grid gap-4 sm:grid-cols-2">
                <div><p className="text-xs text-[var(--muted)]">Quotation amount</p><p className="mt-1 text-xl font-bold text-[var(--text)]">{version ? new Intl.NumberFormat("en-KE", { style: "currency", currency: version.currency }).format(Number(version.total_amount)) : "Unavailable"}</p></div>
                <div><p className="text-xs text-[var(--muted)]">VAT treatment</p><p className="mt-1 font-semibold text-[var(--text)]">{vatTreatmentLabel(getString(financeTerms, "vatTreatment"))}</p><p className="mt-1 text-xs text-[var(--muted)]">Draft entry only; verify before approval.</p></div>
              </div>
              {version && (
                <div className="mt-5 grid gap-3 sm:grid-cols-3">
                  {[
                    { label: "Initial deposit", key: "initialDepositPercent", due: "initialDepositDue" },
                    { label: "Development milestone", key: "developmentMilestonePercent", due: "developmentPaymentDue" },
                    { label: "Final payment", key: "finalPaymentPercent", due: "finalPaymentDue" },
                  ].map((item) => {
                    const percent = Number(financeTerms[item.key] ?? 0);
                    return (
                      <div key={item.key} className="rounded-xl bg-[var(--bg)] p-3">
                        <p className="text-xs text-[var(--muted)]">{item.label}</p>
                        <p className="mt-1 font-semibold text-[var(--text)]">{percent}% · {new Intl.NumberFormat("en-KE", { style: "currency", currency: version.currency }).format(Number(version.total_amount) * percent / 100)}</p>
                        <p className="mt-2 text-xs leading-5 text-[var(--muted)]">{getString(financeTerms, item.due) || "Payment trigger not provided"}</p>
                      </div>
                    );
                  })}
                </div>
              )}
              <div className="mt-5 border-t border-[var(--card-border)] pt-5">
                <h3 className="text-sm font-semibold text-[var(--text)]">Scope snapshot</h3>
                <dl className="mt-3 grid gap-3 text-sm sm:grid-cols-2">
                  <div><dt className="text-[var(--muted)]">Project type</dt><dd className="mt-1 text-[var(--text)]">{getValue(scope, "project_type")}</dd></div>
                  <div><dt className="text-[var(--muted)]">Timeline</dt><dd className="mt-1 text-[var(--text)]">{getValue(scope, "timeline")}</dd></div>
                  <div className="sm:col-span-2"><dt className="text-[var(--muted)]">Description</dt><dd className="mt-1 whitespace-pre-wrap leading-6 text-[var(--text)]">{getValue(scope, "project_description")}</dd></div>
                  <div className="sm:col-span-2"><dt className="text-[var(--muted)]">Features</dt><dd className="mt-1 whitespace-pre-wrap leading-6 text-[var(--text)]">{getValue(scope, "features")}</dd></div>
                </dl>
              </div>
              <div className="mt-5 border-t border-[var(--card-border)] pt-5">
                <h3 className="text-sm font-semibold text-[var(--text)]">Detailed delivery terms</h3>
                <dl className="mt-3 grid gap-4 text-sm sm:grid-cols-2">
                  <div className="sm:col-span-2"><dt className="text-[var(--muted)]">Scope of work</dt><dd className="mt-1 whitespace-pre-wrap leading-6 text-[var(--text)]">{getValue(scope, "scope_of_work")}</dd></div>
                  <div className="sm:col-span-2"><dt className="text-[var(--muted)]">Deliverables</dt><dd className="mt-1 whitespace-pre-wrap leading-6 text-[var(--text)]">{getValue(scope, "deliverables")}</dd></div>
                  <div className="sm:col-span-2"><dt className="text-[var(--muted)]">Exclusions</dt><dd className="mt-1 whitespace-pre-wrap leading-6 text-[var(--text)]">{getValue(scope, "exclusions")}</dd></div>
                  <div><dt className="text-[var(--muted)]">Proposed start date</dt><dd className="mt-1 text-[var(--text)]">{getValue(scope, "estimated_start_date")}</dd></div>
                  <div><dt className="text-[var(--muted)]">Included revision rounds</dt><dd className="mt-1 text-[var(--text)]">{getValue(scope, "revision_rounds")}</dd></div>
                  <div><dt className="text-[var(--muted)]">Post-launch support</dt><dd className="mt-1 text-[var(--text)]">{scope.support_days === null || scope.support_days === undefined ? "Not specified" : `${getValue(scope, "support_days")} days (proposed)`}</dd></div>
                  <div><dt className="text-[var(--muted)]">Hosting and domain</dt><dd className="mt-1 text-[var(--text)]">{responsibilityLabel(getString(scope, "hosting_responsibility"))}</dd></div>
                  <div><dt className="text-[var(--muted)]">Third-party costs</dt><dd className="mt-1 text-[var(--text)]">{responsibilityLabel(getString(scope, "third_party_costs_responsibility"))}</dd></div>
                  <div className="sm:col-span-2"><dt className="text-[var(--muted)]">Delivery milestones</dt><dd className="mt-1 whitespace-pre-wrap leading-6 text-[var(--text)]">{getValue(scope, "milestones")}</dd></div>
                  <div className="sm:col-span-2"><dt className="text-[var(--muted)]">Client responsibilities</dt><dd className="mt-1 whitespace-pre-wrap leading-6 text-[var(--text)]">{getValue(scope, "client_responsibilities")}</dd></div>
                  <div className="sm:col-span-2"><dt className="text-[var(--muted)]">Change-request process</dt><dd className="mt-1 whitespace-pre-wrap leading-6 text-[var(--text)]">{getValue(scope, "change_request_process")}</dd></div>
                </dl>
              </div>
              <div className="mt-5 border-t border-[var(--card-border)] pt-5">
                <h3 className="text-sm font-semibold text-[var(--text)]">Internal review notice</h3>
                <p className="mt-2 whitespace-pre-wrap rounded-xl bg-[var(--bg)] p-4 text-sm leading-6 text-[var(--muted)]">{version?.terms_text || "No internal review notice is available."}</p>
              </div>
              <div className="mt-5 border-t border-[var(--card-border)] pt-5">
                <h3 className="text-sm font-semibold text-[var(--text)]">Source quotation snapshot</h3>
                <p className="mt-2 text-sm text-[var(--muted)]">Quote amount: {getValue(quoteSnapshot, "quote_amount")} {getString(quoteSnapshot, "quote_currency")}</p>
                <p className="mt-1 text-sm text-[var(--muted)]">Valid until: {getValue(quoteSnapshot, "quote_valid_until")}</p>
                <p className="mt-1 text-sm text-[var(--muted)]">Client acceptance recorded: {quote?.client_response_at ? new Date(quote.client_response_at).toLocaleString("en-KE", { timeZone: "Africa/Nairobi" }) : "Not available"}</p>
                <p className="mt-2 whitespace-pre-wrap text-sm leading-6 text-[var(--text)]">{getValue(quoteSnapshot, "quote_notes")}</p>
              </div>
            </section>

            <section className="rounded-2xl border border-[var(--card-border)] bg-[var(--surface)] p-6">
              <div className="flex flex-wrap items-start justify-between gap-3">
                <div>
                  <h2 className="text-lg font-semibold text-[var(--text)]">Full service agreement · Version 2.0</h2>
                  <p className="mt-1 text-xs text-[var(--muted)]">Stored document snapshot for this contract version. It will not change if the form or template is later updated.</p>
                </div>
                <span className="rounded-full border border-amber-500/40 bg-amber-500/10 px-3 py-1 text-xs font-semibold text-amber-700 dark:text-amber-300">Internal draft only</span>
              </div>
              {version?.contract_document ? (
                <pre className="mt-5 max-h-[1100px] overflow-auto whitespace-pre-wrap break-words rounded-xl border border-[var(--card-border)] bg-[var(--bg)] p-5 font-sans text-sm leading-7 text-[var(--text)]">{version.contract_document}</pre>
              ) : (
                <div className="mt-5 rounded-xl border border-amber-500/30 bg-amber-500/10 p-4 text-sm text-amber-800 dark:text-amber-300">
                  This is an earlier contract version created before the Version 2.0 document snapshot was introduced. Its original scope and quote snapshots are preserved above.
                </div>
              )}
            </section>

            <section className="rounded-2xl border border-[var(--card-border)] bg-[var(--surface)] p-6">
              <h2 className="text-lg font-semibold text-[var(--text)]">Version history</h2>
              <div className="mt-4 space-y-3">
                {versions.map((item) => (
                  <div key={item.id} className="flex flex-wrap items-center justify-between gap-3 rounded-xl bg-[var(--bg)] p-3 text-sm">
                    <div><p className="font-medium text-[var(--text)]">Version {item.version_number}: {item.title}</p><p className="mt-1 text-xs text-[var(--muted)]">{new Date(item.created_at).toLocaleString("en-KE", { timeZone: "Africa/Nairobi" })}</p></div>
                    <span className="text-xs text-[var(--muted)]">{item.document_sha256 ? "Document hash recorded" : "No signed document hash"}</span>
                  </div>
                ))}
              </div>
            </section>
          </div>

          <aside className="space-y-6">
            <section className="rounded-2xl border border-[var(--card-border)] bg-[var(--surface)] p-5">
              <h2 className="font-semibold text-[var(--text)]">Execution status</h2>
              <dl className="mt-4 space-y-3 text-sm">
                <div className="flex justify-between gap-3"><dt className="text-[var(--muted)]">Client signatures</dt><dd className="font-medium text-[var(--text)]">{signatures.filter(s => s.signer_role === "client").length}</dd></div>
                <div className="flex justify-between gap-3"><dt className="text-[var(--muted)]">UniHost signatures</dt><dd className="font-medium text-[var(--text)]">{signatures.filter(s => s.signer_role === "unihost").length}</dd></div>
                <div className="flex justify-between gap-3"><dt className="text-[var(--muted)]">Client review responses</dt><dd className="font-medium text-[var(--text)]">{reviewResponses.length}</dd></div>
              <div className="flex justify-between gap-3"><dt className="text-[var(--muted)]">Audit events</dt><dd className="font-medium text-[var(--text)]">{events.length}</dd></div>
              </dl>
              <p className="mt-4 text-xs leading-5 text-[var(--muted)]">A client may request revisions or confirm that the terms are acceptable for the next signing step. That review response is recorded separately and does not create an electronic signature or execute the agreement. Electronic signing remains a separate stage.</p>
            </section>

            <section className="rounded-2xl border border-[var(--card-border)] bg-[var(--surface)] p-5">
              <h2 className="font-semibold text-[var(--text)]">Client issue and delivery</h2>
              {latestIssue ? (
                <div className="mt-4 space-y-3 text-sm">
                  <div className="flex items-center justify-between gap-3">
                    <span className="text-[var(--muted)]">Latest issue status</span>
                    <span className="font-semibold capitalize text-[var(--text)]">{latestIssue.status.replaceAll("_", " ")}</span>
                  </div>
                  <div>
                    <p className="text-xs text-[var(--muted)]">Recipient</p>
                    <p className="mt-1 break-all font-medium text-[var(--text)]">{latestIssue.recipient_email}</p>
                  </div>
                  <div>
                    <p className="text-xs text-[var(--muted)]">Approved by</p>
                    <p className="mt-1 break-all text-[var(--text)]">{latestIssue.approved_by_email}</p>
                  </div>
                  {latestIssue.sent_at && (
                    <div>
                      <p className="text-xs text-[var(--muted)]">Email accepted by provider</p>
                      <p className="mt-1 text-[var(--text)]">{new Date(latestIssue.sent_at).toLocaleString("en-KE", { timeZone: "Africa/Nairobi" })}</p>
                    </div>
                  )}
                  <div>
                    <p className="text-xs text-[var(--muted)]">Review link expires</p>
                    <p className="mt-1 text-[var(--text)]">{new Date(latestIssue.token_expires_at).toLocaleString("en-KE", { timeZone: "Africa/Nairobi" })}</p>
                  </div>
                  {latestIssue.status === "delivery_unknown" || latestIssue.status === "reserved" ? (
                    <p className="rounded-lg border border-amber-500/30 bg-amber-500/10 p-3 text-xs leading-5 text-amber-800 dark:text-amber-300">
                      Do not retry this email. Check the Resend activity log and reconcile the delivery outcome first.
                    </p>
                  ) : null}
                </div>
              ) : (
                <p className="mt-3 text-sm text-[var(--muted)]">No client issue has been recorded for this contract.</p>
              )}

              {canIssueContract && (
                <form action={issueContractToClient} className="mt-5 space-y-4 border-t border-[var(--card-border)] pt-5">
                  <input type="hidden" name="contractId" value={id} />
                  <div>
                    <h3 className="text-sm font-semibold text-[var(--text)]">Approve and send for client review</h3>
                    <p className="mt-1 text-xs leading-5 text-[var(--muted)]">The agreement is sent as a private, time-limited review link. The original internal draft remains preserved.</p>
                  </div>
                  <div className="rounded-lg bg-[var(--bg)] p-3">
                    <p className="text-xs text-[var(--muted)]">Client email on profile</p>
                    <p className="mt-1 break-all text-sm font-semibold text-[var(--text)]">{client?.email || "No client email available"}</p>
                  </div>
                  <div>
                    <label htmlFor="confirmRecipientEmail" className="mb-1 block text-xs font-medium text-[var(--text)]">Retype the exact client email to confirm the recipient</label>
                    <input id="confirmRecipientEmail" name="confirmRecipientEmail" type="email" required autoComplete="off" placeholder="Type the client email exactly" className="w-full rounded-lg border border-[var(--card-border)] bg-[var(--bg)] px-3 py-2.5 text-sm text-[var(--text)]" />
                  </div>
                  <div>
                    <label htmlFor="expirationDays" className="mb-1 block text-xs font-medium text-[var(--text)]">Private review link expiry</label>
                    <select id="expirationDays" name="expirationDays" defaultValue="14" className="w-full rounded-lg border border-[var(--card-border)] bg-[var(--bg)] px-3 py-2.5 text-sm text-[var(--text)]">
                      <option value="7">7 days</option>
                      <option value="14">14 days</option>
                      <option value="30">30 days</option>
                    </select>
                  </div>
                  <label className="flex items-start gap-3 text-xs leading-5 text-[var(--text)]">
                    <input type="checkbox" name="approvalConfirmed" required className="mt-1 h-4 w-4 rounded border-[var(--card-border)]" />
                    <span>I confirm that I have reviewed the full agreement and that the parties, authority, project scope, fees, payment stages, tax treatment and contract terms are accurate and approved for issue to this client.</span>
                  </label>
                  <p className="text-xs leading-5 text-[var(--muted)]">This records your administrator approval in the audit trail. It does not replace independent legal review or create an electronic signature.</p>
                  <button type="submit" disabled={!client?.email} className="w-full rounded-lg bg-[var(--accent)] px-4 py-3 text-sm font-semibold text-white hover:opacity-90 disabled:cursor-not-allowed disabled:opacity-50">
                    Approve &amp; Send Contract
                  </button>
                </form>
              )}
            </section>

            <section className="rounded-2xl border border-[var(--card-border)] bg-[var(--surface)] p-5">
              <h2 className="font-semibold text-[var(--text)]">Client review responses</h2>
              {reviewResponses.length ? (
                <div className="mt-4 space-y-4">
                  {reviewResponses.map((reviewResponse) => (
                    <article key={reviewResponse.id} className="rounded-xl border border-[var(--card-border)] bg-[var(--bg)] p-4">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <p className="text-sm font-semibold text-[var(--text)]">
                          {reviewResponse.decision === "revision_requested" ? "Revision requested" : "Terms confirmed for next signing step"}
                        </p>
                        <p className="text-xs text-[var(--muted)]">
                          {new Date(reviewResponse.created_at).toLocaleString("en-KE", { timeZone: "Africa/Nairobi" })}
                        </p>
                      </div>
                      <p className="mt-2 break-all text-xs text-[var(--muted)]">
                        {reviewResponse.reviewer_name} · {reviewResponse.recipient_email}
                      </p>
                      {reviewResponse.comments ? (
                        <div className="mt-3">
                          <p className="text-xs font-semibold text-[var(--muted)]">Client comments</p>
                          <p className="mt-1 whitespace-pre-wrap text-sm leading-6 text-[var(--text)]">{reviewResponse.comments}</p>
                        </div>
                      ) : (
                        <p className="mt-3 text-sm text-[var(--muted)]">No additional comments supplied.</p>
                      )}
                      <p className="mt-3 text-xs leading-5 text-[var(--muted)]">
                        Review response only · Not an electronic signature · Agreement not executed.
                      </p>
                    </article>
                  ))}
                </div>
              ) : (
                <p className="mt-3 text-sm text-[var(--muted)]">No client review response has been submitted.</p>
              )}
            </section>

            <section className="rounded-2xl border border-[var(--card-border)] bg-[var(--surface)] p-5">
              <h2 className="font-semibold text-[var(--text)]">Audit trail</h2>
              <div className="mt-4 space-y-4">
                {events.map((event) => (
                  <div key={event.id} className="border-l-2 border-[var(--accent)] pl-3">
                    <p className="text-sm font-medium capitalize text-[var(--text)]">{event.event_type.replaceAll("_", " ")}</p>
                    <p className="mt-1 text-xs text-[var(--muted)]">{event.actor_role || "System"} · {new Date(event.created_at).toLocaleString("en-KE", { timeZone: "Africa/Nairobi" })}</p>
                  </div>
                ))}
              </div>
            </section>
          </aside>
        </div>
      </div>
    </main>
  );
}
