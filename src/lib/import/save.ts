import "server-only";
import { revalidatePath } from "next/cache";
import type { getUser } from "@/lib/supabase/server";
import { cleanName } from "@/lib/view/recurring";
import type { ImportResult } from "./statement";

type Supa = Awaited<ReturnType<typeof getUser>>["supabase"];

/**
 * Save a statement's rows into one account: the same rules bank-synced transactions follow (names
 * you recategorized, renamed categories), and anything already imported is skipped. Shared by CSV
 * import and reading a PDF or photo.
 */
export async function saveImported(supabase: Supa, userId: string, accountId: string, asOf: string | null, r: ImportResult): Promise<{ ok: boolean; message: string; added?: number }> {
  // The same rules bank-synced transactions follow: names you recategorized, and renamed categories.
  const { data: nameRules } = await supabase.from("corrections").select("match_key, value").eq("kind", "preference").like("match_key", "category_for:%");
  const ruleFor = new Map((nameRules ?? []).map((x) => [String(x.match_key).slice(13), String((x.value as { category?: string })?.category ?? "")]));
  const { data: renames } = await supabase.from("corrections").select("match_key, value").eq("kind", "category_rename");
  const renamed = new Map((renames ?? []).map((x) => [String(x.match_key), String((x.value as { to?: string })?.to ?? "")]));
  const ruled = (direction: string, description: string) => ruleFor.get(`${direction}:${cleanName(description) || description.trim().toLowerCase()}`) || null;

  const ids = r.rows.map((x) => x.externalId);
  const have = new Set<string>();
  for (let i = 0; i < ids.length; i += 500) {
    const { data } = await supabase.from("transactions").select("external_id").in("external_id", ids.slice(i, i + 500));
    for (const d of data ?? []) have.add(String(d.external_id));
  }
  const fresh = r.rows
    .filter((x) => !have.has(x.externalId))
    .map((x) => ({
      user_id: userId,
      account_id: accountId,
      external_id: x.externalId,
      date: x.date,
      amount_cents: x.amountCents,
      direction: x.direction,
      description: x.description,
      category: (ruled(x.direction, x.description) ?? (renamed.get(x.category) || x.category)).slice(0, 40),
      status: "posted" as const,
      // Purchases up to the balance's date are already in it; later ones aren't yet.
      cleared: asOf ? x.date <= asOf : true,
      is_estimate: false,
      flexible: x.kind === "spending",
    }));
  for (let i = 0; i < fresh.length; i += 500) {
    const { error } = await supabase.from("transactions").upsert(fresh.slice(i, i + 500), { onConflict: "user_id,external_id", ignoreDuplicates: true });
    if (error) return { ok: false, message: "Couldn't save those transactions. Try again." };
  }
  revalidatePath("/app", "layout");
  const dup = r.rows.length - fresh.length;
  const first = r.rows.reduce((m, x) => (x.date < m ? x.date : m), r.rows[0]!.date);
  const last = r.rows.reduce((m, x) => (x.date > m ? x.date : m), r.rows[0]!.date);
  return {
    ok: true,
    added: fresh.length,
    message: `${fresh.length ? `Added ${fresh.length} transaction${fresh.length === 1 ? "" : "s"}` : "Nothing new"}${dup ? ` · ${dup} already here` : ""}${r.skipped ? ` · ${r.skipped} line${r.skipped === 1 ? "" : "s"} skipped` : ""} (${first} to ${last}).`,
  };
}
