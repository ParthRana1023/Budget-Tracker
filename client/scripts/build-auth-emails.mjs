// Writes Supabase's auth email templates (confirm sign-up, sign-in link and code, reset password)
// from the same shell as every other SaveFirst email (src/lib/emails.mjs, design handoff v11).
// Supabase fills the Go placeholders. Local: server/supabase/config.toml points at these files.
// Hosted: paste each file and its subject into Authentication › Email Templates.
// Run after changing the copy: `npm run build:auth-emails -w client`.
import { mkdirSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { authEmail } from "../src/lib/emails.mjs";

const out = join(dirname(fileURLToPath(import.meta.url)), "..", "..", "server", "supabase", "templates");
const vars = { app: "{{ .SiteURL }}", url: "{{ .ConfirmationURL }}", code: "{{ .Token }}" };

mkdirSync(out, { recursive: true });
for (const [file, kind] of /** @type {const} */ ([
  ["confirmation", "confirm"],
  ["magic_link", "magic"],
  ["recovery", "recovery"],
])) {
  const email = authEmail(kind, vars);
  writeFileSync(join(out, `${file}.html`), email.html + "\n");
  console.log(`${file}.html  subject: ${email.subject}`);
}
