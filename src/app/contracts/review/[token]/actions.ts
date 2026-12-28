"use server";

import { createHash } from "node:crypto";
import { revalidatePath } from "next/cache";
import { notFound, redirect } from "next/navigation";
import { getSupabaseAdmin } from "@/lib/supabaseAdmin";

const TOKEN_REGEX = /^[A-Za-z0-9_-]{43}$/;

function getResponseErrorCode(message: string) {
  const normalized = message.toLowerCase();

  if (normalized.includes("already been submitted")) return "already-submitted";
  if (normalized.includes("expired") || normalized.includes("no longer active")) return "link-expired";
  if (normalized.includes("full name")) return "invalid-name";
  if (normalized.includes("comments")) return "comments-required";
  if (normalized.includes("electronic signature")) return "acknowledgement-required";
  if (normalized.includes("no longer awaiting")) return "review-closed";
  return "submission-failed";
}

export async function submitContractReviewResponse(formData: FormData): Promise<void> {
  const token = String(formData.get("token") ?? "").trim();
  if (!TOKEN_REGEX.test(token)) notFound();

  const reviewerName = String(formData.get("reviewerName") ?? "")
    .trim()
    .replace(/\s+/g, " ");
  const decision = String(formData.get("decision") ?? "").trim();
  const comments = String(formData.get("comments") ?? "").trim();
  const acknowledgedNotSignature = String(formData.get("acknowledgedNotSignature") ?? "") === "on";

  const redirectWithError = (code: string): never =>
    redirect("/contracts/review/" + encodeURIComponent(token) + "?responseError=" + code);

  if (reviewerName.length < 2 || reviewerName.length > 160) redirectWithError("invalid-name");
  if (decision !== "revision_requested" && decision !== "accepted_for_signature") {
    redirectWithError("invalid-decision");
  }
  if (comments.length > 5000) redirectWithError("comments-too-long");
  if (decision === "revision_requested" && !comments) redirectWithError("comments-required");
  if (!acknowledgedNotSignature) redirectWithError("acknowledgement-required");

  const tokenHash = createHash("sha256").update(token, "utf8").digest("hex");
  const supabase = getSupabaseAdmin();
  const { data: responseId, error } = await supabase.rpc("submit_contract_review_response", {
    p_token_hash: tokenHash,
    p_reviewer_name: reviewerName,
    p_decision: decision,
    p_comments: comments,
    p_acknowledged_not_signature: true,
  });

  if (error || typeof responseId !== "string") {
    console.error("Contract review response was not recorded.", {
      code: error?.code ?? null,
      message: error?.message ?? "No response identifier returned.",
    });
    redirectWithError(getResponseErrorCode(error?.message ?? ""));
  }

  revalidatePath("/contracts/review/" + token);
  revalidatePath("/admin/contracts");
  redirect("/contracts/review/" + encodeURIComponent(token));
}
