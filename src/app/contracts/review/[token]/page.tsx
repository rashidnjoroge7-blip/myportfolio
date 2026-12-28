import { createHash } from "node:crypto";
import { notFound } from "next/navigation";
import { getSupabaseAdmin } from "@/lib/supabaseAdmin";
import PrintContractButton from "./print-button";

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
}: {
  params: Promise<{ token: string }>;
}) {
  const { token } = await params;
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

  const [projectResult, clientResult] = await Promise.all([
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
  ]);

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

        <footer className="mt-6 text-center text-xs leading-5 text-slate-500 print:hidden">
          Secure review page · Contract content is a fixed version snapshot ·
          For questions, use the provider contact details recorded in the agreement.
        </footer>
      </div>
    </main>
  );
}
