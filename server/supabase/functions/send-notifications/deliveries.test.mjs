import test from "node:test";
import assert from "node:assert/strict";
import { deliverQueued } from "./deliveries.mjs";
import { cycleRates } from "../_shared/budget-fx.mjs";

test("a failed device retries after successful email and other devices are removed", async () => {
  const now = new Date("2027-04-01T23:05:00Z");
  const jobs = new Map(["email", "phone", "tablet"].map((id) => [id, { id, available_at: now.toISOString() }]));
  const pending = () => Array.from(jobs.values(), (job) => ({ ...job }));
  const db = {
    from: () => ({
      update: (values) => ({
        eq: (_, id) => ({
          eq: (_, availableAt) => ({
            select: () => ({
              maybeSingle: async () => {
                const row = jobs.get(id);
                if (row?.available_at !== availableAt) return { data: null };
                Object.assign(row, values);
                return { data: { id } };
              },
            }),
          }),
        }),
      }),
      delete: () => ({
        eq: async (_, id) => {
          jobs.delete(id);
          return {};
        },
      }),
    }),
  };
  const stale = pending();
  const attempted = [];
  const errors = [];
  const deliver = async ({ id }) => {
    attempted.push(id);
    if (id === "phone" && attempted.filter((target) => target === id).length === 1) throw new Error("Push 503");
    return "sent";
  };
  assert.deepEqual(await deliverQueued(db, stale, now, deliver, (e) => errors.push(e)), { sent: 2, failed: 1 });
  assert.deepEqual(await deliverQueued(db, stale, now, deliver, assert.fail), { sent: 0, failed: 0 });
  const tomorrow = new Date("2027-04-02T00:05:00Z");
  assert.deepEqual(await deliverQueued(db, pending(), tomorrow, deliver, assert.fail), { sent: 1, failed: 0 });
  assert.deepEqual(attempted, ["email", "phone", "tablet", "phone"]);
  assert.equal(errors.length, 1);
  assert.equal(jobs.size, 0);
});

test("cycle FX rates resolve historical bases without priced rows and reject unavailable rates", async () => {
  const query = {
    eq: () => query,
    lte: () => query,
    order: () => query,
    limit: () => query,
    maybeSingle: async () => ({ data: null }),
  };
  const cached = [];
  const db = {
    from: () => ({
      select: () => query,
      upsert: async (row) => {
        cached.push(row);
        return {};
      },
    }),
  };
  const rates = cycleRates(db, "USD", "2027-04-01", [], async (url) => {
    const quote = new URL(url).searchParams.get("base");
    if (quote === "INR") return new Response(null, { status: 503 });
    return Response.json({ date: "2027-04-01", rates: { USD: 1.1 } });
  });
  const eur = { base_currency: "EUR" };
  const inr = { base_currency: "INR" };
  assert.deepEqual(await rates([eur], []), new Map([["EUR", 1.1]]));
  assert.deepEqual(
    await rates([eur, inr], [{ original_currency: "INR", fx_rate: 0.012, fx_date: "2027-03-01" }]),
    new Map([
      ["EUR", 1.1],
      ["INR", 0.012],
    ]),
  );
  assert.deepEqual(cached, [{ quote: "EUR", base: "USD", rate_date: "2027-04-01", rate: 1.1, ecb_date: "2027-04-01" }]);
  await assert.rejects(rates([inr], []), /No exchange rate for INR to USD/);
});
