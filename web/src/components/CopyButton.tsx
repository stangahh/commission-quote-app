"use client";

import { useEffect, useRef, useState } from "react";
import styles from "./CopyButton.module.css";

type Props = {
  /** What gets copied. */
  text: string;
  /** What it is, in a few words: "quote ID" gives "Copy quote ID" to screen readers. */
  label: string;
};

type State = "idle" | "copied" | "failed";

const RESET_AFTER_MS = 2000;

/** A small "Copy" button that puts `text` on the clipboard and confirms it. */
export function CopyButton({ text, label }: Props) {
  const [state, setState] = useState<State>("idle");
  const timer = useRef<ReturnType<typeof setTimeout>>(undefined);

  useEffect(() => () => clearTimeout(timer.current), []);

  async function copy() {
    try {
      await navigator.clipboard.writeText(text);
      setState("copied");
    } catch {
      // No clipboard access (an insecure origin, or permission denied).
      setState("failed");
    }
    clearTimeout(timer.current);
    timer.current = setTimeout(() => setState("idle"), RESET_AFTER_MS);
  }

  const visible = { idle: "Copy", copied: "Copied", failed: "Couldn't copy" }[state];
  const announcement = { idle: "", copied: `${label} copied`, failed: `Couldn't copy ${label}` }[state];

  return (
    <>
      <button
        type="button"
        className={state === "failed" ? `${styles.button} ${styles.failed}` : styles.button}
        onClick={copy}
        aria-label={`Copy ${label}`}
      >
        {visible}
      </button>
      {/* A separate live region: a changing label on a focused button isn't reliably announced. */}
      <span role="status" className={styles.announce}>
        {announcement}
      </span>
    </>
  );
}
