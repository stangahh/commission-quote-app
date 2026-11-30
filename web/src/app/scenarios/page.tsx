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
      <ScenarioExplorer initialScenarioId={typeof scenario === "string" ? scenario : undefined} />
    </main>
  );
}
