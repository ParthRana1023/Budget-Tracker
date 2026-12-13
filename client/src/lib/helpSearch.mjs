// Help page search (design handoff v11): every typed word must appear somewhere in the guide's
// topic, title or steps, ignoring case.

/** @typedef {{ id: string, title: string, guides: Array<[title: string, steps: string[]]> }} HelpTopic */

/**
 * @param {HelpTopic[]} topics @param {string} query
 * @returns {Array<{ topic: string, title: string, steps: string[] }>} empty when the query is blank
 */
export function searchHelp(topics, query) {
  const words = query.toLowerCase().split(/\s+/).filter(Boolean);
  if (!words.length) return [];
  const out = [];
  for (const t of topics)
    for (const [title, steps] of t.guides) {
      const hay = `${t.title} ${title} ${steps.join(" ")}`.toLowerCase();
      if (words.every((w) => hay.includes(w))) out.push({ topic: t.title, title, steps });
    }
  return out;
}
