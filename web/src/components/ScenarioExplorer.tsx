"use client";

import { useState, type ChangeEvent } from "react";
import type { RequestDiagnostics } from "@/lib/quote-client";
import { Diagnostics } from "./Diagnostics";
import { QuoteForm } from "./QuoteForm";
import {
  DEFAULT_SCENARIO_ID,
  findScenario,
  SCENARIO_CATALOGUE,
  type ScenarioEntry,
} from "./scenario-catalogue";
import styles from "./ScenarioExplorer.module.css";

const ROWS: { label: string; matches: (entry: ScenarioEntry) => boolean }[] = [
  { label: "Success", matches: (e) => e.kind === "vendor" && !e.vendorScenario },
  { label: "Vendor", matches: (e) => e.kind === "vendor" && Boolean(e.vendorScenario) },
  {
    label: "Validation",
    matches: (e) => e.kind === "client-validation" || e.kind === "server-validation",
  },
  { label: "Simulated", matches: (e) => e.kind === "browser-simulated" },
];

type Props = {
  /** From ?scenario= so a scenario can be linked to directly. Unknown ids fall back to the default. */
  initialScenarioId?: string;
};

export function ScenarioExplorer({ initialScenarioId }: Props) {
  // `run` counts chip presses. The form is keyed by id and run, so every press starts a fresh
  // form (aborting any request in flight), and only a press (run > 0) submits it. The first
  // render, including a ?scenario= deep link, shows the prefilled form idle.
  const [choice, setChoice] = useState(() => ({
    id: findScenario(initialScenarioId)?.id ?? DEFAULT_SCENARIO_ID,
    run: 0,
  }));
  const [diagnostics, setDiagnostics] = useState<RequestDiagnostics | null>(null);
  const selected = findScenario(choice.id)!;

  function run(id: string) {
    setChoice((current) => ({ id, run: current.run + 1 }));
    setDiagnostics(null);
    // Keep the URL shareable without a navigation (Next.js syncs with the History API).
    window.history.replaceState(null, "", `?scenario=${encodeURIComponent(id)}`);
  }

  function handleChange(event: ChangeEvent<HTMLInputElement>) {
    run(event.target.value);
  }

  return (
    <div className={styles.layout}>
      <fieldset className={styles.picker}>
        <legend className={styles.legend}>Scenario</legend>
        {ROWS.map((row) => (
          <fieldset key={row.label} className={styles.row}>
            <legend className={styles.rowLegend}>{row.label}</legend>
            <div className={styles.chips}>
              {SCENARIO_CATALOGUE.filter(row.matches).map((entry) => (
                <label key={entry.id} className={styles.chip}>
                  <input
                    type="radio"
                    name="scenario"
                    value={entry.id}
                    checked={entry.id === selected.id}
                    onChange={handleChange}
                    // React doesn't fire onChange when the value is unchanged, so pressing the
                    // selected chip re-runs it here; any other press is handled by onChange.
                    onClick={() => {
                      if (entry.id === selected.id) run(entry.id);
                    }}
                    aria-label={entry.label}
                    className={styles.chipInput}
                  />
                  {entry.chip}
                </label>
              ))}
            </div>
          </fieldset>
        ))}
      </fieldset>

      <section aria-label="Selected scenario" className={styles.scenario}>
        {/* The form is exactly what the Get a quote page shows. The scenario's prose and the
            request details sit below it, so the form reads as the real experience. */}
        <QuoteForm
          key={`${selected.id}:${choice.run}`}
          scenario={selected.vendorScenario}
          skipClientValidation={selected.skipClientValidation}
          fetchImpl={selected.fetchImpl}
          initialValues={selected.initialValues}
          onDiagnostics={setDiagnostics}
          autoSubmit={choice.run > 0}
        />

        <div className={styles.details} data-testid="scenario-details">
          <h2 className={styles.heading} data-testid="scenario-title">
            {selected.label}
          </h2>
          <dl className={styles.prose}>
            <div>
              <dt>What happens</dt>
              <dd>{selected.description}</dd>
            </div>
            <div>
              <dt>Expected outcome</dt>
              <dd data-testid="expected-outcome">{selected.expected}</dd>
            </div>
          </dl>
          {diagnostics && <Diagnostics {...diagnostics} />}
        </div>
      </section>
    </div>
  );
}
