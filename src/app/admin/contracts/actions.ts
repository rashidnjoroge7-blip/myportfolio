"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { createHash, randomBytes } from "node:crypto";
import { requireAdmin } from "@/lib/adminAuth";
import { getSupabaseAdmin } from "@/lib/supabaseAdmin";
import { renderWebsiteServicesAgreement } from "@/lib/contracts/service-agreement-template";
import { sendEmail } from "@/lib/email";

const UUID_REGEX = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

function getContractErrorCode(message: string): string {
  if (message.includes("An accepted quotation is required")) return "not-accepted";
  if (message.includes("Create the client project record")) return "missing-project";
  if (message.includes("Only a draft client project")) return "active-project";
  if (message.includes("not linked to a client profile")) return "missing-client";
  if (message.includes("email addresses do not match")) return "identity-mismatch";
  if (message.includes("quotation amount")) return "missing-price";
  if (message.includes("currency is not supported")) return "currency";
  if (message.includes("no current version")) return "reconcile";
  return "failed";
}

export async function createContractDraft(formData: FormData): Promise<void> {
  await requireAdmin();

  const quoteId = String(formData.get("quoteId") ?? "").trim();
  const title = String(formData.get("contractTitle") ?? "").trim();

  if (!UUID_REGEX.test(quoteId)) {
    throw new Error("Invalid quotation ID.");
  }

  if (title.length > 180) {
    redirect(`/admin/quotes/${quoteId}?contractError=invalid-title`);
  }

  const fail = () => redirect(`/admin/quotes/${quoteId}?contractError=invalid-draft-details`);
  const readText = (name: string, maxLength: number, required = false) => {
    const value = String(formData.get(name) ?? "").trim();
    if (value.length > maxLength || (required && !value)) fail();
    return value;
  };
  const readInteger = (name: string, fallback: number, min: number, max: number) => {
    const raw = String(formData.get(name) ?? "").trim();
    const value = raw ? Number(raw) : fallback;
    if (!Number.isInteger(value) || value < min || value > max) fail();
    return value;
  };
  const validateDate = (value: string) => {
    if (!value) return;
    const parsedDate = new Date(`${value}T00:00:00.000Z`);
    if (!/^\d{4}-\d{2}-\d{2}$/.test(value)
      || Number.isNaN(parsedDate.getTime())
      || parsedDate.toISOString().slice(0, 10) !== value) fail();
  };

  const supabase = getSupabaseAdmin();
  const quoteResult = await supabase
    .from("quote_requests")
    .select("*")
    .eq("id", quoteId)
    .maybeSingle();

  if (quoteResult.error || !quoteResult.data) {
    redirect(`/admin/quotes/${quoteId}?contractError=failed`);
  }

  const quote = quoteResult.data;
  const currency = String(quote.quote_currency || "KES").toUpperCase();
  const totalAmount = Number(quote.quote_amount);
  if (!["KES", "USD", "EUR", "GBP"].includes(currency)) {
    redirect(`/admin/quotes/${quoteId}?contractError=currency`);
  }
  if (!Number.isFinite(totalAmount) || totalAmount <= 0) {
    redirect(`/admin/quotes/${quoteId}?contractError=missing-price`);
  }

  const projectResult = await supabase
    .from("client_projects")
    .select("*")
    .eq("quote_request_id", quoteId)
    .maybeSingle();

  if (projectResult.error || !projectResult.data) {
    redirect(`/admin/quotes/${quoteId}?contractError=missing-project`);
  }
  const project = projectResult.data;

  if (!project.client_id) {
    redirect(`/admin/quotes/${quoteId}?contractError=missing-client`);
  }

  const clientResult = await supabase
    .from("clients")
    .select("*")
    .eq("id", project.client_id)
    .maybeSingle();

  if (clientResult.error || !clientResult.data) {
    redirect(`/admin/quotes/${quoteId}?contractError=missing-client`);
  }
  const client = clientResult.data;

  const estimatedStartDate = readText("estimatedStartDate", 10);
  const expectedCompletionDate = readText("expectedCompletionDate", 10);
  validateDate(estimatedStartDate);
  validateDate(expectedCompletionDate);
  if (estimatedStartDate && expectedCompletionDate
    && expectedCompletionDate < estimatedStartDate) fail();

  const hostingResponsibility = readText("hostingResponsibility", 20) || "to_be_agreed";
  const thirdPartyCostsResponsibility = readText("thirdPartyCostsResponsibility", 20) || "to_be_agreed";
  const allowedResponsibilities = ["client", "unihost", "to_be_agreed"];
  if (!allowedResponsibilities.includes(hostingResponsibility)
    || !allowedResponsibilities.includes(thirdPartyCostsResponsibility)) fail();

  const vatTreatment = readText("vatTreatment", 30) || "to_be_confirmed";
  if (!["included", "excluded", "not_applicable", "to_be_confirmed"].includes(vatTreatment)) fail();

  const clientCapacity = readText("clientCapacity", 40) || "to_be_confirmed";
  if (!["individual", "business_owner", "company_representative", "organisation_representative", "to_be_confirmed"].includes(clientCapacity)) fail();

  const projectCategory = readText("projectCategory", 80, true);
  const technologyPlatform = readText("technologyPlatform", 250);

  const initialDepositPercent = readInteger("initialDepositPercent", 50, 1, 99);
  const developmentMilestonePercent = readInteger("developmentMilestonePercent", 30, 0, 99);
  const finalPaymentPercent = readInteger("finalPaymentPercent", 20, 1, 99);
  if (initialDepositPercent + developmentMilestonePercent + finalPaymentPercent !== 100) fail();

  const provider = {
    businessName: readText("providerBusinessName", 200),
    legalName: readText("providerLegalName", 200),
    registrationNumber: readText("providerRegistrationNumber", 100),
    kraPin: readText("providerKraPin", 50),
    address: readText("providerAddress", 500),
    email: readText("providerEmail", 254),
    telephone: readText("providerTelephone", 80),
    website: readText("providerWebsite", 300),
    representative: readText("providerRepresentative", 200),
  };
  const clientDetails = {
    registrationNumber: readText("clientRegistrationNumber", 100),
    kraPin: readText("clientKraPin", 50),
    country: readText("clientCountry", 100),
    county: readText("clientCounty", 100),
    address: readText("clientAddress", 500),
    capacity: clientCapacity,
    representative: readText("clientRepresentative", 200),
  };
  const projectDetails = {
    category: projectCategory,
    objectives: readText("projectObjectives", 5000),
    targetAudience: readText("targetAudience", 2000),
    referenceWebsites: readText("referenceWebsites", 2000),
    technologyPlatform,
  };
  const financeDetails = {
    vatTreatment,
    initialDepositPercent,
    developmentMilestonePercent,
    finalPaymentPercent,
    initialDepositDue: readText("initialDepositDue", 500, true),
    developmentPaymentDue: readText("developmentPaymentDue", 500, true),
    finalPaymentDue: readText("finalPaymentDue", 500, true),
  };
  const deliveryDetails = {
    expectedCompletionDate,
    revisionRounds: readInteger("revisionRounds", 2, 0, 10),
    supportDays: readInteger("supportDays", 30, 0, 365),
  };

  const draftDetails = {
    ...provider,
    ...clientDetails,
    ...projectDetails,
    ...financeDetails,
    ...deliveryDetails,
    provider,
    client: clientDetails,
    project: projectDetails,
    finance: financeDetails,
    delivery: deliveryDetails,
    projectCategory,
    scopeOfWork: readText("scopeOfWork", 8000, true),
    deliverables: readText("deliverables", 8000, true),
    exclusions: readText("exclusions", 6000),
    timeline: readText("timeline", 500, true),
    estimatedStartDate,
    milestones: readText("milestones", 6000, true),
    revisionRounds: deliveryDetails.revisionRounds,
    clientResponsibilities: readText("clientResponsibilities", 6000, true),
    changeRequestProcess: readText("changeRequestProcess", 4000, true),
    supportDays: deliveryDetails.supportDays,
    hostingResponsibility,
    thirdPartyCostsResponsibility,
    depositPercent: initialDepositPercent,
    balancePercent: finalPaymentPercent,
    depositDue: financeDetails.initialDepositDue,
    balanceDue: financeDetails.finalPaymentDue,
  };

  const createdDate = new Date().toLocaleDateString("en-GB", {
    timeZone: "Africa/Nairobi",
    day: "2-digit",
    month: "long",
    year: "numeric",
  });
  const contractDocument = renderWebsiteServicesAgreement({
    contractTitle: title || `${project.title || quote.project_name || "Digital Services"} Service Agreement`,
    createdDate,
    provider,
    client: {
      fullLegalName: client.full_name || quote.name,
      businessName: client.company_name || quote.company || "",
      registrationNumber: clientDetails.registrationNumber,
      kraPin: clientDetails.kraPin,
      email: client.email || quote.email,
      telephone: client.phone || quote.phone || "",
      country: clientDetails.country,
      county: clientDetails.county,
      address: clientDetails.address,
      capacity: clientCapacity === "to_be_confirmed"
        ? ""
        : ({
            individual: "Individual",
            business_owner: "Business Owner",
            company_representative: "Company Representative",
            organisation_representative: "Organisation Representative",
          } as Record<string, string>)[clientCapacity],
      representative: clientDetails.representative,
    },
    project: {
      name: project.title || quote.project_name || "",
      category: projectCategory,
      description: quote.project_description || "",
      objectives: projectDetails.objectives,
      targetAudience: projectDetails.targetAudience,
      referenceWebsites: projectDetails.referenceWebsites,
      technologyPlatform,
      scopeOfWork: draftDetails.scopeOfWork,
      deliverables: draftDetails.deliverables,
      exclusions: draftDetails.exclusions,
    },
    finance: {
      currency,
      totalAmount,
      vatTreatment,
      initialDepositPercent,
      developmentMilestonePercent,
      finalPaymentPercent,
      initialDepositDue: financeDetails.initialDepositDue,
      developmentPaymentDue: financeDetails.developmentPaymentDue,
      finalPaymentDue: financeDetails.finalPaymentDue,
    },
    delivery: {
      expectedStartDate: estimatedStartDate,
      expectedCompletionDate,
      duration: draftDetails.timeline,
      milestones: draftDetails.milestones,
      revisionRounds: deliveryDetails.revisionRounds,
      clientResponsibilities: draftDetails.clientResponsibilities,
      changeRequestProcess: draftDetails.changeRequestProcess,
      supportDays: deliveryDetails.supportDays,
      hostingResponsibility,
      thirdPartyCostsResponsibility,
    },
  });

  const { data, error } = await supabase
    .rpc("create_contract_draft_from_accepted_quote", {
      p_quote_id: quoteId,
      p_contract_title: title || null,
      p_draft_details: draftDetails,
      p_contract_document: contractDocument,
    })
    .single();

  if (error || !data) {
    console.error("Unable to create contract draft:", error?.message ?? "No contract returned.");
    redirect(`/admin/quotes/${quoteId}?contractError=${getContractErrorCode(error?.message ?? "")}`);
  }

  const result = data as {
    contract_id: string;
    contract_number: string;
    contract_version_id: string;
    client_project_id: string;
    created: boolean;
  };

  if (!UUID_REGEX.test(result.contract_id)) {
    console.error("Contract draft RPC returned an invalid contract identifier.");
    redirect(`/admin/quotes/${quoteId}?contractError=failed`);
  }

  revalidatePath("/admin/contracts");
  revalidatePath(`/admin/quotes/${quoteId}`);
  revalidatePath(`/admin/contracts/${result.contract_id}`);
  redirect(`/admin/contracts/${result.contract_id}?created=${result.created ? "1" : "0"}`);
}


