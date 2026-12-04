import { renderDashboard, type DashboardPageProps } from "../dashboard/render";

// Trips (handoff v6 §7): its own page on every screen size, reached from the Dashboard tile, the
// account menu, More and a goal's ⋯ menu.
export default function TripsPage(props: DashboardPageProps) {
  return renderDashboard(props, "trips");
}
