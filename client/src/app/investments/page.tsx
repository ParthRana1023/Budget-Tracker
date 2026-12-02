import { renderDashboard, type DashboardPageProps } from "../dashboard/render";

// Investments (handoff v5 §5): its own page on every screen size, reached from the Dashboard card,
// More and Goals.
export default function InvestmentsPage(props: DashboardPageProps) {
  return renderDashboard(props, "investments");
}
