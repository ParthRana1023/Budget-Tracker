/** Lease one destination at a time. Successful destinations are removed independently. */
export async function deliverQueued(db, deliveries, now, deliver, onError) {
  let sent = 0;
  let failed = 0;
  const retryAt = new Date(now.getTime() + 55 * 60_000).toISOString();
  for (const job of deliveries) {
    try {
      const { data: claimed, error } = await db
        .from("notification_deliveries")
        .update({ available_at: retryAt })
        .eq("id", job.id)
        .eq("available_at", job.available_at)
        .select("id")
        .maybeSingle();
      if (error) throw error;
      if (!claimed) continue;
      const result = await deliver(job);
      if (result === "wait") continue;
      if (result === "sent") sent++;
      const { error: removeError } = await db.from("notification_deliveries").delete().eq("id", job.id);
      if (removeError) throw removeError;
    } catch (error) {
      failed++;
      onError(error);
    }
  }
  return { sent, failed };
}
