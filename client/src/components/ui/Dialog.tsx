"use client";

import {
  useEffect,
  useId,
  useLayoutEffect,
  useRef,
  useState,
  type FormEvent,
  type PointerEvent,
  type ReactNode,
} from "react";
import { createPortal } from "react-dom";
import { clsx } from "clsx";
import { Check, CircleAlert, X } from "lucide-react";
import Button from "./Button";
import { useModalBehavior, useScrimClose } from "./useModalBehavior";
import { useKeyboardInset } from "./useKeyboardInset";
import { reducedMotion } from "@/lib/a11y";
import { EASE_OUT } from "@/lib/motion";

const WIDTHS = {
  sm: "max-w-[440px]",
  md: "max-w-[540px]",
  lg: "max-w-[620px]",
  // What if (v12): 1040px up to 780px tall; a full-height sheet on phones. Its body lays itself out.
  xl: "max-w-[1040px] min-[641px]:h-[min(780px,calc(100vh-48px))] max-[640px]:h-[calc(100dvh-env(safe-area-inset-top)-12px)]",
} as const;
/** Dragging the sheet down further than this closes it (design handoff v3, Mobile). */
const DRAG_CLOSE_PX = 110;
const CLOSE_MAIN = "cubic-bezier(.4,0,1,1)";
const phone = () => window.matchMedia("(max-width: 640px)").matches;
// The Log expense sheet swaps for Record income (and back) in place: the next one skips its entrance.
let mainGhost: HTMLElement | null = null;
let mainGoneAt = -Infinity;

/**
 * Most dialogs close by unmounting. To still animate the close (v9 §2), a static, inert copy of the
 * popup stays on screen while it fades out and drops back, then goes.
 */
function leaveGhost(root: HTMLElement, main: boolean) {
  if (reducedMotion()) return;
  const ghost = root.cloneNode(true) as HTMLElement;
  ghost.inert = true;
  ghost.setAttribute("aria-hidden", "true");
  ghost.style.pointerEvents = "none";
  // No duplicate ids (or roles to find) while the real page carries on underneath.
  for (const el of [ghost, ...ghost.querySelectorAll("[id], [role]")]) {
    el.removeAttribute("id");
    el.removeAttribute("role");
  }
  document.body.append(ghost);
  const ms = main ? 220 : 180;
  const easing = main ? CLOSE_MAIN : "ease-in";
  const to = main ? (phone() ? "translateY(105%)" : "translateY(28px) scale(.94)") : "translateY(12px) scale(.95)";
  (ghost.firstElementChild as HTMLElement | null)?.animate(
    { transform: to },
    { duration: ms, easing, fill: "forwards" },
  );
  ghost.animate({ opacity: [1, 0] }, { duration: ms, easing, fill: "forwards" }).finished.then(
    () => ghost.remove(),
    () => ghost.remove(),
  );
  if (main) {
    mainGhost = ghost;
    mainGoneAt = performance.now();
  }
}

export type DialogProps = {
  open: boolean;
  /** Called to close: Esc, the X, Cancel, a click outside (after "Discard?" when dirty). */
  onClose: () => void;
  eyebrow: string;
  title: ReactNode;
  /** A line under the title. */
  lede?: string;
  /** A button beside the X, e.g. Reset. */
  headerAction?: ReactNode;
  /** sm 440px (confirms), md 540px (default), lg 620px (Log expense, Bonus split, Categories), xl 1040px (What if). */
  size?: keyof typeof WIDTHS;
  /** Half-filled form: closing asks "Discard what you've entered?" first. */
  dirty?: boolean;
  /** Inline save error shown above the actions, e.g. "Couldn't save. …". */
  error?: string | null;
  onSubmit?: (e: FormEvent<HTMLFormElement>) => void;
  submitLabel?: string;
  submitTone?: "primary" | "danger" | "ink";
  busy?: boolean;
  /** The save button is off (e.g. a cash amount with decimals). */
  disabled?: boolean;
  showCancel?: boolean;
  /** A named second button (e.g. "Not now") that stays beside the primary on phones too. */
  cancelLabel?: string;
  /** What the second button does, when it isn't closing (e.g. Back to the last step). */
  onCancel?: () => void;
  /** Footer hint on wide screens. */
  hint?: string;
  /** Bottom sheet only: replaces the eyebrow and title (kept for screen readers), e.g. Expense | Income. */
  sheetHeader?: ReactNode;
  /** The Log expense / Record income sheet: its own, stronger entrance and exit (v9 §2). */
  main?: boolean;
  children: ReactNode;
};

/**
 * Popup shell from the handoff: centred dialog, bottom sheet under 640px. The sheet has a
 * drag handle (drag down to close), a full-width save button and no Cancel, and sits above
 * the on-screen keyboard. The whole popup is a <form>, so Enter saves.
 */
