"use client";

// Signed-in header (design handoff v9 §1.2): logo | the five shell pills | theme, the page's own
// actions and the account menu. Three flex parts (1 1 0 | none | 1 1 0) keep the pills centred.
// Below 1120px (900px on Settings and Account) the pills drop to their own row; under 720px the
// phone tab bar takes over.

import { useEffect, useRef, useState, type KeyboardEvent, type ReactNode } from "react";
import Link from "next/link";
import { AnimatePresence, motion } from "motion/react";
import {
  CalendarRange,
  CircleHelp,
  Download,
  House,
  LogOut,
  MailWarning,
  MessageSquareText,
  Settings as SettingsIcon,
  Sparkles,
  User,
  Users,
} from "lucide-react";
import { reopenInstall, useInstall } from "@/lib/install";
import { createClient } from "@/utils/supabase/client";
import { MENU, SPRING } from "@/lib/motion";
import { savePreferences } from "@/lib/settings.mjs";
import { clearDeviceOnSignOut } from "@/lib/push.mjs";
import ThemeToggle from "./ThemeToggle";
import Dialog from "./ui/Dialog";
import FeedbackSheet from "./FeedbackSheet";
import Logo from "./Logo";
import PaletteStyle from "./PaletteStyle";
import { Avatar } from "./settings/parts";
import { useFamilyInvitations } from "./family/useFamilyInvitations";

/** The shell's top-level views (handoff v9 §1.1; Debts since v12, after Investments). */
export type Tab = "dashboard" | "reports" | "trips" | "investments" | "debts" | "people" | "family";
export const TABS: Array<[Tab, string]> = [
  ["dashboard", "Dashboard"],
  ["reports", "Reports"],
  ["trips", "Trips"],
  ["investments", "Investments"],
  ["debts", "Debts"],
];
export const tabHref = (t: Tab) => `/${t}`;
/** Who is signed in, for the avatar and its menu. */
export type HeaderAccount = {
  name: string | null;
  email: string;
  avatarUrl: string | null;
  verified: boolean;
  palette?: unknown;
};

const TAB =
  "relative isolate flex h-full cursor-pointer items-center whitespace-nowrap rounded-full border-0 bg-transparent px-4 text-sm font-semibold hover:text-ink";
const ITEM =
  "flex h-10 cursor-pointer items-center gap-2.5 rounded-[10px] border-0 bg-transparent px-3 text-left text-sm font-medium text-ink outline-none hover:bg-tile-2 hover:text-ink focus-visible:bg-tile-2";
const RING = "0 0 0 2px var(--bg), 0 0 0 4px var(--lime)";

/**
 * `onTab` switches tabs in place (the Dashboard); without it the tabs are links back to it.
 * `inAccount` marks the avatar while on Settings or Account.
 */
