"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { requireAdmin } from "@/lib/adminAuth";
import { getSupabaseAdmin } from "@/lib/supabaseAdmin";
import { renderWebsiteServicesAgreement } from "@/lib/contracts/service-agreement-template";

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
    redirect(\`/admin/quotes/\${quoteId}?contractError=invalid-title\`);
  }

  const fail = () => redirect(\`/admin/quotes/\${quoteId}?contractError=invalid-draft-details\`);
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
    const parsedDate = new Date(\`\${value}T00:00:00.000Z\`);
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
    redirect(\`/admin/quotes/\${quoteId}?contractError=failed\`);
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
    redirect(\`/admin/quotes/\${quoteId}?contractError=missing-project\`);
  }
  const project = projectResult.data;

  if (!project.client_id) {
    redirect(\`/admin/quotes/\${quoteId}?contractError=missing-client\`);
  }

  const clientResult = await supabase
    .from("clients")
    .select("*")
    .eq("id", project.client_id)
    .maybeSingle();

  if (clientResult.error || !clientResult.data) {
    redirect(\`/admin/quotes/\${quoteId}?contractError=missing-client\`);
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
    contractTitle: title || \`\${project.title || quote.project_name || "Digital Services"} Service Agreement\`,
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
      expectedStartDate,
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
    redirect(\`/admin/quotes/\${quoteId}?contractError=\${getContractErrorCode(error?.message ?? "")}\`);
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
    redirect(\`/admin/quotes/\${quoteId}?contractError=failed\`);
  }

  revalidatePath("/admin/contracts");
  revalidatePath(\`/admin/quotes/\${quoteId}\`);
  revalidatePath(\`/admin/contracts/\${result.contract_id}\`);
  redirect(\`/admin/contracts/\${result.contract_id}?created=\${result.created ? "1" : "0"}\`);
}
