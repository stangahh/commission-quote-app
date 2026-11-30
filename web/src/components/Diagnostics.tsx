import type { RequestDiagnostics } from "@/lib/quote-client";
import { CopyButton } from "./CopyButton";
import styles from "./Diagnostics.module.css";

export function Diagnostics({ requestId, attempts }: RequestDiagnostics) {
  return (
    <p className={styles.diagnostics} data-testid="diagnostics">
      <span className={styles.diagnosticsLabel}>Request details:</span>{" "}
      <span>
        Reference:{" "}
        {requestId ? (
          <>
            <code>{requestId}</code> <CopyButton text={requestId} label="reference ID" />
          </>
        ) : (
          "none returned"
        )}
      </span>
      <span aria-hidden="true"> · </span>
      <span>Vendor attempts: {attempts ?? "not reported"}</span>
    </p>
  );
}