export default function Dialog({
  open,
  onClose,
  eyebrow,
  title,
  lede,
  headerAction,
  size = "md",
  dirty = false,
  error,
  onSubmit,
  submitLabel = "Save",
  submitTone = "primary",
  busy = false,
  disabled = false,
  showCancel = true,
  cancelLabel,
  onCancel,
  hint = "Enter to save · Esc to close",
  sheetHeader,
  main = false,
  children,
}: DialogProps) {
  const titleId = useId();
  const [discard, setDiscard] = useState(false);
  const requestClose = () => (dirty && !discard ? setDiscard(true) : onClose());
  const { ref, mounted, shown } = useModalBehavior<HTMLFormElement>(open, requestClose);
  const root = useRef<HTMLDivElement>(null);
  const body = useRef<HTMLDivElement>(null);
  const shownNow = useRef(false);
  shownNow.current = shown;
  // Entering and leaving use different positions; `entered` tells them apart while hidden.
  const [entered, setEntered] = useState(false);
  const [instant] = useState(() => main && typeof window !== "undefined" && performance.now() - mainGoneAt < 120);

  useLayoutEffect(() => {
    if (!mounted) return setEntered(false);
    const node = root.current;
    if (instant) mainGhost?.remove();
    return () => {
      if (node && shownNow.current) leaveGhost(node, main);
    };
  }, [mounted, main, instant]);

  // Field groups cascade in behind the panel (v9 §2): 320ms, 70ms then 28ms apart, max 10.
  useEffect(() => {
    if (!shown) return;
    setEntered(true);
    if (instant || !body.current) return;
    const reduce = reducedMotion();
    [...body.current.children].slice(0, 10).forEach((el, i) =>
      el.animate(reduce ? { opacity: [0, 1] } : { opacity: [0, 1], transform: ["translateY(10px)", "none"] }, {
        duration: 320,
        easing: `cubic-bezier(${EASE_OUT.join(",")})`,
        delay: 70 + i * 28,
        fill: "backwards",
      }),
    );
  }, [shown, instant]);
  const scrim = useScrimClose(requestClose);
  const keyboard = useKeyboardInset();
  const [dragY, setDragY] = useState<number | null>(null);
  const dragFrom = useRef<number | null>(null);
  // The live distance: pointerup can arrive before the last move has re-rendered.
  const dragDist = useRef(0);

  useEffect(() => {
    if (!open) setDiscard(false);
  }, [open]);

  if (!mounted) return null;

  const submit = (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    if (!busy) onSubmit?.(e);
  };
  const endDrag = () => {
    const y = dragDist.current;
    dragFrom.current = null;
    dragDist.current = 0;
    setDragY(null);
    if (y > DRAG_CLOSE_PX) requestClose();
  };

  return createPortal(
    <div
      ref={root}
      {...scrim}
      className={clsx(
        "fixed inset-0 z-60 flex items-center justify-center bg-scrim p-6 transition-opacity max-[640px]:items-end max-[640px]:p-0",
        // v9 §2: the backdrop fades in over 200ms and out over 180ms (220ms both ways for the main sheet).
        shown ? "opacity-100" : "opacity-0",
        main ? "duration-[220ms]" : shown ? "duration-200" : "duration-[180ms]",
        instant && "transition-none",
      )}
      style={keyboard ? { paddingBottom: keyboard } : undefined}
    >
      <form
        ref={ref}
        onSubmit={submit}
        onInput={() => setDiscard(false)}
        noValidate
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        className={clsx(
          "flex max-h-[calc(100vh-48px)] w-full flex-col overflow-hidden rounded-[22px] border border-line-2 bg-tile shadow-[0_40px_100px_-30px_rgba(0,0,0,.7)] max-[640px]:max-h-[calc(100dvh-env(safe-area-inset-top)-12px)] max-[640px]:rounded-b-none",
          // v9 §2. Dialogs: in with a 340ms spring from 16px at .93 (70px on the phone sheet), out in
          // 180ms to 12px at .95. The main sheet: in from 28px at .94 with a 420ms spring (from fully
          // off-screen over 480ms on phones), out over 220ms back to where it came from.
          dragY === null &&
            !instant &&
            (shown
              ? main
                ? "transition-transform duration-[420ms] ease-spring max-[640px]:duration-[480ms] max-[640px]:ease-[cubic-bezier(.16,1,.3,1)]"
                : "transition-transform duration-[340ms] ease-spring"
              : main
                ? "transition-transform duration-[220ms] ease-[cubic-bezier(.4,0,1,1)]"
                : "transition-transform duration-[180ms] ease-in"),
          WIDTHS[size],
          !shown &&
            (main
              ? "translate-y-[28px] scale-[.94] max-[640px]:translate-y-[105%] max-[640px]:scale-100"
              : entered
                ? "translate-y-3 scale-[.95]"
                : "translate-y-4 scale-[.93] max-[640px]:translate-y-[70px] max-[640px]:scale-100"),
        )}
        style={{
          ...(dragY ? { transform: `translateY(${dragY}px)` } : null),
          ...(keyboard ? { maxHeight: `calc(100dvh - ${keyboard}px - env(safe-area-inset-top) - 8px)` } : null),
        }}
      >
        <div
          aria-hidden
          onPointerDown={(e: PointerEvent<HTMLDivElement>) => {
            dragFrom.current = e.clientY;
            dragDist.current = 0;
            e.currentTarget.setPointerCapture?.(e.pointerId);
            setDragY(0);
          }}
          onPointerMove={(e) => {
            if (dragFrom.current === null) return;
            dragDist.current = Math.max(0, e.clientY - dragFrom.current);
            setDragY(dragDist.current);
          }}
          onPointerUp={endDrag}
          onPointerCancel={endDrag}
          className="hidden h-[26px] flex-none cursor-grab touch-none items-center justify-center max-[640px]:flex"
        >
          <span className="h-[5px] w-10 rounded-full bg-line-2" />
        </div>
        <div className="flex items-start gap-3 border-b border-line pt-5 pr-[22px] pb-4 pl-[26px] max-[640px]:pt-1.5 max-[640px]:pr-4 max-[640px]:pb-3.5 max-[640px]:pl-[18px]">
          {sheetHeader && <div className="hidden min-w-0 flex-1 max-[640px]:flex">{sheetHeader}</div>}
          <div className={clsx("flex min-w-0 flex-1 flex-col gap-1.5", sheetHeader && "max-[640px]:sr-only")}>
            <span className="eyebrow">{eyebrow}</span>
            <h2 id={titleId} className="m-0 font-serif text-[34px] leading-none font-normal">
              {title}
            </h2>
            {lede && <p className="m-0 mt-1 text-sm text-pretty text-ink-2">{lede}</p>}
          </div>
          {headerAction}
          <button
            type="button"
            onClick={requestClose}
            aria-label="Close"
            className="relative flex h-[38px] w-[38px] flex-none cursor-pointer items-center justify-center rounded-full border border-line bg-transparent text-ink-2 transition-[color,transform] duration-[250ms] after:absolute after:-inset-1 after:rounded-full after:content-[''] hover:rotate-90 hover:text-ink"
          >
            <X size={16} />
          </button>
        </div>

        <div
          ref={body}
          className={clsx(
            "flex min-h-0 flex-1 flex-col overflow-x-hidden *:shrink-0 overflow-y-auto overscroll-contain",
            size !== "xl" &&
              "gap-6 px-[26px] pt-[22px] pb-6 max-[640px]:gap-5 max-[640px]:px-[18px] max-[640px]:pt-[18px] max-[640px]:pb-5",
          )}
        >
          {children}
        </div>

        <div
          className="flex flex-wrap items-center gap-2.5 border-t border-line pt-3.5 pr-[22px] pb-[calc(14px+env(safe-area-inset-bottom))] pl-[26px] max-[640px]:px-4 max-[640px]:pt-3 max-[640px]:pb-[calc(12px+env(safe-area-inset-bottom))]"
          style={keyboard ? { paddingBottom: 12 } : undefined}
        >
          {error && (
            <span role="alert" className="flex basis-full items-center gap-2 text-[13px] font-semibold text-danger">
              <CircleAlert size={14} className="flex-none" />
              {error}
            </span>
          )}
          {discard && (
            <div
              role="alertdialog"
              aria-label="Discard changes"
              className="flex basis-full flex-wrap items-center gap-x-3 gap-y-2 rounded-xl bg-warn-soft px-3.5 py-2.5 text-sm"
            >
              <span className="min-w-0 flex-auto font-semibold text-warn">Discard what you’ve entered?</span>
              <div className="ml-auto flex shrink-0 items-center gap-2">
                <Button variant="ghost" size="sm" className="px-3" onClick={() => setDiscard(false)}>
                  Keep editing
                </Button>
                <Button variant="ink" size="sm" onClick={onClose}>
                  Discard
                </Button>
              </div>
            </div>
          )}
          {/* No hint: just a spacer that pushes the buttons right, so a long label fits on one row. */}
          <span
            className={clsx(
              hint ? "flex-[1_1_120px]" : "flex-1",
              size === "xl"
                ? "text-[13px] text-pretty text-ink-2 max-[640px]:basis-full"
                : "text-xs text-muted max-[640px]:hidden",
            )}
          >
            {hint}
          </span>
          {showCancel && (
            <Button
              size="xl"
              className={clsx(
                "border-line-2 px-5 text-sm",
                cancelLabel ? "max-[640px]:h-12 max-[640px]:flex-[1_1_0]" : "max-[640px]:hidden",
              )}
              onClick={onCancel ?? requestClose}
            >
              {cancelLabel ?? "Cancel"}
            </Button>
          )}
          <Button
            type="submit"
            variant={submitTone}
            size="xl"
            disabled={busy || disabled}
            aria-busy={busy}
            className={clsx(
              "min-w-40",
              cancelLabel && showCancel
                ? "max-[640px]:h-12 max-[640px]:min-w-0 max-[640px]:flex-[1_1_0]"
                : "max-[640px]:h-[52px] max-[640px]:flex-[1_1_100%]",
            )}
          >
            {busy ? (
              <span
                aria-hidden
                className="h-4 w-4 animate-spin rounded-full border-2 border-current border-r-transparent"
              />
            ) : (
              <Check size={16} className="flex-none" />
            )}
            {submitLabel}
          </Button>
        </div>
      </form>
    </div>,
    document.body,
  );
}
