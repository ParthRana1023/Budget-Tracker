"use client";

// Settings › Data (design handoff v2): download everything as JSON, export entries as CSV or
// JSON, and import a CSV (handoff v5 §7, ImportDialog: check rows, then a Cards step).

import { useState } from "react";
import { Download, Upload } from "lucide-react";
import { createClient } from "@/utils/supabase/client";
import { myDataToCsv } from "@/lib/myDataCsv.mjs";
import { exportAllCsv, exportAllJson, exportMyData } from "@/lib/settings.mjs";
import { errorFields, reportClientError } from "@/lib/log.mjs";
import ImportDialog from "./ImportDialog";
import { useToast } from "../ui/Toast";
import type { Category, CreditCard } from "../dashboard/types";
import { BTN_LINE, Card, Row, SectionHead, download } from "./parts";

const FAILED = "Couldn’t reach SaveFirst. Check your connection and try again.";

/**
 * Account data as JSON, with selected account and budget sections available as a spreadsheet CSV
 * (lib/myDataCsv.mjs). JSON is shared with the Delete account card.
 */
export async function downloadAllData(kind: "json" | "csv" = "json"): Promise<boolean> {
  const { json, error } = await exportMyData(createClient());
  if (error) return false;
  if (kind === "csv") download("savefirst-my-data.csv", myDataToCsv(JSON.parse(json)), "text/csv");
  else download("savefirst-my-data.json", json, "application/json");
  return true;
}

export default function DataSection({
  categories,
  cards,
  onImported,
}: {
  categories: Category[];
  cards: CreditCard[];
  onImported: () => void;
}) {
  const toast = useToast();
  const [busy, setBusy] = useState<string | null>(null);
  const [exported, setExported] = useState<number | null>(null);
  const [importing, setImporting] = useState(false);

  const all = async (kind: "json" | "csv") => {
    setBusy(`all-${kind}`);
    const ok = await downloadAllData(kind);
    setBusy(null);
    if (!ok) {
      reportClientError("download_all_data_failed");
      toast(FAILED, { error: true });
    }
  };
  const entries = async (kind: "csv" | "json") => {
    setBusy(kind);
    const db = createClient();
    const r = kind === "csv" ? await exportAllCsv(db) : await exportAllJson(db);
    setBusy(null);
    if (r.error) {
      reportClientError("export_entries_failed", { kind, ...errorFields(r.error) });
      return toast(FAILED, { error: true });
    }
    download(
      `savefirst-entries.${kind}`,
      "csv" in r ? r.csv : r.json,
      kind === "csv" ? "text/csv" : "application/json",
    );
    setExported(r.count);
  };

  return (
    <>
      <SectionHead title="Data" lede="Take your data with you, or bring entries in." />
      <Card>
        <Row
          label="Download account data"
          help="JSON includes your budget, settings, bank drafts, sign-in history and privacy choices. CSV includes your profile, plan, categories, entries, recurring items, goals and preferences."
        >
          <div className="flex gap-2">
            <button
              type="button"
              onClick={() => all("json")}
              disabled={!!busy}
              className="flex h-[38px] cursor-pointer items-center gap-2 rounded-full border-0 bg-ink px-4 text-[13px] font-bold text-bg disabled:opacity-60"
            >
              <Download size={14} />
              {busy === "all-json" ? "Preparing…" : "JSON"}
            </button>
            <button type="button" onClick={() => all("csv")} disabled={!!busy} className={`${BTN_LINE} gap-2`}>
              <Download size={14} />
              {busy === "all-csv" ? "Preparing…" : "CSV for Excel"}
            </button>
          </div>
        </Row>
        <Row
          label="Export entries"
          help={
            exported === null
              ? "Every entry since you joined, as a file you can open in a spreadsheet."
              : `Exported just now · ${exported} ${exported === 1 ? "entry" : "entries"}`
          }
        >
          <div className="flex gap-2">
            <button type="button" onClick={() => entries("csv")} disabled={!!busy} className={BTN_LINE}>
              {busy === "csv" ? "Exporting…" : "CSV"}
            </button>
            <button type="button" onClick={() => entries("json")} disabled={!!busy} className={BTN_LINE}>
              {busy === "json" ? "Exporting…" : "JSON"}
            </button>
          </div>
        </Row>
        <Row
          label="Import"
          help="A CSV with date, amount, category, note, payment method and card columns. You’ll check the rows before anything is added."
        >
          <button type="button" onClick={() => setImporting(true)} disabled={!!busy} className={`${BTN_LINE} gap-2`}>
            <Upload size={14} />
            Import CSV
          </button>
        </Row>
      </Card>

      <ImportDialog
        open={importing}
        onClose={() => setImporting(false)}
        categories={categories}
        cards={cards}
        onImported={onImported}
      />
    </>
  );
}
