import type { Metadata } from "next";
import { connection } from "next/server";
import { SiteNav } from "@/components/SiteNav";
import { demoScenariosEnabled } from "@/server/config";
import "./globals.css";

export const metadata: Metadata = {
  title: "Commission Quote",
};

export default async function RootLayout({ children }: LayoutProps<"/">) {
  // The Scenarios link depends on a runtime flag, so render per request rather than
  // baking in whatever the env was at build time. This makes every route dynamic.
  await connection();
  const showScenarios = demoScenariosEnabled();

  return (
    <html lang="en-AU">
      <body>
        <SiteNav showScenarios={showScenarios} />
        {children}
      </body>
    </html>
  );
}
