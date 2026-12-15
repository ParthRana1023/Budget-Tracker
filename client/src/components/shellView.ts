// Which view /dashboard?view=… opens: the old Reports address, and the taps on the v12 pushes
// (Spending pace → Budgets, Price went up → Bills). Plain module, so the server page can use it.

export type ParamView = "dashboard" | "reports" | "budgets" | "bills";

export function viewParam(view: string | string[] | null | undefined): ParamView {
  return view === "reports" || view === "budgets" || view === "bills" ? view : "dashboard";
}
