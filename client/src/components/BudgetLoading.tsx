import Logo from "./Logo";

export default function BudgetLoading() {
  return (
    <div className="flex w-full max-w-[360px] flex-col items-center gap-5 px-6 text-center">
      <Logo />
      <p className="m-0 font-serif text-[clamp(36px,8vw,48px)] leading-none">
        Loading your <em className="text-lime-text">budget</em>
      </p>
      <div aria-hidden className="sf-budget-loading-bar flex h-3.5 w-full max-w-[220px] gap-[3px] overflow-hidden">
        <span className="rounded-md bg-(--savings)" />
        <span className="rounded-md bg-(--investment-chart)" />
        <span className="rounded-md bg-(--bills)" />
        <span
          className="rounded-md"
          style={{ background: "linear-gradient(to right, var(--spent) 75%, var(--debt) 75%)" }}
        />
        <span className="rounded-md bg-(--available)" />
      </div>
    </div>
  );
}
