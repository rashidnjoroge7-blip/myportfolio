import { createHash } from "node:crypto";
import { notFound } from "next/navigation";
import { getSupabaseAdmin } from "@/lib/supabaseAdmin";
import PrintContractButton from "./print-button";
import { submitContractReviewResponse } from "./actions";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";
export const metadata = { robots: { index: false, follow: false } };

const TOKEN_REGEX = /^[A-Za-z0-9_-]{43}$/;

function formatMoney(amount: number | string, currency: string) {
  const value = Number(amount);
  if (!Number.isFinite(value)) return "Amount unavailable";
  return new Intl.NumberFormat("en-KE", {
    style: "currency",
    currency,
    minimumFractionDigits: 2,
  }).format(value);
}

export default async function ClientContractReviewPage({
  params,
  searchParams,
}: {
  params: Promise<{ token: string }>;
  searchParams: Promise<{ responseError?: string }>;
}) {
  const { token } = await params;
  const { responseError } = await searchParams;
  if (!TOKEN_REGEX.test(token)) notFound();

  const tokenHash = createHash("sha256").update(token, "utf8").digest("hex");
  const supabase = getSupabaseAdmin();

  const { data: issue, error: issueError } = await supabase
    .from("contract_issues")
    .select("id, contract_id, version_id, recipient_email, token_expires_at")
    .eq("token_hash", tokenHash)
    .eq("status", "sent")
    .gt("token_expires_at", new Date().toISOString())
    .maybeSingle();

  if (issueError || !issue) {
    notFound();
  }

  const [contractResult, versionResult] = await Promise.all([
    supabase
      .from("contracts")
      .select("id, contract_number, status, current_version_id, client_project_id, client_id")
      .eq("id", issue.contract_id)
      .maybeSingle(),
    supabase
      .from("contract_versions")
      .select("id, contract_id, title, total_amount, currency, version_number, issued_document, issued_at, document_sha256")
      .eq("id", issue.version_id)
      .eq("contract_id", issue.contract_id)
      .maybeSingle(),
  ]);

  if (
    contractResult.error ||
    versionResult.error ||
    !contractResult.data ||
    !versionResult.data ||
    contractResult.data.status !== "sent_to_client" ||
    contractResult.data.current_version_id !== issue.version_id ||
    !versionResult.data.issued_document ||
    !versionResult.data.issued_at ||
    !versionResult.data.document_sha256
  ) {
    notFound();
  }

  const issuedDocumentHash = createHash("sha256")
    .update(versionResult.data.issued_document, "utf8")
    .digest("hex");

  if (issuedDocumentHash !== versionResult.data.document_sha256) {
    notFound();
  }

  const [projectResult, clientResult, responseResult] = await Promise.all([
    contractResult.data.client_project_id
      ? supabase
          .from("client_projects")
          .select("title")
          .eq("id", contractResult.data.client_project_id)
          .maybeSingle()
      : Promise.resolve({ data: null, error: null }),
    supabase
      .from("clients")
      .select("full_name")
      .eq("id", contractResult.data?.client_id)
      .maybeSingle(),
    supabase
      .from("contract_review_responses")
      .select("id, recipient_email, reviewer_name, decision, comments, created_at")
      .eq("issue_id", issue.id)
      .maybeSingle(),
  ]);

  if (responseResult.error) {
    console.error("Unable to load contract review response.", responseResult.error.message);
    notFound();
  }

  const response = responseResult.data;
  const contract = contractResult.data;
  const version = versionResult.data;
  const clientName = clientResult.data?.full_name || "Client";
  const projectName = projectResult.data?.title || version.title;
  const expiryDate = new Date(issue.token_expires_at).toLocaleString("en-KE", {
    dateStyle: "long",
    timeStyle: "short",
    timeZone: "Africa/Nairobi",
  });
  const issuedDate = new Date(version.issued_at).toLocaleString("en-KE", {
    dateStyle: "long",
    timeStyle: "short",
    timeZone: "Africa/Nairobi",
  });

  return (
    <main className="min-h-screen bg-slate-100 px-4 py-8 text-slate-900 print:bg-white print:px-0 print:py-0">
      <div className="mx-auto max-w-4xl">
        <header className="mb-6 rounded-2xl bg-slate-900 px-6 py-6 text-white print:hidden">
          <p className="text-xs font-semibold uppercase tracking-[0.2em] text-slate-300">
            UniHost Technologies · Client contract review
          </p>
          <h1 className="mt-3 text-2xl font-bold sm:text-3xl">
            Service Agreement for Review
          </h1>
          <p className="mt-2 text-sm text-slate-300">
            This is the issued client copy. Please read the complete agreement carefully.
          </p>
        </header>

        <section className="mb-5 rounded-2xl border border-slate-200 bg-white p-5 shadow-sm print:mb-3 print:rounded-none print:border-0 print:p-0 print:shadow-none">
          <div className="flex flex-wrap items-start justify-between gap-4">
            <div>
              <p className="text-xs font-semibold uppercase tracking-widest text-slate-500">
                Contract reference
              </p>
              <h2 className="mt-1 text-xl font-bold">{contract.contract_number}</h2>
              <p className="mt-1 text-sm text-slate-600">{projectName}</p>
            </div>
            <span className="rounded-full border border-blue-200 bg-blue-50 px-3 py-1 text-xs font-semibold text-blue-800 print:border-0 print:bg-white print:px-0">
              Issued for review · Not signed
            </span>
          </div>
          <dl className="mt-5 grid gap-4 border-t border-slate-200 pt-4 text-sm sm:grid-cols-3">
            <div>
              <dt className="text-slate-500">Prepared for</dt>
              <dd className="mt-1 font-semibold">{clientName}</dd>
            </div>
            <div>
              <dt className="text-slate-500">Project fee</dt>
              <dd className="mt-1 font-semibold">
                {formatMoney(version.total_amount, version.currency)}
              </dd>
            </div>
            <div>
              <dt className="text-slate-500">Issued</dt>
              <dd className="mt-1 font-semibold">{issuedDate}</dd>
            </div>
          </dl>
        </section>

        <section className="mb-5 rounded-2xl border border-amber-300 bg-amber-50 p-5 text-sm leading-6 text-amber-950 print:hidden">
          <p className="font-semibold">Please review before signing</p>
          <p className="mt-1">
            This link is private and expires on {expiryDate} (East Africa Time).
            Anyone with this link may view the agreement, so do not forward it.
          </p>
          <p className="mt-2">
            This page is for review only. It does not record acceptance or an electronic
            signature, and the agreement is not shown as executed.
          </p>
        </section>

        <div className="mb-4 flex flex-wrap items-center justify-between gap-3 print:hidden">
          <p className="text-sm text-slate-600">
            Version {version.version_number} · Complete agreement text
          </p>
          <PrintContractButton />
        </div>

        <article className="rounded-2xl border border-slate-200 bg-white p-6 shadow-sm sm:p-10 print:rounded-none print:border-0 print:p-0 print:shadow-none">
          <pre className="whitespace-pre-wrap break-words font-sans text-sm leading-7 text-slate-900 print:text-black">
            {version.issued_document}
          </pre>
        </article>

        <section id="client-response" className="mt-6 rounded-2xl border border-slate-200 bg-white p-6 shadow-sm print:hidden">
          {response ? (
            <>
              <p className="text-xs font-semibold uppercase tracking-[0.18em] text-slate-500">Response recorded</p>
              <h2 className="mt-2 text-xl font-bold text-slate-900">
                {response.decision === "revision_requested"
                  ? "Revision request submitted"
                  : "Terms confirmed for the next signing step"}
              </h2>
              <p className="mt-2 text-sm leading-6 text-slate-700">
                Submitted by {response.reviewer_name} for {response.recipient_email} on{" "}
                {new Date(response.created_at).toLocaleString("en-KE", {
                  dateStyle: "long",
                  timeStyle: "short",
                  timeZone: "Africa/Nairobi",
                })}.
              </p>
              {response.comments ? (
                <div className="mt-4 rounded-xl bg-slate-50 p-4">
                  <p className="text-xs font-semibold uppercase tracking-wider text-slate-500">Comments submitted</p>
                  <p className="mt-2 whitespace-pre-wrap text-sm leading-6 text-slate-800">{response.comments}</p>
                </div>
              ) : null}
              <p className="mt-4 text-sm leading-6 text-slate-600">
                {response.decision === "revision_requested"
                  ? "Your comments have been recorded for the provider to review. A revised agreement, if required, will be issued separately."
                  : "Your response confirms that the agreement terms are acceptable for the next signing step. No electronic signature has been applied and the agreement is not executed."}
              </p>
            </>
          ) : (
            <>
              <p className="text-xs font-semibold uppercase tracking-[0.18em] text-slate-500">Client response</p>
              <h2 className="mt-2 text-xl font-bold text-slate-900">Submit your review decision</h2>
              <p className="mt-2 text-sm leading-6 text-slate-700">
                After reading the complete agreement above, you can request revisions or confirm that the terms are acceptable for the next signing step.
              </p>

              {responseError ? (
                <p role="alert" className="mt-4 rounded-lg border border-red-200 bg-red-50 p-3 text-sm leading-5 text-red-800">
                  {responseError === "invalid-name" ? "Enter your full name (2 to 160 characters)." :
                   responseError === "invalid-decision" ? "Choose a valid response using one of the buttons below." :
                   responseError === "comments-required" ? "Please add comments describing the revisions you are requesting." :
                   responseError === "comments-too-long" ? "Your comments exceed the 5,000-character limit." :
                   responseError === "acknowledgement-required" ? "Confirm the acknowledgement before submitting your response." :
                   responseError === "already-submitted" ? "A response has already been submitted for this review link." :
                   responseError === "link-expired" ? "This review link has expired or is no longer active. Contact the provider for assistance." :
                   responseError === "review-closed" ? "This contract is no longer awaiting a response. Contact the provider if you need help." :
                   "Your response could not be recorded. Please try again or contact the provider."}
                </p>
              ) : null}

              <form action={submitContractReviewResponse} className="mt-5 space-y-4">
                <input type="hidden" name="token" value={token} />
                <div>
                  <label htmlFor="reviewerName" className="mb-1 block text-sm font-medium text-slate-800">Your full name</label>
                  <input
                    id="reviewerName"
                    name="reviewerName"
                    type="text"
                    required
                    minLength={2}
                    maxLength={160}
                    autoComplete="name"
                    className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2.5 text-sm text-slate-900 outline-none focus:border-slate-700"
                    placeholder="Enter your full name"
                  />
                </div>
                <div>
                  <label htmlFor="reviewComments" className="mb-1 block text-sm font-medium text-slate-800">
                    Comments or requested changes
                  </label>
                  <textarea
                    id="reviewComments"
                    name="comments"
                    rows={6}
                    maxLength={5000}
                    className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2.5 text-sm leading-6 text-slate-900 outline-none focus:border-slate-700"
                    placeholder="Required when requesting revisions. Optional when confirming the terms are acceptable."
                  />
                  <p className="mt-1 text-xs text-slate-500">Maximum 5,000 characters.</p>
                </div>
                <label className="flex items-start gap-3 rounded-xl bg-slate-50 p-4 text-sm leading-6 text-slate-700">
                  <input
                    type="checkbox"
                    name="acknowledgedNotSignature"
                    required
                    className="mt-1 h-4 w-4 shrink-0 rounded border-slate-300"
                  />
                  <span>
                    I understand that this records a review response only. It is not an electronic signature,
                    does not sign the agreement, and does not make the agreement executed. The name I enter
                    is self-reported; access to this private link does not independently verify my identity
                    or authority to bind the client.
                  </span>
                </label>
                <div className="flex flex-col gap-3 sm:flex-row">
                  <button
                    type="submit"
                    name="decision"
                    value="revision_requested"
                    className="flex-1 rounded-lg border border-slate-400 px-4 py-3 text-sm font-semibold text-slate-800 hover:bg-slate-50"
                  >
                    Request revisions
                  </button>
                  <button
                    type="submit"
                    name="decision"
                    value="accepted_for_signature"
                    className="flex-1 rounded-lg bg-slate-900 px-4 py-3 text-sm font-semibold text-white hover:bg-slate-700"
                  >
                    Confirm terms for signing
                  </button>
                </div>
              </form>
            </>
          )}
        </section>

        <footer className="mt-6 text-center text-xs leading-5 text-slate-500 print:hidden">
          Secure review page · Contract content is a fixed version snapshot ·
          For questions, use the provider contact details recorded in the agreement.
        </footer>
      </div>
    </main>
  );
}
