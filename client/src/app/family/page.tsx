import { renderDashboard, type DashboardPageProps } from "../dashboard/render";

export default function FamilyPage(props: DashboardPageProps) {
  return renderDashboard(props, "family");
}
