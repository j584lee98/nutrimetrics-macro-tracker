"use client";

import { useState } from "react";
import { requestJson } from "@/lib/client-request";

export function ExportData() {
  const [pending, setPending] = useState(false);
  const [error, setError] = useState("");

  async function download() {
    setPending(true);
    setError("");
    try {
      const data = await requestJson("/api/account/export");
      const url = URL.createObjectURL(new Blob([JSON.stringify(data, null, 2)], { type: "application/json" }));
      const link = document.createElement("a");
      link.href = url;
      link.download = "nutrimetrics-export.json";
      document.body.appendChild(link);
      link.click();
      link.remove();
      URL.revokeObjectURL(url);
    } catch (cause) {
      console.error("Could not export account data", cause);
      setError(cause instanceof Error ? cause.message : "Could not export your data. Please try again.");
    } finally {
      setPending(false);
    }
  }

  return <section className="search-panel account-data" aria-labelledby="export-data-heading">
    <p className="eyebrow">ACCOUNT</p>
    <h2 id="export-data-heading">Export your data.</h2>
    <p className="auth-description">Download your profile, preferences, foods, meals, plans, and food log as JSON. Keep the file private.</p>
    <button className="button button-secondary" type="button" onClick={download} disabled={pending}>
      {pending ? "Preparing export..." : "Download JSON"}
    </button>
    {error && <p className="form-error search-message" role="alert">{error}</p>}
  </section>;
}
