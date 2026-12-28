"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { requireAdmin } from "@/lib/adminAuth";
import { getSupabaseAdmin } from "@/lib/supabaseAdmin";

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

  const readText = (name: string, maxLength: number, required = false) => {
    const value = String(formData.get(name) ?? "").trim();
    if (value.length > maxLength || (required && !value)) {
      redirect(`/admin/quotes/${quoteId}?contractError=invalid-draft-details`);
    }
    return value;
  };

  const readInteger = (name: string, fallback: number, min: number, max: number) => {
    const raw = String(formData.get(name) ?? "").trim();
    const value = raw ? Number(raw) : fallback;
    if (!Number.isInteger(value) || value < min || value > max) {
      redirect(`/admin/quotes/${quoteId}?contractError=invalid-draft-details`);
    }
    return value;
  };

  const estimatedStartDate = readText("estimatedStartDate", 10);
  if (estimatedStartDate) {
    const parsedDate = new Date(`${estimatedStartDate}T00:00:00.000Z`);
    if (!/^\\d{4}-\\d{2}-\\d{2}$/.test(estimatedStartDate)
      || Number.isNaN(parsedDate.getTime())
      || parsedDate.toISOString().slice(0, 10) !== estimatedStartDate) {
      redirect(`/admin/quotes/${quoteId}?contractError=invalid-draft-details`);
    }
  }

  const hostingResponsibility = readText("hostingResponsibility", 20) || "to_be_agreed";
  const thirdPartyCostsResponsibility = readText("thirdPartyCostsResponsibility", 20) || "to_be_agreed";
  const allowedResponsibilities = ["client", "unihost", "to_be_agreed"];
  if (!allowedResponsibilities.includes(hostingResponsibility)
    || !allowedResponsibilities.includes(thirdPartyCostsResponsibility)) {
    redirect(`/admin/quotes/${quoteId}?contractError=invalid-draft-details`);
  }

  const draftDetails = {
    scopeOfWork: readText("scopeOfWork", 8000, true),
    deliverables: readText("deliverables", 8000, true),
    exclusions: readText("exclusions", 6000),
    timeline: readText("timeline", 500, true),
    estimatedStartDate,
    milestones: readText("milestones", 6000, true),
    revisionRounds: readInteger("revisionRounds", 2, 0, 10),
    clientResponsibilities: readText("clientResponsibilities", 6000, true),
    changeRequestProcess: readText("changeRequestProcess", 4000, true),
    supportDays: readInteger("supportDays", 30, 0, 365),
    hostingResponsibility,
    thirdPartyCostsResponsibility,
    depositPercent: readInteger("depositPercent", 50, 1, 99),
    depositDue: readText("depositDue", 500, true),
    balanceDue: readText("balanceDue", 500, true),
  };

  const supabase = getSupabaseAdmin();
  const { data, error } = await supabase
    .rpc("create_contract_draft_from_accepted_quote", {
      p_quote_id: quoteId,
      p_contract_title: title || null,
      p_draft_details: draftDetails,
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
