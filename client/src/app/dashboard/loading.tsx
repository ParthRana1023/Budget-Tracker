import BudgetLoading from "@/components/BudgetLoading";

export default function DashboardLoading() {
  return (
    <main data-dashboard-loading role="status" className="grid min-h-svh w-full place-items-center bg-bg">
      <BudgetLoading />
    </main>
  );
}
