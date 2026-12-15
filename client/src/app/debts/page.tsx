import { renderDashboard, type DashboardPageProps } from "../dashboard/render";

// Debts (handoff v12): loans, a loan's detail and the payoff planner, inside the app shell. A pill
// in the desktop nav; on phones from More. ?loan=<id> opens a loan, ?dv=planner the planner.
export default function DebtsPage(props: DashboardPageProps) {
  return renderDashboard(props, "debts");
}