function escapeContractEmailHtml(value: string) {
  const replacements: Record<string, string> = {
    "&": "&amp;",
    "<": "&lt;",
    ">": "&gt;",
    '"': "&quot;",
    "'": "&#39;",
  };
  return value.replace(/[&<>"']/g, (character) => replacements[character] ?? character);
}

export async function issueContractToClient(formData: FormData): Promise<void> {
  const session = await requireAdmin();
  const contractId = String(formData.get("contractId") ?? "").trim();
  const approvalConfirmed = String(formData.get("approvalConfirmed") ?? "") === "on";
  const confirmedRecipientEmail = String(formData.get("confirmRecipientEmail") ?? "").trim().toLowerCase();
  const expirationDays = Number(formData.get("expirationDays") ?? 14);

  const fail = (reason: string): never =>
    redirect("/admin/contracts/" + encodeURIComponent(contractId) + "?issueError=" + reason);

  if (!UUID_REGEX.test(contractId)) {
    throw new Error("Invalid contract ID.");
  }

  if (!approvalConfirmed) fail("approval-required");
  if (![7, 14, 30].includes(expirationDays)) fail("invalid-expiry");
  if (!process.env.RESEND_API_KEY) fail("email-not-configured");

  const adminEmail = String(session.user?.email ?? "").trim().toLowerCase();
  if (!adminEmail) fail("admin-email");

  const supabase = getSupabaseAdmin();
  const { data: contract, error: contractError } = await supabase
    .from("contracts")
    .select("id, contract_number, status, current_version_id, client_id, client_project_id, quote_request_id")
    .eq("id", contractId)
    .maybeSingle();

  if (contractError || !contract) {
    console.error("CONTRACT ISSUE LOOKUP ERROR:", contractError);
    redirect("/admin/contracts/" + encodeURIComponent(contractId) + "?issueError=not-found");
  }

  if (contract.status !== "draft" || !contract.current_version_id) {
    redirect("/admin/contracts/" + encodeURIComponent(contractId) + "?issueError=not-draft");
  }

  const [versionResult, clientResult, projectResult, quoteResult] = await Promise.all([
    supabase
      .from("contract_versions")
      .select("id, version_number, title, total_amount, currency, contract_document, issued_at")
      .eq("id", contract.current_version_id)
      .eq("contract_id", contractId)
      .maybeSingle(),
    supabase
      .from("clients")
      .select("id, full_name, email")
      .eq("id", contract.client_id)
      .maybeSingle(),
    contract.client_project_id
      ? supabase.from("client_projects").select("id, title").eq("id", contract.client_project_id).maybeSingle()
      : Promise.resolve({ data: null, error: null }),
    supabase
      .from("quote_requests")
      .select("id, email, client_response")
      .eq("id", contract.quote_request_id)
      .maybeSingle(),
  ]);

  if (versionResult.error || !versionResult.data || clientResult.error || !clientResult.data) {
    console.error("CONTRACT ISSUE DETAILS ERROR:", {
      version: versionResult.error?.message,
      client: clientResult.error?.message,
    });
    redirect("/admin/contracts/" + encodeURIComponent(contractId) + "?issueError=details-unavailable");
  }

  const version = versionResult.data;
  const client = clientResult.data;
  const project = projectResult.data;
  const quote = quoteResult.data;

  if (projectResult.error || quoteResult.error || !quote) {
    console.error("CONTRACT ISSUE PROJECT OR QUOTE ERROR:", {
      project: projectResult.error?.message,
      quote: quoteResult.error?.message,
    });
    redirect("/admin/contracts/" + encodeURIComponent(contractId) + "?issueError=details-unavailable");
  }

  const recipientEmail = String(client.email ?? "").trim().toLowerCase();
  if (
    !recipientEmail ||
    !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(recipientEmail) ||
    recipientEmail !== String(quote.email ?? "").trim().toLowerCase() ||
    confirmedRecipientEmail !== recipientEmail
  ) {
    fail("recipient-mismatch");
  }

  if (quote.client_response !== "accepted") fail("quote-not-accepted");
  if (!version.contract_document || version.contract_document.length < 1000) {
    fail("document-unavailable");
  }
  if (version.issued_at) fail("already-issued");

  const draftStatusLine =
    "**CONTRACT STATUS:** INTERNAL DRAFT – PENDING ADMINISTRATOR AND LEGAL REVIEW. NOT ISSUED OR SIGNED.";
  const issuedStatusLine =
    "**CONTRACT STATUS:** ISSUED TO CLIENT FOR REVIEW – NOT SIGNED OR EXECUTED.";
  const draftClosingLine =
    "*This document is intended to be reviewed and completed by the Parties before issue. It should be retained by both Parties as a record of the agreed engagement once duly approved and executed.*";
  const issuedClosingLine =
    "*This document is issued to the Client for review. It is not signed or executed and does not record final acceptance by either Party.*";

  if (!version.contract_document.includes(draftStatusLine)) {
    fail("draft-marker-missing");
  }

  const issuedDocument = version.contract_document
    .replace(draftStatusLine, issuedStatusLine)
    .replace(draftClosingLine, issuedClosingLine);

  if (
    issuedDocument === version.contract_document ||
    issuedDocument.toUpperCase().includes("INTERNAL DRAFT") ||
    !issuedDocument.toUpperCase().includes("ISSUED TO CLIENT FOR REVIEW")
  ) {
    fail("document-preparation-failed");
  }

  const documentSha256 = createHash("sha256")
    .update(issuedDocument, "utf8")
    .digest("hex");
  const rawToken = randomBytes(32).toString("base64url");
  const tokenHash = createHash("sha256").update(rawToken, "utf8").digest("hex");
  const tokenExpiresAt = new Date(Date.now() + expirationDays * 24 * 60 * 60 * 1000);
  const tokenExpiresIso = tokenExpiresAt.toISOString();

  const { data: issueId, error: reserveError } = await supabase.rpc(
    "reserve_contract_issue",
    {
      p_contract_id: contractId,
      p_version_id: version.id,
      p_recipient_email: recipientEmail,
      p_token_hash: tokenHash,
      p_token_expires_at: tokenExpiresIso,
      p_approved_by_email: adminEmail,
      p_issued_document: issuedDocument,
      p_document_sha256: documentSha256,
    },
  );

  if (reserveError || typeof issueId !== "string") {
    console.error("CONTRACT ISSUE RESERVATION ERROR:", reserveError);
    const message = reserveError?.message?.toLowerCase() ?? "";
    fail(
      message.includes("already active") || message.includes("reconciliation")
        ? "issue-in-progress"
        : "reservation-failed",
    );
  }

  const deploymentHost =
    process.env.VERCEL_ENV === "production"
      ? process.env.VERCEL_PROJECT_PRODUCTION_URL || process.env.VERCEL_URL
      : process.env.VERCEL_URL;
  const configuredBaseUrl = deploymentHost
    ? "https://" + deploymentHost.replace(/^https?:\/\//, "")
    : process.env.NEXTAUTH_URL || "http://localhost:3000";
  const siteUrl = configuredBaseUrl.replace(/\/$/, "");
  const reviewUrl = siteUrl + "/contracts/review/" + rawToken;

  const clientName = String(client.full_name || "Client");
  const projectName = String(project?.title || version.title || "Website and Digital Services");
  const safeClientName = escapeContractEmailHtml(clientName);
  const safeProjectName = escapeContractEmailHtml(projectName);
  const safeContractNumber = escapeContractEmailHtml(contract.contract_number);
  const safeExpiry = escapeContractEmailHtml(
    tokenExpiresAt.toLocaleString("en-KE", {
      dateStyle: "medium",
      timeStyle: "short",
      timeZone: "Africa/Nairobi",
    }),
  );
  const safeReviewUrl = escapeContractEmailHtml(reviewUrl);
  const formattedAmount = new Intl.NumberFormat("en-KE", {
    style: "currency",
    currency: version.currency || "KES",
    minimumFractionDigits: 2,
  }).format(Number(version.total_amount));

  let providerMessageId: string | null = null;

  try {
    const emailResult = await sendEmail({
      to: recipientEmail,
      subject: "Service Agreement for Review: " + contract.contract_number,
      text: [
        "Hello " + clientName + ",",
        "",
        "Your service agreement for " + projectName + " is ready for review.",
        "",
        "Contract reference: " + contract.contract_number,
        "Project fee: " + formattedAmount,
        "",
        "Open your private contract review link:",
        reviewUrl,
        "",
        "This link expires on " + safeExpiry + " (East Africa Time).",
        "The agreement is issued for review only. It is not signed or executed.",
        "Please contact us using the details in the agreement if you need clarification or corrections.",
        "",
        "Kind regards,",
        "UniHost Technologies",
      ].join("\n"),
      html: [
        '<div style="font-family:Arial,sans-serif;max-width:640px;margin:0 auto;color:#1f2937;line-height:1.7">',
        '<div style="background:#111827;padding:24px;color:#fff"><h2 style="margin:0">Service Agreement for Review</h2></div>',
        '<div style="padding:24px;border:1px solid #e5e7eb">',
        "<p>Hello " + safeClientName + ",</p>",
        "<p>Your service agreement for <strong>" + safeProjectName + "</strong> is ready for review.</p>",
        '<div style="background:#f8fafc;padding:16px;border-radius:10px">',
        "<p style=\"margin:0\"><strong>Contract reference:</strong> " + safeContractNumber + "</p>",
        "<p style=\"margin:8px 0 0\"><strong>Project fee:</strong> " + escapeContractEmailHtml(formattedAmount) + "</p>",
        "</div>",
        '<p style="margin:24px 0;text-align:center"><a href="' + safeReviewUrl + '" style="display:inline-block;background:#111827;color:#fff;text-decoration:none;padding:14px 22px;border-radius:8px;font-weight:bold">Review Service Agreement</a></p>',
        "<p>This private link expires on <strong>" + safeExpiry + "</strong> (East Africa Time).</p>",
        "<p>The agreement is issued for review only. It is not signed or executed. Please contact us using the details in the agreement if you need clarification or corrections.</p>",
        "<p>Kind regards,<br/><strong>UniHost Technologies</strong></p>",
        "</div></div>",
      ].join(""),
    });

    providerMessageId =
      emailResult && typeof emailResult.id === "string" ? emailResult.id : null;

    if (!providerMessageId) {
      throw new Error("Resend did not return a message ID to confirm delivery.");
    }
  } catch (emailError) {
    console.error("CONTRACT ISSUE EMAIL OUTCOME UNKNOWN:", emailError);
    const reason = emailError instanceof Error
      ? emailError.message.slice(0, 500)
      : "Email provider outcome could not be confirmed.";

    const { error: unknownError } = await supabase.rpc(
      "mark_contract_issue_delivery_unknown",
      { p_issue_id: issueId, p_failure_reason: reason },
    );

    if (unknownError) {
      console.error("CONTRACT ISSUE UNKNOWN-DELIVERY MARKER ERROR:", unknownError);
    }

    revalidatePath("/admin/contracts");
    revalidatePath("/admin/contracts/" + contractId);
    fail("delivery-unknown");
  }

  const { error: sentError } = await supabase.rpc("mark_contract_issue_sent", {
    p_issue_id: issueId,
    p_provider_message_id: providerMessageId,
  });

  if (sentError) {
    console.error("CONTRACT EMAIL DELIVERED BUT NOT RECORDED:", sentError);
    revalidatePath("/admin/contracts");
    revalidatePath("/admin/contracts/" + contractId);
    fail("email-delivered-unmarked");
  }

  revalidatePath("/admin/contracts");
  revalidatePath("/admin/contracts/" + contractId);
  redirect("/admin/contracts/" + contractId + "?issue=sent");
}
