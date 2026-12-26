import type { Metadata, Viewport } from "next";

/** iPhone screens with launch images in public/splash: CSS width, height, pixel ratio. */
const SPLASH: Array<[number, number, number]> = [
  [440, 956, 3],
  [402, 874, 3],
  [420, 912, 3],
  [360, 780, 3],
  [430, 932, 3],
  [393, 852, 3],
  [428, 926, 3],
  [390, 844, 3],
  [375, 812, 3],
  [414, 896, 2],
  [375, 667, 2],
];
import localFont from "next/font/local";
import PwaRegister from "@/components/PwaRegister";
import ErrorReporter from "@/components/ErrorReporter";
import { ToastProvider } from "@/components/ui/Toast";
import MotionProvider from "@/components/ui/MotionProvider";
import Logo from "@/components/Logo";
import "./globals.css";

// Fonts ship with the app (./fonts, SIL OFL), so no request goes to Google at build or run time.
const hanken = localFont({
  src: "./fonts/HankenGrotesk-VF.woff2",
  weight: "100 900",
  variable: "--font-hanken",
  display: "swap",
});
const instrument = localFont({
  src: [
    { path: "./fonts/InstrumentSerif-Regular.woff2", weight: "400", style: "normal" },
    { path: "./fonts/InstrumentSerif-Italic.woff2", weight: "400", style: "italic" },
  ],
  variable: "--font-instrument",
  display: "swap",
  adjustFontFallback: "Times New Roman",
});

export const metadata: Metadata = {
  title: "SaveFirst - Personal Budget Tracker",
  description: "Budget by pay cycle, set a savings target, log expenses, and see what’s safe to spend until payday.",
  manifest: "/manifest.json",
  // Link previews (v11): absolute image URLs from APP_URL (Vercel's own address when unset), and
  // the large card on X; each site route's opengraph-image.tsx supplies the image.
  ...(process.env.APP_URL && { metadataBase: new URL(process.env.APP_URL) }),
  openGraph: { siteName: "SaveFirst", type: "website" },
  twitter: { card: "summary_large_image" },
  icons: {
    icon: [
      { url: "/favicon.ico", sizes: "any" },
      { url: "/icon.svg", type: "image/svg+xml" },
      { url: "/favicon-32x32.png", sizes: "32x32", type: "image/png" },
      { url: "/favicon-16x16.png", sizes: "16x16", type: "image/png" },
    ],
    apple: { url: "/apple-touch-icon.png", sizes: "180x180" },
  },
  appleWebApp: {
    capable: true,
    title: "SaveFirst",
    statusBarStyle: "black-translucent",
    // iOS launch images (design handoff v3, PWA 2l), one per screen size, dark and light.
    startupImage: SPLASH.flatMap(([w, h, dpr]) =>
      (["dark", "light"] as const).map((scheme) => ({
        url: `/splash/${scheme}-${w * dpr}x${h * dpr}.png`,
        media: `(device-width: ${w}px) and (device-height: ${h}px) and (-webkit-device-pixel-ratio: ${dpr}) and (orientation: portrait) and (prefers-color-scheme: ${scheme})`,
      })),
    ),
  },
};

// viewport-fit=cover lets the installed app draw under the notch; layouts pad with
// env(safe-area-inset-*). Pinch-zoom stays allowed (WCAG 1.4.4); on iOS, IOS_NO_FOCUS_ZOOM_SCRIPT
// adds maximum-scale=1, which stops zoom-on-focus but not pinch.
export const viewport: Viewport = {
  width: "device-width",
  initialScale: 1,
  viewportFit: "cover",
  themeColor: [
    { media: "(prefers-color-scheme: dark)", color: "#0b0b0c" },
    { media: "(prefers-color-scheme: light)", color: "#ecece6" },
  ],
};

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  return (
    <html lang="en" data-theme="dark" className={`${hanken.variable} ${instrument.variable}`} suppressHydrationWarning>
      <head>
        <script src="/startup.js" async blocking="render" fetchPriority="high" />
      </head>
      <body className="min-h-screen antialiased flex flex-col has-[.auth-layout]:min-h-svh">
        <div
          aria-hidden="true"
          className="sf-dashboard-launch pointer-events-none fixed inset-0 z-80 grid place-items-center bg-bg"
        >
          <div className="grid size-28 place-items-center rounded-[25px] border border-line bg-bg">
            <div className="flex flex-col items-center gap-[5px]">
              <span className="h-[11px] w-10 rounded-full bg-lime" />
              <span className="h-[17px] w-[58px] rounded-full bg-ink" />
              <span className="h-[17px] w-[58px] rounded-full bg-ink/45" />
            </div>
          </div>
          <div className="absolute bottom-[max(8%,env(safe-area-inset-bottom))] [&_svg]:hidden">
            <Logo />
          </div>
        </div>
        <ErrorReporter />
        <MotionProvider>
          <ToastProvider>
            <PwaRegister />
            {children}
          </ToastProvider>
        </MotionProvider>
      </body>
    </html>
  );
}
