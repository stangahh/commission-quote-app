"use client";

import { useState, type ChangeEvent } from "react";
import { QuoteForm } from "./QuoteForm";
import {
  DEFAULT_SCENARIO_ID,
  findScenario,
  SCENARIO_CATALOGUE,
  type ScenarioEntry,
} from "./scenario-catalogue";
import styles from "./ScenarioExplorer.module.css";

// Compact chip rows. Each chip is a real radio (keyboard and screen-reader friendly);
// its accessible name is the full label, its visible text the short chip.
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
  const [selectedId, setSelectedId] = useState(
    () => findScenario(initialScenarioId)?.id ?? DEFAULT_SCENARIO_ID,
  );
  const selected = findScenario(selectedId) ?? SCENARIO_CATALOGUE[0];

  function handleChange(event: ChangeEvent<HTMLInputElement>) {
    const id = event.target.value;
    setSelectedId(id);
    // Keep the URL shareable without a navigation (Next.js syncs with the History API).
    window.history.replaceState(null, "", `?scenario=${encodeURIComponent(id)}`);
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

      <section className={styles.panel} aria-label="Selected scenario">
        {/* Keyed by id so switching scenario starts a fresh form (and aborts any request in flight).
            The scenario's name and details sit in the outcome column, so expected and actual
            line up and the form starts high enough for its button to stay above the fold. */}
        <QuoteForm
          key={selected.id}
          scenario={selected.vendorScenario}
          skipClientValidation={selected.skipClientValidation}
          fetchImpl={selected.fetchImpl}
          initialValues={selected.initialValues}
          showDiagnostics
          outcomeHeader={
            <>
              <h2 className={styles.panelHeading}>{selected.label}</h2>
              <dl className={styles.details}>
                <div>
                  <dt>What happens</dt>
                  <dd>{selected.description}</dd>
                </div>
                <div>
                  <dt>Expected outcome</dt>
                  <dd data-testid="expected-outcome">{selected.expected}</dd>
                </div>
              </dl>
            </>
          }
        />
      </section>
    </div>
  );
}