export default function AppHeader({
  account,
  current = null,
  onTab,
  familyInviteCount,
  inAccount = false,
  home = "/dashboard",
  signOutTo = "/login",
  children,
}: {
  account: HeaderAccount;
  current?: Tab | null;
  onTab?: (tab: Tab) => void;
  familyInviteCount?: number;
  inAccount?: boolean;
  /** Where the logo goes (the landing page keeps you on it). */
  home?: string;
  /** Where Sign out lands. */
  signOutTo?: string;
  children?: ReactNode;
}) {
  const [signOutOpen, setSignOutOpen] = useState(false);
  const openFamily = onTab && (() => onTab("family"));
  const { invitations } = useFamilyInvitations(account.verified && familyInviteCount === undefined);
  const tab = ([t, text]: [Tab, string]) => {
    const props = {
      className: TAB,
      "aria-current": current === t ? ("page" as const) : undefined,
      style: { color: current === t ? "var(--ink)" : "var(--muted)" },
    };
    // One chip slides behind the labels (v9 §2): 360ms spring; reduced motion makes it jump.
    const label = (
      <>
        {current === t && (
          <motion.span
            layoutId="nav-chip"
            aria-hidden
            className="absolute inset-0 -z-10 rounded-full bg-tile-2"
            transition={{ duration: 0.36, ease: SPRING }}
          />
        )}
        {text}
      </>
    );
    return onTab ? (
      <button key={t} type="button" onClick={() => onTab(t)} {...props}>
        {label}
      </button>
    ) : (
      <Link key={t} href={tabHref(t)} {...props}>
        {label}
      </Link>
    );
  };
  return (
    <>
      <PaletteStyle value={account.palette} />
      {/* Sticky, and drawn under the notch in the installed app (padding takes the top inset). */}
      {/* Settings and Account (Settings.dc.html) draw a divider under it; the Dashboard doesn't. */}
      <header
        data-app-header
        className={`sticky top-0 z-50 -mt-[18px] flex flex-wrap items-center gap-x-6 gap-y-3 bg-bg pt-[calc(20px+env(safe-area-inset-top))] max-[559px]:gap-2 ${inAccount ? "border-b border-line pb-3.5" : "pb-2.5"}`}
      >
        <Link
          href={home}
          aria-label={home === "/dashboard" ? "SaveFirst, go to Dashboard" : "SaveFirst, go to the top"}
          className="flex min-w-max flex-[1_1_0] self-center text-ink hover:text-ink"
        >
          <Logo wordClassName="max-[559px]:hidden" />
        </Link>
        <nav
          aria-label="Main"
          className={`box-border flex h-[38px] flex-none gap-0.5 rounded-full border border-line p-[3px] max-[719.98px]:hidden ${inAccount ? "max-[899.98px]:order-3" : "max-[1119.98px]:order-3"}`}
        >
          {TABS.map(tab)}
        </nav>
        {/* The line break that puts the pills on their own row at mid widths. */}
        <span
          aria-hidden
          className={`order-2 hidden h-0 basis-full ${inAccount ? "min-[720px]:max-[899.98px]:block" : "min-[720px]:max-[1119.98px]:block"}`}
        />
        <div
          className={`flex min-w-max flex-[1_1_0] items-center justify-end gap-2 ${inAccount ? "max-[899.98px]:order-1" : "max-[1119.98px]:order-1"}`}
        >
          <ThemeToggle onChange={(theme) => void savePreferences(createClient(), { theme })} />
          {children}
          <AccountMenu
            account={account}
            inAccount={inAccount}
            inFamily={current === "family"}
            inPeople={current === "people"}
            familyInviteCount={familyInviteCount ?? invitations.length}
            onPeople={onTab && (() => onTab("people"))}
            onFamily={openFamily}
            onSignOut={() => setSignOutOpen(true)}
          />
        </div>
      </header>
      <SignOutDialog open={signOutOpen} onClose={() => setSignOutOpen(false)} to={signOutTo} />
      <FeedbackSheet email={account.email} />
    </>
  );
}

/** "Sign out?" confirm, shared by the account menu and the phone More page. */
export function SignOutDialog({ open, onClose, to = "/login" }: { open: boolean; onClose: () => void; to?: string }) {
  const signOut = async () => {
    await clearDeviceOnSignOut(createClient());
    await fetch("/auth/signout", { method: "POST" });
    window.location.href = to;
  };
  return (
    <>
      <Dialog
        open={open}
        onClose={onClose}
        eyebrow="SaveFirst"
        title="Sign out?"
        size="sm"
        submitLabel="Sign out"
        submitTone="ink"
        onSubmit={signOut}
        hint=""
      >
        <p className="m-0 font-serif text-[22px] leading-[1.3] text-pretty text-ink-2">
          You’ll need your email and password, or a sign-in link, to get back in. Everything you’ve logged stays saved.
        </p>
      </Dialog>
    </>
  );
}

