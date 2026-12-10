import { renderDashboard, type DashboardPageProps } from "../dashboard/render";

// People (handoff v8 §2): its own page on every screen size, reached from the Dashboard's People
// tile and the account menu. ?p=<id or name> opens a person.
export default function PeoplePage(props: DashboardPageProps) {
  return renderDashboard(props, "people");
}
