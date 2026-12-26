import { A11Y_INIT_SCRIPT } from "@/lib/a11y";
import { IOS_NO_FOCUS_ZOOM_SCRIPT, THEME_EVENT, THEME_INIT_SCRIPT } from "@/lib/theme";

export const dynamic = "force-static";

// Paint the launch frame while the installed app waits for streamed dashboard HTML.
const dashboardLaunch = `(() => {
  if (location.pathname !== '/dashboard' || document.readyState === 'complete' ||
      !(matchMedia('(display-mode: standalone)').matches || navigator.standalone)) return;
  const root = document.documentElement;
  root.setAttribute('data-dashboard-launch', '');
  const finish = () => {
    root.removeAttribute('data-dashboard-launch');
    observer.disconnect();
  };
  const checkDashboard = () => {
    if (document.querySelector('[data-dashboard-ready]:not([hidden] *)')) finish();
    else if (document.querySelector('[data-dashboard-loading]')) {
      observer.disconnect();
      requestAnimationFrame(() => requestAnimationFrame(finish));
    }
  };
  const observer = new MutationObserver(checkDashboard);
  observer.observe(root, { childList: true, subtree: true });
  addEventListener('load', finish, { once: true });
  checkDashboard();
})();`;

const startup = `(() => {
  ${THEME_INIT_SCRIPT}
  window.dispatchEvent(new Event(${JSON.stringify(THEME_EVENT)}));
  ${A11Y_INIT_SCRIPT}
  ${IOS_NO_FOCUS_ZOOM_SCRIPT}
  ${dashboardLaunch}
})();`;

export function GET() {
  return new Response(startup, { headers: { "Content-Type": "application/javascript; charset=utf-8" } });
}
