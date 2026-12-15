import { renderDashboard, type DashboardPageProps } from "../dashboard/render";

// Net worth (handoff v12): inside the app shell, opened from its Home tile and from More; no nav
// pill. ?m=YYYY-MM picks a month.
export default function NetWorthPage(props: DashboardPageProps) {
  return renderDashboard(props, "networth");
}
