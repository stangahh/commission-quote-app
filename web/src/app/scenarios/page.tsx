import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { connection } from "next/server";
import { ScenarioExplorer } from "@/components/ScenarioExplorer";
import { demoScenariosEnabled } from "@/server/config";

export const metadata: Metadata = {
  title: "Scenarios · Commission Quote",
};

export default async function ScenariosPage({ searchParams }: PageProps<"/scenarios">) {
  // Wait for a real request so the flag is read from the runtime env, not baked in at build.
  await connection();
  if (!demoScenariosEnabled()) notFound();

  const { scenario } = await searchParams;

  return (
    <main className="wide">
      <h1>Scenarios</h1>
      <div className="intro">
        <p>
          Every success and failure the quote form can show, each one deterministic. Pick a scenario,
          then generate a quote; the request details under the result show the reference id and how
          many times our server called the vendor.
        </p>
        <p>
          Vendor scenarios go through the real stack: the browser sends an <code>x-mock-scenario</code>{" "}
          header to our Next.js route, which forwards it to vendor-edge, which either answers as
          asked or proxies to the Specmatic mock of the vendor contract. Validation scenarios use the
          form and the route&apos;s own checks. The last few can&apos;t be triggered through the stack
          on demand, so they are simulated in the browser and labelled that way.
        </p>
      </div>
      <ScenarioExplorer initialScenarioId={typeof scenario === "string" ? scenario : undefined} />
    </main>
  );
}
