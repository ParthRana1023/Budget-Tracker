// Contact form and in-app feedback: the one set of rules the forms and POST /api/feedback share.
// The feedback table's checks (server/supabase/migrations/20261227000000_feedback.sql) match these.

export const MIN_MESSAGE = 10;
export const MAX_MESSAGE = 2000;
/** Contact page topics, then the in-app sheet's kinds. */
export const FEEDBACK_TOPICS = ["feedback", "bug", "question", "privacy", "idea", "other"];

const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const clip = (v, n) => (typeof v === "string" && v.trim() ? v.trim().slice(0, n) : null);

/**
 * Checks a message before it is sent. Returns { error } with the first problem
 * ("topic" | "short" | "long" | "email" | "rating" | "source"), or { value } ready for submit_feedback.
 * The email is required from the Contact page and optional in-app (the account's email is used).
 */
export function validateFeedback(input) {
  const i = input ?? {};
  if (!FEEDBACK_TOPICS.includes(i.topic)) return { error: "topic" };
  const message = typeof i.message === "string" ? i.message.trim() : "";
  if (message.length < MIN_MESSAGE) return { error: "short" };
  if (message.length > MAX_MESSAGE) return { error: "long" };
  if (i.source !== "contact" && i.source !== "in-app") return { error: "source" };
  const email = clip(i.email, 254);
  if (email ? !EMAIL.test(email) : i.source === "contact") return { error: "email" };
  const rating = i.rating == null ? null : i.rating;
  if (rating !== null && !(Number.isInteger(rating) && rating >= 1 && rating <= 5)) return { error: "rating" };
  return {
    value: {
      topic: i.topic,
      rating,
      message,
      name: clip(i.name, 80),
      email,
      device: clip(i.device, 300),
      page: clip(i.page, 200),
      source: i.source,
    },
  };
}
