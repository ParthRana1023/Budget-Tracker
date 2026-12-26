"use client";

import { useState, type FormEvent } from "react";
import { createClient } from "@/utils/supabase/client";

export type Family = {
  id: string;
  name: string;
  organizer: boolean;
  members: { id: string; name: string; organizer: boolean; isYou: boolean }[];
  invitations: { id: string; email: string; expiresAt: string }[];
};

const button =
  "min-h-11 rounded-full border border-line-2 px-4 text-sm font-semibold hover:bg-tile-2 disabled:opacity-50";
const primary = "min-h-11 rounded-full bg-lime px-4 text-sm font-bold text-lime-ink disabled:opacity-50";
const input = "min-h-11 w-full min-w-0 rounded-xl border border-line-2 bg-bg px-3 text-base text-ink";
const card = "rounded-2xl border border-line bg-tile p-5 sm:p-6";

export default function FamilyClient({
  families,
  teenInvitesEnabled,
  onChanged,
}: {
  families: Family[];
  teenInvitesEnabled: boolean;
  onChanged: () => void;
}) {
  const [busy, setBusy] = useState(false);
  const [status, setStatus] = useState("");
  const [link, setLink] = useState("");
  const [confirm, setConfirm] = useState<{ family: Family; member?: Family["members"][number] } | null>(null);

  async function run(action: () => Promise<string>) {
    setBusy(true);
    setStatus("");
    try {
      setStatus(await action());
      onChanged();
    } catch (error) {
      setStatus(error instanceof Error ? error.message : "Could not complete that change. Try again.");
    } finally {
      setBusy(false);
    }
  }

  async function rpc(name: string, args: Record<string, string>) {
    const { error } = await createClient().rpc(name, args);
    if (error) throw new Error("Could not complete that change. Try again.");
  }

  function create(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = event.currentTarget;
    const name = String(new FormData(form).get("name") ?? "");
    void run(async () => {
      await rpc("create_family", { p_name: name });
      form.reset();
      return "Family created.";
    });
  }

  function invite(event: FormEvent<HTMLFormElement>, family: Family) {
    event.preventDefault();
    const form = event.currentTarget;
    const fields = new FormData(form);
    const teen = fields.get("inviteType") === "teen";
    const email = String(fields.get("email") ?? "");
    setLink("");
    void run(async () => {
      const response = await fetch(teen ? "/api/family/supervised" : "/api/family/invitations", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          family: family.id,
          email,
          ...(teen && { name: fields.get("name"), birthDate: fields.get("birthDate"), consent: fields.has("consent") }),
        }),
      });
      const result = await response.json();
      if (!response.ok) throw new Error(result.error);
      if (!teen) setLink(result.link);
      form.reset();
      if (teen) return "Test invitation emailed.";
      return result.sent
        ? "Invitation emailed. The recipient can also accept from their SaveFirst notice."
        : "Email wasn’t sent. The recipient can accept in SaveFirst, and you can share the link below.";
    });
  }

  return (
    <div className="mt-6 space-y-4">
      <form onSubmit={create} className={card}>
        <label htmlFor="family-name" className="block pb-2 text-sm font-semibold">
          Family name
        </label>
        <div className="flex flex-wrap gap-2 sm:flex-nowrap">
          <input className={input} id="family-name" name="name" required maxLength={60} />
          <button type="submit" className={primary + " shrink-0"} disabled={busy}>
            Create family
          </button>
        </div>
      </form>
      <div aria-live="polite" className="text-sm text-ink-2">
        {status}
      </div>
      {link && (
        <div className={card}>
          <label htmlFor="family-invitation-link" className="block pb-2 text-sm font-semibold">
            Invitation link
          </label>
          <div className="flex flex-wrap gap-2 sm:flex-nowrap">
            <input
              id="family-invitation-link"
              readOnly
              className={input}
              value={link}
              onFocus={(event) => event.target.select()}
            />
            <button
              className={button + " shrink-0"}
              type="button"
              onClick={() =>
                void navigator.clipboard.writeText(link).then(
                  () => setStatus("Invitation link copied."),
                  () => setStatus("Select the invitation link to copy it."),
                )
              }
            >
              Copy link
            </button>
          </div>
        </div>
      )}
      {families.map((family) => (
        <section className={card} key={family.id}>
          <h2 className="font-serif text-3xl">{family.name}</h2>
          <ul className="mt-3 divide-y divide-line">
            {family.members.map((member) => (
              <li key={member.id} className="flex items-center justify-between gap-3 py-2 text-sm">
                <span>
                  {member.name}
                  {member.isYou ? " (you)" : ""}
                  {member.organizer ? " · Organizer" : ""}
                </span>
                {!member.organizer && (family.organizer || member.isYou) && (
                  <button
                    type="button"
                    className={button}
                    disabled={busy}
                    onClick={() => setConfirm({ family, member })}
                  >
                    {member.isYou ? "Leave family" : "Remove"}
                  </button>
                )}
              </li>
            ))}
          </ul>
          {(family.organizer || teenInvitesEnabled) && (
            <FamilyInviteForm
              family={family}
              busy={busy}
              teenInvitesEnabled={teenInvitesEnabled}
              onInvite={(event) => invite(event, family)}
              onDisband={() => setConfirm({ family })}
            />
          )}
          {family.organizer && family.invitations.length > 0 && (
            <ul aria-label="Pending invitations" className="mt-3 divide-y divide-line">
              {family.invitations.map((invitation) => (
                <li key={invitation.id} className="flex items-center justify-between gap-3 py-2 text-sm">
                  <span className="break-all">{invitation.email}</span>
                  <button
                    type="button"
                    className={button + " shrink-0"}
                    disabled={busy}
                    onClick={() =>
                      void run(async () => {
                        await rpc("revoke_family_invitation", { p_invite: invitation.id });
                        setLink("");
                        return "Invitation revoked.";
                      })
                    }
                  >
                    Revoke invite
                  </button>
                </li>
              ))}
            </ul>
          )}
          {confirm?.family.id === family.id && (
            <div className="mt-4 flex flex-wrap items-center gap-2 rounded-xl border border-line-2 p-3 text-sm">
              <span className="flex-1">
                {confirm.member?.isYou
                  ? "Leave this family? Any supervision you provide through it will end."
                  : confirm.member
                    ? "Remove this member? Any supervision they provide through this family will end."
                    : "Disband this family? Pending invites and guardian access through this family will end. Teen accounts that lose their last guardian will be suspended."}
              </span>
              <button type="button" className={button} disabled={busy} onClick={() => setConfirm(null)}>
                Cancel
              </button>
              <button
                type="button"
                className={primary}
                disabled={busy}
                onClick={() =>
                  void run(async () => {
                    if (confirm.member)
                      await rpc("remove_family_member", { p_family: family.id, p_member: confirm.member.id });
                    else await rpc("delete_family", { p_family: family.id });
                    setConfirm(null);
                    setLink("");
                    return confirm.member ? "Membership removed." : "Family disbanded.";
                  })
                }
              >
                Confirm
              </button>
            </div>
          )}
        </section>
      ))}
    </div>
  );
}

