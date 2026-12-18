import { redirect } from "next/navigation";

export default function LaunchPage() {
  // Existing installs can keep the old start URL. Let the Dashboard own the loading screen.
  redirect("/dashboard");
}
