// src/app/admin/quotes/[id]/page.tsx

import Link from "next/link";
import { notFound } from "next/navigation";
import { requireAdmin } from "@/lib/adminAuth";
import { getSupabaseAdmin } from "@/lib/supabaseAdmin";
import { updateQuoteStatus } from "./actions";
import { finalizePendingQuoteProposal, sendQuoteProposal } from "../actions";
import { convertQuoteToProject, resendClientAccessLink } from "./convertToProject";
import { createContractDraft } from "../../contracts/actions";

export default async function QuoteDetailPage({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>;
  searchParams: Promise<{
    success?: string;
    quoteSent?: string;
    quoteError?: string;
    updated?: string;
    email?: string;
    conversion?: string;
    accessLink?: string;
    contractError?: string;
  }>;
}) {
  await requireAdmin();

  const { id } = await params;

  const { success, quoteSent, quoteError, updated, email, conversion, accessLink, contractError } = await searchParams;

  const supabase = getSupabaseAdmin();

  const { data: quote, error } = await supabase
    .from("quote_requests")
    .select("*")
    .eq("id", id)
    .single();

  if (error || !quote) {
    notFound();
  }

  const {
    data: existingProject,
    error: existingProjectError,
  } = await supabase
    .from("client_projects")
    .select("id, title, status, created_at, client_id, client_email")
    .eq("quote_request_id", quote.id)
    .maybeSingle();

  if (existingProjectError) {
    console.error("Unable to check existing client project:", existingProjectError);
  }

  const {
    data: existingContract,
    error: existingContractError,
  } = await supabase
    .from("contracts")
    .select("id, contract_number, status")
    .eq("quote_request_id", quote.id)
    .maybeSingle();

  if (existingContractError) {
    console.error("Unable to check existing contract:", existingContractError);
  }

  const canConvertQuote =
    quote.status === "quoted" &&
    quote.client_response === "accepted" &&
    !existingProject &&
    !existingProjectError;

  const canResendAccessLink =
    quote.client_response === "accepted" &&
    Boolean(existingProject) &&
    !existingProjectError;

  const hasQuotationAmount =
    quote.quote_amount !== null &&
    quote.quote_amount !== undefined &&
    Number(quote.quote_amount) > 0;

  const canCreateContractDraft =
    quote.client_response === "accepted" &&
    existingProject?.status === "draft" &&
    Boolean(existingProject.client_id) &&
    hasQuotationAmount &&
    !existingProjectError &&
    !existingContractError &&
    !existingContract;

  const currency = quote.quote_currency || "KES";

  const formattedAmount = hasQuotationAmount
    ? new Intl.NumberFormat("en-KE", {
        style: "currency",
        currency,
        minimumFractionDigits: 2,
      }).format(Number(quote.quote_amount))
    : null;
  const isEstimatorSubmission = quote.submission_source === "project_estimator";
  const projectTypeText = String(quote.project_type || "").toLowerCase();
  const defaultProjectCategory = projectTypeText.includes("ecommerce") || projectTypeText.includes("e-commerce")
    ? "E-Commerce Website / Online Store"
    : projectTypeText.includes("landing")
      ? "Business Landing Page"
      : projectTypeText.includes("portfolio")
        ? "Personal / Professional Portfolio Website"
        : projectTypeText.includes("corporate") || projectTypeText.includes("business website")
          ? "Corporate / Business Website"
          : projectTypeText.includes("booking")
            ? "Booking / Appointment Website"
            : projectTypeText.includes("membership")
              ? "Membership / Subscription Platform"
              : projectTypeText.includes("education")
                ? "Educational / Institutional Website"
                : projectTypeText.includes("redesign") || projectTypeText.includes("migration")
                  ? "Website Redesign / Migration"
                  : projectTypeText.includes("webapp") || projectTypeText.includes("web application")
                    ? "Custom Web Application"
                    : "Other Custom Digital Solution";

  const estimatorDetails = quote.estimator_details as {
    category?: string;
    size?: string;
    design?: string;
    features?: string[];
    services?: string[];
  } | null;

  const estimateCurrency = quote.estimate_currency || "KES";

  const formatEstimate = (amount: number) =>
    new Intl.NumberFormat("en-KE", {
      style: "currency",
      currency: estimateCurrency,
      maximumFractionDigits: 0,
    }).format(amount);

  const estimateRange =
    quote.estimate_min != null && quote.estimate_max != null
      ? `${formatEstimate(Number(quote.estimate_min))} – ${formatEstimate(Number(quote.estimate_max))}`
      : "Estimate unavailable";

  const categoryLabels: Record<string, string> = {
    landing: "Landing Page",
    business: "Business Website",
    corporate: "Corporate Website",
    ecommerce: "E-commerce Website",
    webapp: "Custom Web Application",
  };

  const sizeLabels: Record<string, string> = {
    small: "Small",
    medium: "Medium",
    large: "Large",
    enterprise: "Enterprise",
  };

  const designLabels: Record<string, string> = {
    standard: "Standard",
    custom: "Custom",
    premium: "Premium",
  };

  const featureLabels: Record<string, string> = {
    booking: "Booking System",
    payments: "Online Payments",
    accounts: "User Accounts",
    dashboard: "Admin Dashboard",
    integrations: "Third-party Integrations",
    cms: "Content Management System",
    seo: "SEO Setup",
  };

  const serviceLabels: Record<string, string> = {
    hosting: "Hosting",
    maintenance: "Maintenance",
  };
  return (
    <main className="min-h-screen bg-[var(--bg)] px-4 py-8 sm:px-6 sm:py-12">
      <div className="mx-auto max-w-5xl">
        {/* Header */}
        <div className="mb-8 flex flex-col justify-between gap-4 sm:flex-row sm:items-center">
          <div>
            <Link
              href="/admin/quotes"
              className="text-sm text-[var(--muted)] hover:text-[var(--accent)]"
            >
              ← Back to Quotations
            </Link>

            <h1 className="mt-2 text-3xl font-bold text-[var(--text)]">
              Quotation Details
            </h1>

            <p className="mt-1 text-sm text-[var(--muted)]">
              Manage the client request, prepare proposals and track progress.
            </p>
          </div>

          <span className="w-fit rounded-full border border-[var(--card-border)] bg-[var(--surface)] px-4 py-2 text-sm font-medium capitalize text-[var(--muted)]">
            {quote.status}
          </span>
        </div>

        {/* Notifications */}
        {success === "updated" && (
          <div
            role="status"
            aria-live="polite"
            className="mb-6 rounded-xl border border-emerald-500/30 bg-emerald-500/10 px-5 py-4 text-sm font-medium text-emerald-700 dark:text-emerald-400"
          >
            ✓ Quotation status updated successfully.
          </div>
        )}

        {quoteSent === "1" && (
          <div
            role="status"
            aria-live="polite"
            className="mb-6 rounded-xl border border-emerald-500/30 bg-emerald-500/10 px-5 py-4 text-sm font-medium text-emerald-700 dark:text-emerald-400"
          >
            ✓ Quotation successfully prepared and emailed to the client.
          </div>
        )}

        {updated === "1" && (
          <div
            role="status"
            aria-live="polite"
            className="mb-6 rounded-xl border border-emerald-500/30 bg-emerald-500/10 px-5 py-4 text-sm font-medium text-emerald-700 dark:text-emerald-400"
          >
            ✓ Quotation updated. Email status: {email || "unchanged"}.
          </div>
        )}

        {quoteError && (
          <div
            role="alert"
            className="mb-6 rounded-xl border border-red-500/30 bg-red-500/10 px-5 py-4 text-sm font-medium text-red-700 dark:text-red-400"
          >
            Unable to prepare quotation.
            <span className="ml-1">
              {quoteError === "invalid" &&
                "Check the quotation amount and validity date."}
              {quoteError === "not-found" && "Quotation record was not found."}
              {quoteError === "missing-token" &&
                "This quotation has no secure client token."}
              {quoteError === "missing-email" &&
                "This quotation has no client email address."}
              {quoteError === "save" && "Unable to save quotation details. The send reservation was released."}
              {quoteError === "email" &&
                "Email delivery failed. The send reservation was released; the send counter and client response were not changed."}
              {quoteError === "email-delivered-unmarked" &&
                "The email provider accepted the message, but the database could not record delivery. Do not resend until this is reconciled."}
              {quoteError === "finalize-pending" &&
                "The email was sent and delivery was recorded, but the send counter still needs finalization."}
              {quoteError === "send-in-progress" &&
                "Another proposal send is already in progress for this quotation. Wait before trying again."}
              {quoteError === "save-status" &&
                "Email was sent, but status could not be updated."}
              {quoteError === "project-exists" &&
                "This quotation is already linked to a client project. A revised proposal cannot reset its acceptance."}
              {quoteError === "send-limit" &&
                "The maximum of two quotation sends has been reached."}
              {quoteError === "not-eligible" &&
                "This quotation is no longer eligible for another proposal."}
            </span>
          </div>
        )}

        {quote.proposal_send_email_sent_at && (
          <form
            action={finalizePendingQuoteProposal}
            className="mb-6 flex flex-col gap-3 rounded-xl border border-amber-500/30 bg-amber-500/10 px-5 py-4 sm:flex-row sm:items-center sm:justify-between"
          >
            <div className="text-sm text-amber-800 dark:text-amber-300">
              <p className="font-semibold">Proposal email delivery recorded</p>
              <p className="mt-1">Finalize this successful send to update the send count and archive any client revision response.</p>
            </div>
            <input type="hidden" name="id" value={quote.id} />
            <button
              type="submit"
              className="rounded-lg bg-[var(--accent)] px-4 py-2 text-sm font-semibold text-white"
            >
              Finalize sent proposal
            </button>
          </form>
        )}

        {conversion === "success" && (
          <div role="status" className="mb-6 rounded-xl border border-emerald-500/30 bg-emerald-500/10 px-5 py-4 text-sm font-medium text-emerald-700 dark:text-emerald-400">
            Client project created successfully. A client access link has been sent.
          </div>
        )}

        {conversion === "email-failed" && (
          <div role="alert" className="mb-6 rounded-xl border border-amber-500/30 bg-amber-500/10 px-5 py-4 text-sm font-medium text-amber-700 dark:text-amber-400">
            The project was created, but the client access email could not be sent. Use the resend access link option below.
          </div>
        )}

        {conversion === "failed" && (
          <div role="alert" className="mb-6 rounded-xl border border-red-500/30 bg-red-500/10 px-5 py-4 text-sm font-medium text-red-700 dark:text-red-400">
            Project conversion failed. Check the project record and server logs before trying again.
          </div>
        )}

        {conversion === "configuration-error" && (
          <div role="alert" className="mb-6 rounded-xl border border-red-500/30 bg-red-500/10 px-5 py-4 text-sm font-medium text-red-700 dark:text-red-400">
            Client access configuration is incomplete. Check the application URL configuration.
          </div>
        )}

        {accessLink === "sent" && (
          <div role="status" className="mb-6 rounded-xl border border-emerald-500/30 bg-emerald-500/10 px-5 py-4 text-sm font-medium text-emerald-700 dark:text-emerald-400">
            A new client access link has been sent successfully.
          </div>
        )}

        {accessLink === "failed" && (
          <div role="alert" className="mb-6 rounded-xl border border-red-500/30 bg-red-500/10 px-5 py-4 text-sm font-medium text-red-700 dark:text-red-400">
            Unable to send the client access link. Check the server logs.
          </div>
        )}

        {accessLink === "configuration-error" && (
          <div role="alert" className="mb-6 rounded-xl border border-red-500/30 bg-red-500/10 px-5 py-4 text-sm font-medium text-red-700 dark:text-red-400">
            Client access configuration is incomplete. Check the application URL configuration.
          </div>
        )}
        {accessLink === "not-eligible" && (
          <div role="alert" className="mb-6 rounded-xl border border-amber-500/30 bg-amber-500/10 px-5 py-4 text-sm font-medium text-amber-700 dark:text-amber-400">
            This quotation is not eligible for a client access-link resend. Verify that it has been accepted, converted, and linked to a client project.
          </div>
        )}

        {contractError && (
          <div role="alert" className="mb-6 rounded-xl border border-red-500/30 bg-red-500/10 px-5 py-4 text-sm font-medium text-red-700 dark:text-red-400">
            Contract draft was not created. {
              contractError === "not-accepted" ? "The quotation must be accepted first." :
              contractError === "missing-project" ? "Create the linked client project first." :
              contractError === "active-project" ? "Only a draft client project can enter the new contract workflow. Legacy active projects require manual review." :
              contractError === "missing-client" ? "The project does not have a valid client profile." :
              contractError === "identity-mismatch" ? "The quotation, project and client profile email addresses do not match." :
              contractError === "missing-price" ? "A positive approved quotation amount is required." :
              contractError === "currency" ? "The quotation currency is not supported." :
              contractError === "reconcile" ? "An existing contract record needs administrative reconciliation." :
              contractError === "invalid-draft-details" ? "Check the draft content, percentages and field lengths. The draft was not created." :
              "Check the server logs, then retry only after the underlying issue is resolved."
            }
          </div>
        )}

        {/* Main Grid */}
        <div className="grid gap-6 md:grid-cols-3">
          {/* Left Column */}
          <div className="space-y-6 md:col-span-2">
            {/* Client Information */}
            <section className="rounded-2xl border border-[var(--card-border)] bg-[var(--surface)] p-6">
              <h2 className="mb-5 text-lg font-semibold text-[var(--text)]">
                Client Information
              </h2>

              <dl className="grid grid-cols-1 gap-5 text-sm sm:grid-cols-2">
                <div>
                  <dt className="text-[var(--muted)]">Client Name</dt>
                  <dd className="mt-1 font-medium text-[var(--text)]">
                    {quote.name}
                  </dd>
                </div>

                <div>
                  <dt className="text-[var(--muted)]">Email Address</dt>
                  <dd className="mt-1 font-medium text-[var(--text)]">
                    {quote.email}
                  </dd>
                </div>

                <div>
                  <dt className="text-[var(--muted)]">Company</dt>
                  <dd className="mt-1 font-medium text-[var(--text)]">
                    {quote.company || "Not provided"}
                  </dd>
                </div>

                <div>
                  <dt className="text-[var(--muted)]">Phone</dt>
                  <dd className="mt-1 font-medium text-[var(--text)]">
                    {quote.phone || "Not provided"}
                  </dd>
                </div>

                <div>
                  <dt className="text-[var(--muted)]">Project Type</dt>
                  <dd className="mt-1 font-medium capitalize text-[var(--text)]">
                    {quote.project_type}
                  </dd>
                </div>

                <div>
                  <dt className="text-[var(--muted)]">Budget Range</dt>
                  <dd className="mt-1 font-medium text-[var(--text)]">
                    {quote.budget_range || "Not specified"}
                  </dd>
                </div>

                <div className="sm:col-span-2">
                  <dt className="text-[var(--muted)]">Timeline</dt>
                  <dd className="mt-1 font-medium text-[var(--text)]">
                    {quote.timeline || "Not specified"}
                  </dd>
                </div>
              </dl>
            </section>

            {/* Project Requirements */}
            <section className="rounded-2xl border border-[var(--card-border)] bg-[var(--surface)] p-6">
              <h2 className="mb-5 text-lg font-semibold text-[var(--text)]">
                Project Requirements
              </h2>

              <div className="text-sm leading-7 text-[var(--text)] whitespace-pre-wrap">
                {quote.project_description || "No description provided."}
              </div>

              {quote.features && (
                <div className="mt-5 border-t border-[var(--card-border)] pt-5">
                  <h3 className="mb-2 text-sm font-medium text-[var(--muted)]">
                    Requested Features
                  </h3>

                  <div className="text-sm leading-7 text-[var(--text)] whitespace-pre-wrap">
                    {quote.features}
                  </div>
                </div>
              )}
            </section>
            {/* Project Estimator Summary */}
            {isEstimatorSubmission && (
              <section className="rounded-2xl border border-[var(--accent)]/40 bg-[var(--surface)] p-6">
                <div className="mb-5 flex flex-wrap items-center justify-between gap-3">
                  <h2 className="text-lg font-semibold text-[var(--text)]">
                    Project Estimate
                  </h2>

                  <span className="rounded-full bg-[var(--accent)]/10 px-3 py-1 text-xs font-semibold text-[var(--accent)]">
                    Cost Estimator
                  </span>
                </div>

                <div className="rounded-xl bg-[var(--accent)]/10 p-5">
                  <p className="text-sm text-[var(--muted)]">
                    Indicative Project Budget
                  </p>

                  <p className="mt-2 text-2xl font-bold text-[var(--accent)]">
                    {estimateRange}
                  </p>

                  <p className="mt-2 text-xs text-[var(--muted)]">
                    Preliminary estimate. Final pricing is subject to
                    requirements review and formal quotation.
                  </p>
                </div>

                <dl className="mt-6 grid gap-5 text-sm sm:grid-cols-2">
                  <div>
                    <dt className="text-[var(--muted)]">Project Category</dt>
                    <dd className="mt-1 font-semibold text-[var(--text)]">
                      {categoryLabels[estimatorDetails?.category || ""] ||
                        estimatorDetails?.category ||
                        "Not specified"}
                    </dd>
                  </div>

                  <div>
                    <dt className="text-[var(--muted)]">Project Size</dt>
                    <dd className="mt-1 font-semibold text-[var(--text)]">
                      {sizeLabels[estimatorDetails?.size || ""] ||
                        estimatorDetails?.size ||
                        "Not specified"}
                    </dd>
                  </div>

                  <div>
                    <dt className="text-[var(--muted)]">Design Level</dt>
                    <dd className="mt-1 font-semibold text-[var(--text)]">
                      {designLabels[estimatorDetails?.design || ""] ||
                        estimatorDetails?.design ||
                        "Not specified"}
                    </dd>
                  </div>
                </dl>

                <div className="mt-6 border-t border-[var(--card-border)] pt-5">
                  <h3 className="mb-3 text-sm font-semibold text-[var(--text)]">
                    Selected Features
                  </h3>

                  <div className="flex flex-wrap gap-2">
                    {estimatorDetails?.features?.length ? (
                      estimatorDetails.features.map((feature) => (
                        <span
                          key={feature}
                          className="rounded-lg border border-[var(--card-border)] bg-[var(--bg)] px-3 py-2 text-xs text-[var(--text)]"
                        >
                          {featureLabels[feature] || feature}
                        </span>
                      ))
                    ) : (
                      <p className="text-sm text-[var(--muted)]">
                        No additional features selected.
                      </p>
                    )}
                  </div>
                </div>

                <div className="mt-5 border-t border-[var(--card-border)] pt-5">
                  <h3 className="mb-3 text-sm font-semibold text-[var(--text)]">
                    Additional Services
                  </h3>

                  <div className="flex flex-wrap gap-2">
                    {estimatorDetails?.services?.length ? (
                      estimatorDetails.services.map((service) => (
                        <span
                          key={service}
                          className="rounded-lg border border-[var(--card-border)] bg-[var(--bg)] px-3 py-2 text-xs text-[var(--text)]"
                        >
                          {serviceLabels[service] || service}
                        </span>
                      ))
                    ) : (
                      <p className="text-sm text-[var(--muted)]">
                        No additional services selected.
                      </p>
                    )}
                  </div>
                </div>
              </section>
            )}
            {/* Saved Quotation Summary */}
            {hasQuotationAmount && (
              <section className="rounded-2xl border border-emerald-500/30 bg-[var(--surface)] p-6">
                <h2 className="mb-4 text-lg font-semibold text-[var(--text)]">
                  Prepared Quotation
                </h2>

                <div className="rounded-xl bg-emerald-500/10 p-5">
                  <p className="text-sm text-[var(--muted)]">
                    Total Quotation Amount
                  </p>

                  <p className="mt-2 text-3xl font-bold text-emerald-600 dark:text-emerald-400">
                    {formattedAmount}
                  </p>
                </div>

                <div className="mt-5 grid gap-4 text-sm sm:grid-cols-2">
                  <div>
                    <p className="text-[var(--muted)]">Valid Until</p>
                    <p className="mt-1 font-medium text-[var(--text)]">
                      {quote.quote_valid_until || "Not specified"}
                    </p>
                  </div>

                  <div>
                    <p className="text-[var(--muted)]">Quotation Status</p>
                    <p className="mt-1 font-medium capitalize text-[var(--text)]">
                      {quote.status}
                    </p>
                  </div>
                </div>

                {quote.quote_notes && (
                  <div className="mt-5 border-t border-[var(--card-border)] pt-5">
                    <h3 className="mb-2 text-sm font-medium text-[var(--muted)]">
                      Proposal Notes
                    </h3>

                    <p className="text-sm leading-7 text-[var(--text)] whitespace-pre-wrap">
                      {quote.quote_notes}
                    </p>
                  </div>
                )}

                <a
                  href={`/api/admin/quotes/${encodeURIComponent(quote.id)}/pdf`}
                  className="mt-6 flex w-full items-center justify-center gap-2 rounded-xl bg-[var(--accent)] px-5 py-3 text-sm font-semibold text-white transition-colors hover:bg-[var(--accent-2)]"
                >
                  ↓ Download Quotation PDF
                </a>
              </section>
            )}
          </div>

          {/* Right Column */}
          <div className="space-y-6 md:col-span-1">
            {/* Prepare and Send Quotation */}
            <form
              action={sendQuoteProposal}
              className="space-y-4 rounded-2xl border border-[var(--accent)] bg-[var(--surface)] p-6"
            >
              <input type="hidden" name="id" value={quote.id} />

              <div>
                <h2 className="text-lg font-semibold text-[var(--text)]">
                  Prepare Quotation
                </h2>

                <p className="mt-1 text-xs text-[var(--muted)]">
                  Prepare a formal proposal and send it to the client.
                </p>
                <p className="mt-2 text-xs font-medium text-[var(--muted)]">
                  Proposal sends: {quote.quote_send_count ?? 0} of 2
                </p>
              </div>

              <div>
                <label
                  htmlFor="quote_amount"
                  className="mb-1 block text-sm font-medium text-[var(--text)]"
                >
                  Quotation Amount (KES)
                </label>

                <input
                  type="number"
                  name="quote_amount"
                  id="quote_amount"
                  min="1"
                  step="0.01"
                  required
                  defaultValue={quote.quote_amount ?? ""}
                  placeholder="e.g. 150000"
                  className="w-full rounded-lg border border-[var(--card-border)] bg-[var(--bg)] px-3 py-3 text-sm text-[var(--text)] focus:outline-none focus:ring-2 focus:ring-[var(--accent)]"
                />
              </div>

              <div>
                <label
                  htmlFor="quote_valid_until"
                  className="mb-1 block text-sm font-medium text-[var(--text)]"
                >
                  Quotation Valid Until
                </label>

                <input
                  type="date"
                  name="quote_valid_until"
                  id="quote_valid_until"
                  required
                  defaultValue={quote.quote_valid_until ?? ""}
                  className="w-full rounded-lg border border-[var(--card-border)] bg-[var(--bg)] px-3 py-3 text-sm text-[var(--text)] focus:outline-none focus:ring-2 focus:ring-[var(--accent)]"
                />
              </div>

              <div>
                <label
                  htmlFor="proposal_notes"
                  className="mb-1 block text-sm font-medium text-[var(--text)]"
                >
                  Proposal Notes
                </label>

                <textarea
                  name="quote_notes"
                  id="proposal_notes"
                  rows={5}
                  defaultValue={quote.quote_notes || ""}
                  placeholder="Describe the scope, deliverables, payment terms and other important details..."
                  className="w-full rounded-lg border border-[var(--card-border)] bg-[var(--bg)] px-3 py-3 text-sm text-[var(--text)] focus:outline-none focus:ring-2 focus:ring-[var(--accent)]"
                />
              </div>

              <button
                type="submit"
                disabled={(quote.quote_send_count ?? 0) >= 2 || Boolean(existingProject)}
                className="w-full rounded-lg bg-[var(--accent)] px-4 py-3 text-sm font-semibold text-white transition-colors hover:bg-[var(--accent-2)] disabled:cursor-not-allowed disabled:opacity-50"
              >
                {(quote.quote_send_count ?? 0) >= 2 ? "Quotation Send Limit Reached" : "Prepare & Send Quotation"}
              </button>

              <p className="text-center text-xs leading-5 text-[var(--muted)]">
                Saves the quotation and emails the client a secure review link.
              </p>
            </form>

            {/* Client Acceptance and Project Tracking */}
            <section className="space-y-4 rounded-2xl border border-[var(--card-border)] bg-[var(--surface)] p-6">
              <h2 className="text-lg font-semibold text-[var(--text)]">
                Client Acceptance
              </h2>

              {quote.client_response === "accepted" ? (
                <div className="rounded-xl border border-emerald-500/30 bg-emerald-500/10 p-4">
                  <p className="font-semibold text-emerald-700 dark:text-emerald-400">
                    ✓ Quotation accepted
                  </p>
                  <p className="mt-1 text-sm text-[var(--muted)]">
                    The client accepted this quotation.
                  </p>
                  {quote.client_response_at && (
                    <p className="mt-2 text-xs text-[var(--muted)]">
                      Response recorded: {new Date(quote.client_response_at).toLocaleString("en-KE", { timeZone: "Africa/Nairobi" })}
                    </p>
                  )}
                </div>
              ) : quote.client_response === "revision_requested" ? (
                <div className="rounded-xl border border-amber-500/30 bg-amber-500/10 p-4">
                  <p className="font-semibold text-amber-700 dark:text-amber-400">
                    Revision requested
                  </p>
                  {quote.revision_notes && (
                    <p className="mt-2 whitespace-pre-wrap text-sm text-[var(--text)]">
                      {quote.revision_notes}
                    </p>
                  )}
                </div>
              ) : (
                <div className="rounded-xl border border-[var(--card-border)] bg-[var(--bg)] p-4">
                  <p className="font-medium text-[var(--text)]">
                    Awaiting client response
                  </p>
                  <p className="mt-1 text-sm text-[var(--muted)]">
                    The client has not accepted or requested revisions.
                  </p>
                </div>
              )}

              {existingProjectError && (
                <p role="alert" className="text-sm text-red-600 dark:text-red-400">
                  Existing project lookup failed. Conversion is disabled until the project record can be checked.
                </p>
              )}

              {existingProject && (
                <div className="rounded-xl border border-[var(--accent)]/40 bg-[var(--bg)] p-4">
                  <h3 className="font-semibold text-[var(--text)]">
                    Existing Client Project
                  </h3>
                  <p className="mt-2 text-sm text-[var(--text)]">
                    {existingProject.title}
                  </p>
                  <p className="mt-1 text-xs capitalize text-[var(--muted)]">
                    Project status: {existingProject.status || "Not specified"}
                  </p>
                  <p className="mt-1 break-all text-xs text-[var(--muted)]">
                    Project ID: {existingProject.id}
                  </p>
                  <p className="mt-2 text-xs text-[var(--muted)]">
                    This record is linked to this quotation. It will not be converted again.
                  </p>
                </div>
              )}

              {!existingProject && !existingProjectError && quote.status === "quoted" && quote.client_response !== "accepted" && (
                <p className="text-sm text-[var(--muted)]">
                  Project conversion becomes available after the client accepts the quotation.
                </p>
              )}
            </section>

            {/* Convert to Client Project */}
            {canConvertQuote && (
              <form
                action={convertQuoteToProject}
                className="space-y-4 rounded-2xl border border-[var(--accent)] bg-[var(--surface)] p-6"
              >
                <input type="hidden" name="quoteId" value={quote.id} />

                <h2 className="text-lg font-semibold text-[var(--text)]">
                  Convert Accepted Quotation
                </h2>

                <div>
                  <label
                    htmlFor="projectTitle"
                    className="mb-1 block text-sm font-medium text-[var(--text)]"
                  >
                    Project Title
                  </label>

                  <input
                    type="text"
                    name="projectTitle"
                    id="projectTitle"
                    required
                    maxLength={200}
                    defaultValue={`${quote.name} - ${quote.project_type}`}
                    className="w-full rounded-lg border border-[var(--card-border)] bg-[var(--bg)] px-3 py-2 text-sm text-[var(--text)] focus:outline-none focus:ring-2 focus:ring-[var(--accent)]"
                  />
                </div>

                <button
                  type="submit"
                  className="w-full rounded-lg bg-[var(--accent)] px-4 py-3 text-sm font-semibold text-white transition-colors hover:bg-[var(--accent-2)]"
                >
                  Create Client Project & Send Access Link
                </button>

                <p className="text-center text-xs leading-5 text-[var(--muted)]">
                  Creates one client project and emails a secure portal access link to{" "}
                  {quote.email}.
                </p>
              </form>
            )}

            {/* Internal Contract Draft */}
            {existingContract ? (
              <section className="space-y-3 rounded-2xl border border-[var(--card-border)] bg-[var(--surface)] p-6">
                <h2 className="text-lg font-semibold text-[var(--text)]">Contract Management</h2>
                <p className="text-sm text-[var(--muted)]">
                  This accepted quotation already has a linked contract.
                </p>
                <Link
                  href={`/admin/contracts/${existingContract.id}`}
                  className="flex w-full items-center justify-center rounded-lg border border-[var(--accent)] px-4 py-3 text-sm font-semibold text-[var(--accent)] hover:bg-[var(--accent)] hover:text-white"
                >
                  Review {existingContract.contract_number}
                </Link>
              </section>
            ) : canCreateContractDraft ? (
              <form
                action={createContractDraft}
                className="space-y-6 rounded-2xl border border-[var(--accent)] bg-[var(--surface)] p-6"
              >
                <input type="hidden" name="quoteId" value={quote.id} />
                <div>
                  <h2 className="text-lg font-semibold text-[var(--text)]">Prepare Kenya Professional Services Agreement</h2>
                  <p className="mt-1 text-sm text-[var(--muted)]">
                    Complete the details below. The generated agreement follows the 21-section Website Design, Development & Digital Business Solutions Agreement, Version 2.0.
                  </p>
                </div>

                <div className="rounded-xl border border-[var(--card-border)] bg-[var(--bg)] p-4 text-sm">
                  <p className="font-semibold text-[var(--text)]">Accepted quotation · source of truth</p>
                  <p className="mt-1 font-medium text-[var(--text)]">{quote.project_name || existingProject?.title} · {formattedAmount}</p>
                  <p className="mt-1 text-xs leading-5 text-[var(--muted)]">The project fee and currency are read-only and copied from the accepted quotation. Correct an incorrect amount through the quotation revision process before creating the contract.</p>
                </div>

                <section className="space-y-3 border-t border-[var(--card-border)] pt-5">
                  <h3 className="text-sm font-semibold text-[var(--text)]">1. Parties to the agreement</h3>
                  <p className="text-xs text-[var(--muted)]">Service provider details will appear in clause 1.1. Enter verified legal and business information; unknown details will remain marked for completion.</p>
                  <div className="grid gap-3 sm:grid-cols-2">
                    <div><label htmlFor="providerBusinessName" className="mb-1 block text-xs font-medium text-[var(--text)]">Developer business / trading name</label><input id="providerBusinessName" name="providerBusinessName" defaultValue="UniHost Technologies" maxLength={200} className="w-full rounded-lg border border-[var(--card-border)] bg-[var(--bg)] px-3 py-2.5 text-sm text-[var(--text)]" /></div>
                    <div><label htmlFor="providerLegalName" className="mb-1 block text-xs font-medium text-[var(--text)]">Registered legal name</label><input id="providerLegalName" name="providerLegalName" maxLength={200} placeholder="Legal name, if registered" className="w-full rounded-lg border border-[var(--card-border)] bg-[var(--bg)] px-3 py-2.5 text-sm text-[var(--text)]" /></div>
                    <div><label htmlFor="providerRegistrationNumber" className="mb-1 block text-xs font-medium text-[var(--text)]">Business registration number</label><input id="providerRegistrationNumber" name="providerRegistrationNumber" maxLength={100} className="w-full rounded-lg border border-[var(--card-border)] bg-[var(--bg)] px-3 py-2.5 text-sm text-[var(--text)]" /></div>
                    <div><label htmlFor="providerKraPin" className="mb-1 block text-xs font-medium text-[var(--text)]">KRA PIN</label><input id="providerKraPin" name="providerKraPin" maxLength={50} className="w-full rounded-lg border border-[var(--card-border)] bg-[var(--bg)] px-3 py-2.5 text-sm text-[var(--text)]" /></div>
                    <div className="sm:col-span-2"><label htmlFor="providerAddress" className="mb-1 block text-xs font-medium text-[var(--text)]">Business address</label><input id="providerAddress" name="providerAddress" maxLength={500} className="w-full rounded-lg border border-[var(--card-border)] bg-[var(--bg)] px-3 py-2.5 text-sm text-[var(--text)]" /></div>
                    <div><label htmlFor="providerEmail" className="mb-1 block text-xs font-medium text-[var(--text)]">Business email</label><input id="providerEmail" name="providerEmail" type="email" maxLength={254} className="w-full rounded-lg border border-[var(--card-border)] bg-[var(--bg)] px-3 py-2.5 text-sm text-[var(--text)]" /></div>
                    <div><label htmlFor="providerTelephone" className="mb-1 block text-xs font-medium text-[var(--text)]">Business telephone</label><input id="providerTelephone" name="providerTelephone" type="tel" maxLength={80} className="w-full rounded-lg border border-[var(--card-border)] bg-[var(--bg)] px-3 py-2.5 text-sm text-[var(--text)]" /></div>
                    <div><label htmlFor="providerWebsite" className="mb-1 block text-xs font-medium text-[var(--text)]">Business website</label><input id="providerWebsite" name="providerWebsite" type="url" maxLength={300} placeholder="https://" className="w-full rounded-lg border border-[var(--card-border)] bg-[var(--bg)] px-3 py-2.5 text-sm text-[var(--text)]" /></div>
                    <div><label htmlFor="providerRepresentative" className="mb-1 block text-xs font-medium text-[var(--text)]">Authorised developer representative</label><input id="providerRepresentative" name="providerRepresentative" maxLength={200} className="w-full rounded-lg border border-[var(--card-border)] bg-[var(--bg)] px-3 py-2.5 text-sm text-[var(--text)]" /></div>
                  </div>

                  <div className="mt-4 rounded-xl bg-[var(--bg)] p-3">
                    <p className="text-xs font-semibold text-[var(--text)]">Client details (from the client profile)</p>
                    <p className="mt-1 text-sm text-[var(--text)]">{quote.name} · {quote.email}</p>
                    <p className="text-sm text-[var(--muted)]">{quote.company || "Company not provided"} · {quote.phone || "Phone not provided"}</p>
                  </div>
                  <div className="grid gap-3 sm:grid-cols-2">
                    <div><label htmlFor="clientRegistrationNumber" className="mb-1 block text-xs font-medium text-[var(--text)]">Client business registration number</label><input id="clientRegistrationNumber" name="clientRegistrationNumber" maxLength={100} className="w-full rounded-lg border border-[var(--card-border)] bg-[var(--bg)] px-3 py-2.5 text-sm text-[var(--text)]" /></div>
                    <div><label htmlFor="clientKraPin" className="mb-1 block text-xs font-medium text-[var(--text)]">Client KRA PIN</label><input id="clientKraPin" name="clientKraPin" maxLength={50} className="w-full rounded-lg border border-[var(--card-border)] bg-[var(--bg)] px-3 py-2.5 text-sm text-[var(--text)]" /></div>
                    <div><label htmlFor="clientCountry" className="mb-1 block text-xs font-medium text-[var(--text)]">Client country</label><input id="clientCountry" name="clientCountry" maxLength={100} placeholder="Country" className="w-full rounded-lg border border-[var(--card-border)] bg-[var(--bg)] px-3 py-2.5 text-sm text-[var(--text)]" /></div>
                    <div><label htmlFor="clientCounty" className="mb-1 block text-xs font-medium text-[var(--text)]">Client county</label><input id="clientCounty" name="clientCounty" maxLength={100} placeholder="County, where applicable" className="w-full rounded-lg border border-[var(--card-border)] bg-[var(--bg)] px-3 py-2.5 text-sm text-[var(--text)]" /></div>
                    <div className="sm:col-span-2"><label htmlFor="clientAddress" className="mb-1 block text-xs font-medium text-[var(--text)]">Client physical / postal address</label><input id="clientAddress" name="clientAddress" maxLength={500} className="w-full rounded-lg border border-[var(--card-border)] bg-[var(--bg)] px-3 py-2.5 text-sm text-[var(--text)]" /></div>
                    <div><label htmlFor="clientCapacity" className="mb-1 block text-xs font-medium text-[var(--text)]">Client capacity</label><select id="clientCapacity" name="clientCapacity" defaultValue="to_be_confirmed" className="w-full rounded-lg border border-[var(--card-border)] bg-[var(--bg)] px-3 py-2.5 text-sm text-[var(--text)]"><option value="to_be_confirmed">To be confirmed</option><option value="individual">Individual</option><option value="business_owner">Business Owner</option><option value="company_representative">Company Representative</option><option value="organisation_representative">Organisation Representative</option></select></div>
                    <div><label htmlFor="clientRepresentative" className="mb-1 block text-xs font-medium text-[var(--text)]">Client authorised representative (if applicable)</label><input id="clientRepresentative" name="clientRepresentative" maxLength={200} className="w-full rounded-lg border border-[var(--card-border)] bg-[var(--bg)] px-3 py-2.5 text-sm text-[var(--text)]" /></div>
                  </div>
                </section>

                <section className="space-y-3 border-t border-[var(--card-border)] pt-5">
                  <h3 className="text-sm font-semibold text-[var(--text)]">2. Project information and agreed scope</h3>
                  <label htmlFor="contractTitle" className="block text-xs font-medium text-[var(--text)]">Agreement / contract title</label>
                  <input id="contractTitle" name="contractTitle" maxLength={180} defaultValue={`${quote.name} - ${quote.project_type} Service Agreement`} className="w-full rounded-lg border border-[var(--card-border)] bg-[var(--bg)] px-3 py-2.5 text-sm text-[var(--text)]" />
                  <label htmlFor="projectCategory" className="block text-xs font-medium text-[var(--text)]">Project category</label>
                  <select id="projectCategory" name="projectCategory" required defaultValue={defaultProjectCategory} className="w-full rounded-lg border border-[var(--card-border)] bg-[var(--bg)] px-3 py-2.5 text-sm text-[var(--text)]">
                    <option>Personal / Professional Portfolio Website</option><option>Corporate / Business Website</option><option>E-Commerce Website / Online Store</option><option>Business Landing Page</option><option>Booking / Appointment Website</option><option>Custom Web Application</option><option>Membership / Subscription Platform</option><option>Educational / Institutional Website</option><option>Website Redesign / Migration</option><option>Other Custom Digital Solution</option>
                  </select>
                  <label htmlFor="scopeOfWork" className="block text-xs font-medium text-[var(--text)]">Project description and scope of work</label>
                  <textarea id="scopeOfWork" name="scopeOfWork" rows={5} required maxLength={8000} defaultValue={quote.project_description || ""} className="w-full rounded-lg border border-[var(--card-border)] bg-[var(--bg)] px-3 py-3 text-sm text-[var(--text)]" />
                  <label htmlFor="projectObjectives" className="block text-xs font-medium text-[var(--text)]">Primary project objectives / intended business outcomes</label>
                  <textarea id="projectObjectives" name="projectObjectives" rows={3} maxLength={5000} placeholder="What should the website or system help the client achieve?" className="w-full rounded-lg border border-[var(--card-border)] bg-[var(--bg)] px-3 py-3 text-sm text-[var(--text)]" />
                  <div className="grid gap-3 sm:grid-cols-2">
                    <div><label htmlFor="targetAudience" className="mb-1 block text-xs font-medium text-[var(--text)]">Target audience</label><input id="targetAudience" name="targetAudience" maxLength={2000} className="w-full rounded-lg border border-[var(--card-border)] bg-[var(--bg)] px-3 py-2.5 text-sm text-[var(--text)]" /></div>
                    <div><label htmlFor="referenceWebsites" className="mb-1 block text-xs font-medium text-[var(--text)]">Reference websites (optional)</label><input id="referenceWebsites" name="referenceWebsites" maxLength={2000} placeholder="URLs separated by commas" className="w-full rounded-lg border border-[var(--card-border)] bg-[var(--bg)] px-3 py-2.5 text-sm text-[var(--text)]" /></div>
                  </div>
                  <label htmlFor="technologyPlatform" className="block text-xs font-medium text-[var(--text)]">Technology and platform</label>
                  <input id="technologyPlatform" name="technologyPlatform" maxLength={250} placeholder="e.g. Next.js / React / WordPress / Elementor / Custom Development" className="w-full rounded-lg border border-[var(--card-border)] bg-[var(--bg)] px-3 py-2.5 text-sm text-[var(--text)]" />
                  <label htmlFor="deliverables" className="block text-xs font-medium text-[var(--text)]">Project-specific deliverables</label>
                  <textarea id="deliverables" name="deliverables" rows={4} required maxLength={8000} defaultValue={quote.features || estimatorDetails?.features?.map((feature) => featureLabels[feature] || feature).join("\n") || ""} placeholder="List the specific pages, modules, integrations and handover materials." className="w-full rounded-lg border border-[var(--card-border)] bg-[var(--bg)] px-3 py-3 text-sm text-[var(--text)]" />
                  <label htmlFor="exclusions" className="block text-xs font-medium text-[var(--text)]">Exclusions (what is not included)</label>
                  <textarea id="exclusions" name="exclusions" rows={3} maxLength={6000} placeholder="List separately charged items or requirements excluded from the agreed scope." className="w-full rounded-lg border border-[var(--card-border)] bg-[var(--bg)] px-3 py-3 text-sm text-[var(--text)]" />
                </section>

                <section className="space-y-3 border-t border-[var(--card-border)] pt-5">
                  <h3 className="text-sm font-semibold text-[var(--text)]">3. Project cost and three-stage payment terms</h3>
                  <div className="rounded-xl bg-[var(--bg)] p-4"><p className="text-xs text-[var(--muted)]">Locked accepted quotation total</p><p className="mt-1 text-xl font-bold text-[var(--text)]">{formattedAmount}</p></div>
                  <label htmlFor="vatTreatment" className="block text-xs font-medium text-[var(--text)]">VAT treatment</label>
                  <select id="vatTreatment" name="vatTreatment" defaultValue="to_be_confirmed" className="w-full rounded-lg border border-[var(--card-border)] bg-[var(--bg)] px-3 py-2.5 text-sm text-[var(--text)]"><option value="to_be_confirmed">To be confirmed before approval</option><option value="included">Included</option><option value="excluded">Excluded</option><option value="not_applicable">Not applicable</option></select>
                  <p className="text-xs text-[var(--muted)]">The selected treatment is a draft entry only. Confirm the correct treatment before issue.</p>
                  <div className="grid gap-3 sm:grid-cols-3">
                    <div><label htmlFor="initialDepositPercent" className="mb-1 block text-xs font-medium text-[var(--text)]">Initial deposit (%)</label><input id="initialDepositPercent" name="initialDepositPercent" type="number" min="1" max="99" step="1" required defaultValue="50" className="w-full rounded-lg border border-[var(--card-border)] bg-[var(--bg)] px-3 py-2.5 text-sm text-[var(--text)]" /></div>
                    <div><label htmlFor="developmentMilestonePercent" className="mb-1 block text-xs font-medium text-[var(--text)]">Development milestone (%)</label><input id="developmentMilestonePercent" name="developmentMilestonePercent" type="number" min="0" max="99" step="1" required defaultValue="30" className="w-full rounded-lg border border-[var(--card-border)] bg-[var(--bg)] px-3 py-2.5 text-sm text-[var(--text)]" /></div>
                    <div><label htmlFor="finalPaymentPercent" className="mb-1 block text-xs font-medium text-[var(--text)]">Final payment (%)</label><input id="finalPaymentPercent" name="finalPaymentPercent" type="number" min="1" max="99" step="1" required defaultValue="20" className="w-full rounded-lg border border-[var(--card-border)] bg-[var(--bg)] px-3 py-2.5 text-sm text-[var(--text)]" /></div>
                  </div>
                  <p className="text-xs text-[var(--muted)]">All three percentages must total exactly 100%. The amounts are calculated from the accepted quotation value.</p>
                  <label htmlFor="initialDepositDue" className="block text-xs font-medium text-[var(--text)]">Initial deposit due when?</label><input id="initialDepositDue" name="initialDepositDue" required maxLength={500} defaultValue="Before project commencement and after essential project materials have been provided." className="w-full rounded-lg border border-[var(--card-border)] bg-[var(--bg)] px-3 py-2.5 text-sm text-[var(--text)]" />
                  <label htmlFor="developmentPaymentDue" className="block text-xs font-medium text-[var(--text)]">Development milestone payment due when?</label><input id="developmentPaymentDue" name="developmentPaymentDue" required maxLength={500} defaultValue="Upon completion and presentation of the agreed development milestone for client review." className="w-full rounded-lg border border-[var(--card-border)] bg-[var(--bg)] px-3 py-2.5 text-sm text-[var(--text)]" />
                  <label htmlFor="finalPaymentDue" className="block text-xs font-medium text-[var(--text)]">Final payment due when?</label><input id="finalPaymentDue" name="finalPaymentDue" required maxLength={500} defaultValue="After final acceptance and before production handover." className="w-full rounded-lg border border-[var(--card-border)] bg-[var(--bg)] px-3 py-2.5 text-sm text-[var(--text)]" />
                </section>

                <section className="space-y-3 border-t border-[var(--card-border)] pt-5">
                  <h3 className="text-sm font-semibold text-[var(--text)]">4. Timeline, revisions and project obligations</h3>
                  <div className="grid gap-3 sm:grid-cols-2">
                    <div><label htmlFor="estimatedStartDate" className="mb-1 block text-xs font-medium text-[var(--text)]">Expected start date</label><input id="estimatedStartDate" name="estimatedStartDate" type="date" className="w-full rounded-lg border border-[var(--card-border)] bg-[var(--bg)] px-3 py-2.5 text-sm text-[var(--text)]" /></div>
                    <div><label htmlFor="expectedCompletionDate" className="mb-1 block text-xs font-medium text-[var(--text)]">Estimated completion date</label><input id="expectedCompletionDate" name="expectedCompletionDate" type="date" className="w-full rounded-lg border border-[var(--card-border)] bg-[var(--bg)] px-3 py-2.5 text-sm text-[var(--text)]" /></div>
                  </div>
                  <label htmlFor="timeline" className="block text-xs font-medium text-[var(--text)]">Estimated project duration</label><input id="timeline" name="timeline" required maxLength={500} defaultValue={quote.timeline || ""} placeholder="e.g. 6–8 weeks" className="w-full rounded-lg border border-[var(--card-border)] bg-[var(--bg)] px-3 py-2.5 text-sm text-[var(--text)]" />
                  <label htmlFor="milestones" className="block text-xs font-medium text-[var(--text)]">Project milestones</label><textarea id="milestones" name="milestones" rows={5} required maxLength={6000} defaultValue={"1. Requirements gathering and planning\n2. Design and design approval\n3. Development and integration\n4. Testing and revisions\n5. Client review and acceptance\n6. Deployment and handover"} className="w-full rounded-lg border border-[var(--card-border)] bg-[var(--bg)] px-3 py-3 text-sm text-[var(--text)]" />
                  <div className="grid gap-3 sm:grid-cols-2">
                    <div><label htmlFor="revisionRounds" className="mb-1 block text-xs font-medium text-[var(--text)]">Included revision rounds</label><input id="revisionRounds" name="revisionRounds" type="number" min="0" max="10" defaultValue="2" className="w-full rounded-lg border border-[var(--card-border)] bg-[var(--bg)] px-3 py-2.5 text-sm text-[var(--text)]" /></div>
                    <div><label htmlFor="supportDays" className="mb-1 block text-xs font-medium text-[var(--text)]">Complimentary post-launch support (calendar days)</label><input id="supportDays" name="supportDays" type="number" min="0" max="365" defaultValue="30" className="w-full rounded-lg border border-[var(--card-border)] bg-[var(--bg)] px-3 py-2.5 text-sm text-[var(--text)]" /></div>
                  </div>
                  <label htmlFor="clientResponsibilities" className="block text-xs font-medium text-[var(--text)]">Additional client responsibilities</label><textarea id="clientResponsibilities" name="clientResponsibilities" rows={3} required maxLength={6000} defaultValue="Supply accurate content, authorised images and branding; provide timely feedback and approvals; make payments on schedule; and provide required access to hosting, domains and external services." className="w-full rounded-lg border border-[var(--card-border)] bg-[var(--bg)] px-3 py-3 text-sm text-[var(--text)]" />
                  <label htmlFor="changeRequestProcess" className="block text-xs font-medium text-[var(--text)]">Project-specific change request process</label><textarea id="changeRequestProcess" name="changeRequestProcess" rows={3} required maxLength={4000} defaultValue="Additional functionality, pages, substantial redesigns and new integrations will be documented, separately quoted and approved in writing before work begins." className="w-full rounded-lg border border-[var(--card-border)] bg-[var(--bg)] px-3 py-3 text-sm text-[var(--text)]" />
                  <div className="grid gap-3 sm:grid-cols-2">
                    <div><label htmlFor="hostingResponsibility" className="mb-1 block text-xs font-medium text-[var(--text)]">Domain and hosting responsibility</label><select id="hostingResponsibility" name="hostingResponsibility" defaultValue="to_be_agreed" className="w-full rounded-lg border border-[var(--card-border)] bg-[var(--bg)] px-3 py-2.5 text-sm text-[var(--text)]"><option value="to_be_agreed">To be agreed</option><option value="client">Client</option><option value="unihost">UniHost Technologies</option></select></div>
                    <div><label htmlFor="thirdPartyCostsResponsibility" className="mb-1 block text-xs font-medium text-[var(--text)]">Third-party subscriptions and licences</label><select id="thirdPartyCostsResponsibility" name="thirdPartyCostsResponsibility" defaultValue="to_be_agreed" className="w-full rounded-lg border border-[var(--card-border)] bg-[var(--bg)] px-3 py-2.5 text-sm text-[var(--text)]"><option value="to_be_agreed">To be agreed</option><option value="client">Client</option><option value="unihost">UniHost Technologies</option></select></div>
                  </div>
                </section>

                <div className="rounded-xl border border-amber-500/30 bg-amber-500/10 p-4 text-xs leading-5 text-amber-800 dark:text-amber-300">
                  The generated document includes all 21 clauses from the supplied Version 2.0 template. Signature areas are placeholders only. This remains an internal draft; verify all party details, payment terms, tax treatment and legal provisions before approval or issue. No email, client publication or signature action is performed.
                </div>
                <button type="submit" className="w-full rounded-lg bg-[var(--accent)] px-4 py-3 text-sm font-semibold text-white transition-colors hover:bg-[var(--accent-2)]">
                  Generate Full Agreement Draft · Version 2.0
                </button>
                <p className="text-center text-xs leading-5 text-[var(--muted)]">
                  Creates a versioned internal agreement from this accepted quotation without activating the client project.
                </p>
              </form>
            ) : quote.client_response === "accepted" && existingProject?.status === "active" ? (
              <section className="space-y-2 rounded-2xl border border-amber-500/30 bg-amber-500/10 p-6">
                <h2 className="text-lg font-semibold text-amber-800 dark:text-amber-300">Contract Draft Restricted</h2>
                <p className="text-sm text-amber-800 dark:text-amber-300">
                  This is a legacy active project. It is not eligible for automatic contract drafting. Review its history before making any changes.
                </p>
              </section>
            ) : null}

            {/* Resend Client Access */}
            {canResendAccessLink && (
              <form
                action={resendClientAccessLink}
                className="space-y-4 rounded-2xl border border-[var(--card-border)] bg-[var(--surface)] p-6"
              >
                <input type="hidden" name="quoteId" value={quote.id} />

                <h2 className="text-lg font-semibold text-[var(--text)]">
                  Client Portal Access
                </h2>

                <p className="text-sm text-[var(--muted)]">
                  The accepted quotation already has a completed client project. You can resend the secure access link to {quote.email}.
                </p>

                <button
                  type="submit"
                  className="w-full rounded-lg border border-[var(--accent)] px-4 py-3 text-sm font-semibold text-[var(--text)] transition-colors hover:bg-[var(--accent)] hover:text-white"
                >
                  Resend Client Access Link
                </button>
              </form>
            )}

            {/* Update Quotation Status */}
            <form
              action={updateQuoteStatus}
              className="sticky top-6 space-y-4 rounded-2xl border border-[var(--card-border)] bg-[var(--surface)] p-6"
            >
              <input type="hidden" name="id" value={quote.id} />

              <h2 className="text-lg font-semibold text-[var(--text)]">
                Manage Status
              </h2>

              <div>
                <label
                  htmlFor="status"
                  className="mb-1 block text-sm font-medium text-[var(--text)]"
                >
                  Quotation Status
                </label>

                <select
                  name="status"
                  id="status"
                  defaultValue={quote.status}
                  className="w-full rounded-lg border border-[var(--card-border)] bg-[var(--bg)] px-3 py-3 text-sm text-[var(--text)] focus:outline-none focus:ring-2 focus:ring-[var(--accent)]"
                >
                  <option value="pending">Pending</option>
                  <option value="reviewing">Reviewing</option>
                  <option value="quoted">Quoted</option>
                  {quote.status === "completed" && <option value="completed" disabled>Completed (managed by project conversion)</option>}
                  <option value="cancelled">Cancelled</option>
                </select>
              </div>

              <div>
                <label
                  htmlFor="adminNotes"
                  className="mb-1 block text-sm font-medium text-[var(--text)]"
                >
                  Internal Notes
                </label>

                <textarea
                  name="adminNotes"
                  id="adminNotes"
                  rows={4}
                  defaultValue={quote.internal_notes || ""}
                  placeholder="Add internal notes..."
                  className="w-full rounded-lg border border-[var(--card-border)] bg-[var(--bg)] px-3 py-3 text-sm text-[var(--text)] focus:outline-none focus:ring-2 focus:ring-[var(--accent)]"
                />
              </div>

              <button
                type="submit"
                className="w-full rounded-lg bg-[var(--accent)] px-4 py-3 text-sm font-semibold text-white transition-colors hover:bg-[var(--accent-2)]"
              >
                Save & Notify Client
              </button>

              <p className="text-center text-xs leading-5 text-[var(--muted)]">
                Changing the status may trigger a client notification.
              </p>
            </form>
          </div>
        </div>
      </div>
    </main>
  );
}
