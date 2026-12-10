import { renderDashboard, type DashboardPageProps } from "../dashboard/render";

// Reports (handoff v9 §1.1): one of the shell's five views. /dashboard?view=reports, its old
// address, still opens it.
export default function ReportsPage(props: DashboardPageProps) {
  return renderDashboard(props, "reports");
}
