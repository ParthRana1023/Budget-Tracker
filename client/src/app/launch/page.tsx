import DashboardLoading from "../dashboard/loading";

// The installed app opens here (manifest start_url). The service worker serves this page from its
// cache, so the loading screen paints at once instead of a blank screen while /dashboard renders on
// the server; then it hands over to /dashboard, which keeps this screen up until its own arrives.
// Holds no account data, so caching it is safe on a shared device.
export const dynamic = "force-static";

// After one frame, so the loading screen is painted before the browser starts the next page.
const GO = `requestAnimationFrame(function(){setTimeout(function(){location.replace("/dashboard")},0)})`;

export default function LaunchPage() {
  return (
    <>
      <DashboardLoading />
      <script dangerouslySetInnerHTML={{ __html: GO }} />
    </>
  );
}