function FamilyInviteForm({
  family,
  teenInvitesEnabled,
  busy,
  onInvite,
  onDisband,
}: {
  family: Family;
  teenInvitesEnabled: boolean;
  busy: boolean;
  onInvite: (event: FormEvent<HTMLFormElement>) => void;
  onDisband: () => void;
}) {
  const [inviteType, setInviteType] = useState(family.organizer ? "adult" : "teen");
  const teen = inviteType === "teen";
  const hint = "invite-hint-" + family.id;
  return (
    <form onSubmit={onInvite} className="mt-4 grid gap-3 border-t border-line pt-4">
      <h3 className="font-semibold">Invite to family</h3>
      <p id={hint} className="text-sm text-ink-2">
        Enter the email address of the person you want to invite. They’ll be added to the family after they accept.
      </p>
      <div className="grid gap-3 sm:grid-cols-[2fr_1fr]">
        <label className="grid gap-1 text-sm font-semibold">
          Email address
          <input
            className={input}
            name="email"
            type="email"
            autoComplete="off"
            aria-describedby={hint}
            maxLength={254}
            required
          />
        </label>
        <label className="grid gap-1 text-sm font-semibold">
          Invite as
          <select
            className={input}
            name="inviteType"
            value={inviteType}
            onChange={(event) => setInviteType(event.target.value)}
            disabled={busy}
          >
            {family.organizer && <option value="adult">Adult</option>}
            <option value="teen" disabled={!teenInvitesEnabled}>
              {teenInvitesEnabled ? "Teen (test)" : "Teen (unavailable)"}
            </option>
          </select>
        </label>
      </div>
      {teen && (
        <>
          <p className="text-sm text-ink-2">Use synthetic details on this local stack.</p>
          <div className="grid gap-3 sm:grid-cols-2">
            <label className="grid gap-1 text-sm font-semibold">
              Display name
              <input name="name" className={input} maxLength={60} required />
            </label>
            <label className="grid gap-1 text-sm font-semibold">
              Date of birth
              <input name="birthDate" className={input} type="date" required />
            </label>
          </div>
          <label className="flex items-center gap-2 text-sm">
            <input name="consent" type="checkbox" required />
            Record synthetic guardian consent
          </label>
        </>
      )}
      <div className="flex items-center justify-between gap-2">
        {family.organizer && (
          <button type="button" className={button + " max-[380px]:px-3"} disabled={busy} onClick={onDisband}>
            Disband family
          </button>
        )}
        <button type="submit" className={primary + " ml-auto max-[380px]:px-3"} disabled={busy}>
          Send invitation
        </button>
      </div>
    </form>
  );
}