/** Round avatar (photo or initials) opening the account menu. */
function AccountMenu({
  account,
  inAccount,
  inFamily,
  inPeople,
  familyInviteCount,
  onPeople,
  onFamily,
  onSignOut,
}: {
  account: HeaderAccount;
  inAccount: boolean;
  inFamily: boolean;
  inPeople: boolean;
  familyInviteCount: number;
  onPeople?: () => void;
  onFamily?: () => void;
  onSignOut: () => void;
}) {
  const [open, setOpen] = useState(false);
  const install = useInstall();
  const button = useRef<HTMLButtonElement>(null);
  const menu = useRef<HTMLDivElement>(null);
  const items = () => Array.from(menu.current?.querySelectorAll<HTMLElement>('[role="menuitem"]') ?? []);
  const close = (focusButton = true) => {
    setOpen(false);
    if (focusButton) button.current?.focus({ preventScroll: true });
  };

  useEffect(() => {
    if (open) items()[0]?.focus({ preventScroll: true });
  }, [open]);

  const onKey = (e: KeyboardEvent) => {
    const list = items(),
      i = list.indexOf(document.activeElement as HTMLElement);
    if (e.key === "Escape") {
      e.preventDefault();
      close();
    } else if (e.key === "Tab") close(false);
    else if (e.key === "ArrowDown" || e.key === "ArrowUp") {
      e.preventDefault();
      list[(i + (e.key === "ArrowDown" ? 1 : list.length - 1)) % list.length]?.focus();
    } else if (e.key === "Home" || e.key === "End") {
      e.preventDefault();
      list[e.key === "Home" ? 0 : list.length - 1]?.focus();
    }
  };

  const name = account.name || account.email.split("@")[0];
  return (
    <div className="relative">
      <button
        ref={button}
        type="button"
        onClick={() => setOpen(!open)}
        aria-label={
          familyInviteCount
            ? `Account menu, ${familyInviteCount} pending family invitations`
            : account.verified
              ? "Account menu"
              : "Account menu, email not verified"
        }
        aria-haspopup="menu"
        aria-expanded={open}
        className="relative flex h-[38px] w-[38px] cursor-pointer items-center justify-center rounded-full border border-line-2 bg-lime-soft p-0 after:absolute after:-inset-1 after:rounded-full after:content-[''] text-[13px] font-bold text-lime-text transition-shadow duration-200 hover:shadow-[0_0_0_2px_var(--bg),0_0_0_4px_var(--line-2)]"
        style={open || inAccount ? { boxShadow: RING } : undefined}
      >
        <Avatar url={account.avatarUrl} name={name} size={36} />
      </button>
      {!account.verified && (
        <span
          aria-hidden
          className="pointer-events-none absolute -top-0.5 -right-0.5 h-3 w-3 rounded-full border-2 border-bg bg-warn"
        />
      )}
      {familyInviteCount > 0 && (
        <span
          aria-hidden
          className="pointer-events-none absolute -top-1 -right-1 grid min-h-4 min-w-4 place-items-center rounded-full border border-bg bg-lime px-0.5 text-[10px] font-bold text-lime-ink"
        >
          {familyInviteCount}
        </span>
      )}
      {open && <div aria-hidden onClick={() => close(false)} className="fixed inset-0 z-[55]" />}
      <AnimatePresence>
        {open && (
          <motion.div
            key="menu"
            {...MENU}
            ref={menu}
            role="menu"
            aria-label="Account"
            onKeyDown={onKey}
            className="absolute top-12 right-0 z-[56] flex w-[min(260px,calc(100vw-32px))] flex-col rounded-2xl border border-line-2 bg-tile p-1.5 shadow-[0_8px_24px_rgba(0,0,0,.25)]"
          >
            <div className="mb-1 flex flex-col border-b border-line px-3 pt-3 pb-2.5">
              <span className="text-sm font-semibold">{name}</span>
              <span className="text-[13px] [overflow-wrap:anywhere] text-muted">{account.email}</span>
            </div>
            {!account.verified && (
              <Link
                role="menuitem"
                href="/settings/account"
                onClick={() => close(false)}
                className={`${ITEM} mb-1 bg-warn-soft font-semibold text-warn hover:bg-warn-soft hover:text-warn focus-visible:bg-warn-soft`}
              >
                <MailWarning size={15} className="flex-none" />
                Verify your email
              </Link>
            )}
            <Link role="menuitem" href="/settings/account" onClick={() => close(false)} className={ITEM}>
              <User size={15} className="flex-none" />
              Account profile
            </Link>
            <Link role="menuitem" href="/recap" onClick={() => close(false)} className={ITEM}>
              <CalendarRange size={15} className="flex-none" />
              Recaps
            </Link>
            {onPeople ? (
              <button
                type="button"
                role="menuitem"
                aria-current={inPeople ? "page" : undefined}
                onClick={() => {
                  close();
                  onPeople();
                }}
                className={ITEM}
              >
                <Users size={15} className="flex-none" aria-hidden />
                People
              </button>
            ) : (
              <Link
                role="menuitem"
                href="/people"
                aria-current={inPeople ? "page" : undefined}
                onClick={() => close(false)}
                className={ITEM}
              >
                <Users size={15} className="flex-none" aria-hidden />
                People
              </Link>
            )}
            {onFamily ? (
              <button
                type="button"
                role="menuitem"
                aria-current={inFamily ? "page" : undefined}
                onClick={() => {
                  close();
                  onFamily();
                }}
                className={ITEM}
              >
                <House size={15} className="flex-none" aria-hidden />
                Family
              </button>
            ) : (
              <Link
                role="menuitem"
                href="/family"
                aria-current={inFamily ? "page" : undefined}
                onClick={() => close(false)}
                className={ITEM}
              >
                <House size={15} className="flex-none" aria-hidden />
                Family
              </Link>
            )}
            <Link role="menuitem" href="/settings" onClick={() => close(false)} className={ITEM}>
              <SettingsIcon size={15} className="flex-none" />
              Settings
            </Link>
            <span aria-hidden className="mx-1.5 my-1 h-px bg-line" />
            <Link role="menuitem" href="/help" onClick={() => close(false)} className={ITEM}>
              <CircleHelp size={15} className="flex-none" />
              Help
            </Link>
            {/* FeedbackSheet opens on the hash; focus goes back to the avatar, then into the sheet. */}
            <a role="menuitem" href="#feedback" onClick={() => close()} className={ITEM}>
              <MessageSquareText size={15} className="flex-none" />
              Send feedback
            </a>
            <Link role="menuitem" href="/whats-new" onClick={() => close(false)} className={ITEM}>
              <Sparkles size={15} className="flex-none" />
              What’s new
            </Link>
            {install.kind && (
              <button
                type="button"
                role="menuitem"
                onClick={() => {
                  close(false);
                  reopenInstall();
                  // The card lives on Home.
                  if (window.location.pathname + window.location.search !== "/dashboard")
                    window.location.href = "/dashboard";
                }}
                className={ITEM}
              >
                <Download size={15} className="flex-none" />
                Install app
              </button>
            )}
            <span aria-hidden className="mx-1.5 my-1 h-px bg-line" />
            <button
              type="button"
              role="menuitem"
              onClick={() => {
                close(false);
                onSignOut();
              }}
              className={`${ITEM} text-ink-2`}
            >
              <LogOut size={15} className="flex-none" />
              Sign out
            </button>
            <div className="mt-1 flex gap-3.5 border-t border-line px-3 pt-2.5 pb-1.5 text-[12px] text-muted">
              <Link href="/privacy" onClick={() => close(false)} className="hover:text-ink">
                Privacy
              </Link>
              <Link href="/terms" onClick={() => close(false)} className="hover:text-ink">
                Terms
              </Link>
            </div>
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  );
}
