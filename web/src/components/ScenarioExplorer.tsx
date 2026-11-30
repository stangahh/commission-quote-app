"use client";

import { useState, type ChangeEvent } from "react";
import { QuoteForm } from "./QuoteForm";
import {
  DEFAULT_SCENARIO_ID,
  findScenario,
  SCENARIO_CATALOGUE,
  SCENARIO_KIND_LABELS,
  type ScenarioEntry,
  type ScenarioKind,
} from "./scenario-catalogue";
import styles from "./ScenarioExplorer.module.css";

const KINDS = Object.keys(SCENARIO_KIND_LABELS) as ScenarioKind[];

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
        {KINDS.map((kind) => (
          <fieldset key={kind} className={styles.group}>
            <legend className={styles.groupLegend}>{SCENARIO_KIND_LABELS[kind]}</legend>
            <ul className={styles.list}>
              {SCENARIO_CATALOGUE.filter((entry) => entry.kind === kind).map((entry) => (
                <ScenarioOption
                  key={entry.id}
                  entry={entry}
                  checked={entry.id === selected.id}
                  onChange={handleChange}
                />
              ))}
            </ul>
          </fieldset>
        ))}
      </fieldset>

      <section className={styles.panel} aria-label="Selected scenario">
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
        {/* Keyed by id so switching scenario starts a fresh form (and aborts any request in flight). */}
        <QuoteForm
          key={selected.id}
          scenario={selected.vendorScenario}
          skipClientValidation={selected.skipClientValidation}
          fetchImpl={selected.fetchImpl}
          initialValues={selected.initialValues}
          showDiagnostics
        />
      </section>
    </div>
  );
}

type OptionProps = {
  entry: ScenarioEntry;
  checked: boolean;
  onChange: (event: ChangeEvent<HTMLInputElement>) => void;
};

function ScenarioOption({ entry, checked, onChange }: OptionProps) {
  const inputId = `scenario-${entry.id}`;
  const descriptionId = `${inputId}-description`;
  return (
    <li className={checked ? `${styles.option} ${styles.checked}` : styles.option}>
      <input
        type="radio"
        id={inputId}
        name="scenario"
        value={entry.id}
        checked={checked}
        onChange={onChange}
        aria-describedby={descriptionId}
        className={styles.radio}
      />
      <div className={styles.optionText}>
        <label htmlFor={inputId} className={styles.optionLabel}>
          {entry.label}
        </label>
        <p id={descriptionId} className={styles.optionDescription}>
          {entry.description}
        </p>
      </div>
    </li>
  );
}
