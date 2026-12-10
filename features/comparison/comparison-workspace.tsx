"use client";

import { FormEvent, Fragment, useEffect, useMemo, useRef, useState } from "react";
import { CatalogModel, ChatMessage, StreamEvent } from "@/lib/types";
import { estimateCost } from "@/lib/models";

import { Icon } from "@/components/icon";
import { EMPTY_RUN, MAX_KEY_SLOT, memoryLabel, outcomeFor } from "./run-state";
import type { Run, Diagnostic, DiagnosticRecord } from "./run-state";

function currentTime() {
  return Date.now();
}

export default function ComparisonWorkspace() {
  const [models, setModels] = useState<CatalogModel[]>([]);
  const [selected, setSelected] = useState<string[]>([]);
  const [query, setQuery] = useState("");
  const [prompt, setPrompt] = useState("");
  const [history, setHistory] = useState<ChatMessage[]>([]);
  const [runs, setRuns] = useState<Record<string, Run>>({});
  const [diagnostics, setDiagnostics] = useState<Record<string, DiagnosticRecord[]>>({});
  const [catalogError, setCatalogError] = useState("");
  const [tab, setTab] = useState<"comparison" | "background">("comparison");
  const [backgroundFilter, setBackgroundFilter] = useState("all");
  const [now, setNow] = useState(currentTime);
  const controllersRef = useRef(new Set<AbortController>());

  const running = Object.values(runs).some((run) => run.status === "streaming" || run.status === "retrying");

  useEffect(() => {
    fetch("/api/models")
      .then(async (response) => {
        const data = await response.json();
        if (!response.ok) throw new Error(data.message);
        setModels(data.models);
      })
      .catch((error: Error) => setCatalogError(error.message));
  }, []);

  useEffect(() => () => {
    controllersRef.current.forEach((controller) => controller.abort());
    controllersRef.current.clear();
  }, []);

  useEffect(() => {
    if (!running) return;
    const timer = window.setInterval(() => setNow(currentTime()), 1000);
    return () => window.clearInterval(timer);
  }, [running]);

  const selectedModels = useMemo(() => selected.map((id) => models.find((model) => model.id === id)).filter(Boolean) as CatalogModel[], [models, selected]);
  const visibleModels = useMemo(() => models.filter((model) => !selected.includes(model.id) && `${model.name} ${model.provider}`.toLowerCase().includes(query.toLowerCase())).slice(0, 30), [models, selected, query]);
  const filteredModels = useMemo(() => backgroundFilter === "all" ? selectedModels : selectedModels.filter((model) => model.id === backgroundFilter), [backgroundFilter, selectedModels]);
  const inputTokens = Math.ceil(prompt.trim().length / 4);
  const memoryBytes = useMemo(() => new TextEncoder().encode(JSON.stringify({ history, runs, diagnostics })).byteLength, [history, runs, diagnostics]);
  const summary = useMemo(() => {
    const values = Object.values(runs);
    return {
      active: values.filter((run) => run.status === "streaming" || run.status === "retrying").length,
      tokens: values.reduce((total, run) => total + (run.totalTokens ?? 0), 0),
      cost: selectedModels.reduce((total, model) => total + (estimateCost(model, runs[model.id]?.promptTokens, runs[model.id]?.completionTokens) ?? 0), 0),
    };
  }, [runs, selectedModels]);

  function toggleModel(id: string) {
    setSelected((current) => current.includes(id) ? current.filter((value) => value !== id) : current.length < 10 ? [...current, id] : current);
  }

  function updateRun(modelId: string, attemptNumber: number, change: Partial<Run>) {
    setRuns((current) => {
      const existing = current[modelId];
      if (!existing || existing.attemptNumber !== attemptNumber) return current;
      return { ...current, [modelId]: { ...existing, ...change } };
    });
  }

  function settleRun(modelId: string, attemptNumber: number, change: Partial<Run>) {
    setRuns((current) => {
      const existing = current[modelId];
      if (!existing || existing.attemptNumber !== attemptNumber) return current;
      const endedAt = currentTime();
      return { ...current, [modelId]: { ...existing, ...change, elapsed: endedAt - (existing.startedAt ?? endedAt) } };
    });
  }

  function appendDelta(modelId: string, attemptNumber: number, content: string) {
    setRuns((current) => {
      const existing = current[modelId];
      if (!existing || existing.attemptNumber !== attemptNumber) return current;
      return { ...current, [modelId]: { ...existing, text: existing.text + content } };
    });
  }

  function addDiagnostic(item: Diagnostic, attemptNumber: number, keySlot: number) {
    setDiagnostics((current) => ({
      ...current,
      [item.modelId]: [...(current[item.modelId] ?? []), { ...item, attemptNumber, keySlot }],
    }));
    if (item.stage === "first-token") updateRun(item.modelId, attemptNumber, { firstTokenMs: item.at });
  }

  async function streamModels(modelIds: string[], messages: ChatMessage[], keySlot: number, attempts: Record<string, number>) {
    const controller = new AbortController();
    controllersRef.current.add(controller);
    try {
      const response = await fetch("/api/chat", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ models: modelIds, messages, keySlot }),
        signal: controller.signal,
      });
      if (!response.ok || !response.body) {
        const data = await response.json().catch(() => ({ message: "Could not start comparison." }));
        throw new Error(data.message || "Could not start comparison.");
      }

      const reader = response.body.getReader();
      const decoder = new TextDecoder();
      let buffer = "";
      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        buffer += decoder.decode(value, { stream: true });
        const events = buffer.split("\n\n");
        buffer = events.pop() ?? "";
        for (const record of events) {
          const raw = record.split("\n").find((line) => line.startsWith("data: "))?.slice(6);
          if (!raw) continue;
          let item: StreamEvent;
          try {
            item = JSON.parse(raw);
          } catch {
            continue;
          }
          const attemptNumber = attempts[item.modelId];
          if (attemptNumber === undefined) continue;
          if (item.type === "delta") appendDelta(item.modelId, attemptNumber, item.content);
          if (item.type === "diagnostic") addDiagnostic(item, attemptNumber, keySlot);
          if (item.type === "retry") updateRun(item.modelId, attemptNumber, { status: "retrying", retryAttempt: item.attempt, retryAt: currentTime() + item.retryAfterMs, error: item.message });
          if (item.type === "error") settleRun(item.modelId, attemptNumber, { status: item.message.includes("no live text-chat endpoint") ? "unavailable" : "error", error: item.message, retryAt: undefined });
          if (item.type === "complete") settleRun(item.modelId, attemptNumber, {
            status: "complete",
            retryAt: undefined,
            error: undefined,
            resolvedModel: item.resolvedModel,
            promptTokens: item.promptTokens,
            completionTokens: item.completionTokens,
            totalTokens: item.totalTokens,
          });
        }
      }
    } catch (error) {
      if ((error as Error).name !== "AbortError") {
        const message = error instanceof Error ? error.message : "Request failed.";
        modelIds.forEach((id) => settleRun(id, attempts[id], { status: "error", error: message.startsWith("Key ") ? message : `Key ${keySlot} · ${message}` }));
      }
    } finally {
      controllersRef.current.delete(controller);
    }
  }

  function submit(event: FormEvent) {
    event.preventDefault();
    if (!prompt.trim() || !selected.length || running) return;
    const message: ChatMessage = { role: "user", content: prompt.trim() };
    const snapshot = [...history, message].map((item) => ({ ...item }));
    const startedAt = currentTime();
    const attempts = Object.fromEntries(selected.map((id) => [id, 1]));
    setNow(startedAt);
    setHistory(snapshot);
    setPrompt("");
    setRuns(Object.fromEntries(selected.map((id) => [id, { ...EMPTY_RUN, status: "streaming", messages: snapshot, startedAt, attemptNumber: 1 }])));
    setDiagnostics({});
    void streamModels(selected, snapshot, 1, attempts);
  }

  function retryModel(modelId: string, useNextKey: boolean) {
    const current = runs[modelId];
    if (!current || !current.messages.length || current.status === "streaming" || current.status === "retrying") return;
    const keySlot = useNextKey ? current.keySlot + 1 : current.keySlot;
    if (keySlot > MAX_KEY_SLOT) return;
    const attemptNumber = current.attemptNumber + 1;
    const messages = current.messages.map((item) => ({ ...item }));
    const startedAt = currentTime();
    setNow(startedAt);
    setRuns((allRuns) => ({
      ...allRuns,
      [modelId]: { ...EMPTY_RUN, status: "streaming", keySlot, messages, attemptNumber, startedAt },
    }));
    void streamModels([modelId], messages, keySlot, { [modelId]: attemptNumber });
  }

  function stop() {
    controllersRef.current.forEach((controller) => controller.abort());
    controllersRef.current.clear();
    const stoppedAt = currentTime();
    setRuns((current) => Object.fromEntries(Object.entries(current).map(([id, run]) => [id, run.status === "streaming" || run.status === "retrying" ? { ...run, status: "error" as const, error: "Request cancelled.", elapsed: stoppedAt - (run.startedAt ?? stoppedAt), retryAt: undefined } : run])));
  }

  function elapsedFor(run: Run) {
    return (run.status === "streaming" || run.status === "retrying") && run.startedAt ? now - run.startedAt : run.elapsed;
  }

  return <main className="shell">
    <header className="topbar"><div className="brand"><span className="brand-mark"><Icon name="bolt" /></span><span>RELAY</span><small>LLM TESTER</small></div><p>Independent parallel inference <span className="live-dot" /> <b>{selected.length}/10 MODELS</b></p></header>
    <nav className="view-tabs" aria-label="Workspace views"><button className={tab === "comparison" ? "active" : ""} onClick={() => setTab("comparison")} aria-selected={tab === "comparison"} role="tab">Comparison</button><button className={tab === "background" ? "active" : ""} onClick={() => setTab("background")} aria-selected={tab === "background"} role="tab"><Icon name="background" /> Background <span>{summary.active ? `${summary.active} live` : ""}</span></button></nav>
    {tab === "comparison" ? <>
      <section className="hero"><p className="eyebrow">OPEN-WEIGHT LAB</p><h1>One prompt.<br /><em>Many minds.</em></h1><p>Compare answers without cross-pollination. Each selected model receives the same visible conversation—nothing else.</p></section>
      <section className="workspace" aria-label="Comparison workspace"><div className="model-bar"><div><span className="bar-label">ACTIVE MODELS</span><div className="chips">{selectedModels.map((model) => <button className="chip" key={model.id} onClick={() => toggleModel(model.id)} title={`Remove ${model.name}`}><span>{model.name}</span><Icon name="close" /></button>)}{selected.length === 0 && <span className="empty-chip">Choose models to begin</span>}</div></div><span className="heuristic">OSS / open-weight • heuristic filter</span></div><div className="picker"><label htmlFor="model-search">Add a model</label><input id="model-search" value={query} onChange={(event) => setQuery(event.target.value)} placeholder="Search the live catalog…" disabled={selected.length === 10} /><div className="model-options">{catalogError ? <span className="catalog-message">{catalogError}</span> : visibleModels.map((model) => <button type="button" key={model.id} onClick={() => toggleModel(model.id)}><span><b>{model.name}</b><small>{model.provider} · {model.contextLength.toLocaleString()} ctx</small></span><span className="price">${model.promptPrice.toFixed(2)} / ${model.completionPrice.toFixed(2)}<small>per 1M tok</small></span></button>)}</div></div><form className="composer" onSubmit={submit}><div className="composer-meta"><span>INPUT · ≈ {inputTokens.toLocaleString()} TOKENS</span><span>{selected.length ? `${selected.length} independent requests · Key 1` : "Select 1–10 models"}</span></div><textarea value={prompt} onChange={(event) => setPrompt(event.target.value)} placeholder="Ask every model the same thing…" rows={4} /><div className="composer-actions"><span>Each model runs in isolation.</span>{running ? <button className="stop-button" type="button" onClick={stop}><Icon name="stop" /> Stop all</button> : <button className="send-button" type="submit" disabled={!prompt.trim() || !selected.length}><span>Run comparison</span><Icon name="send" /></button>}</div></form></section>
      {(history.length > 0 || selectedModels.length > 0) && <section className="results"><div className="results-title"><p className="eyebrow">LIVE COMPARISON</p><h2>Independent responses</h2>{history.at(-1) && <blockquote>{history.at(-1)?.content}</blockquote>}</div><div className="results-grid">{selectedModels.map((model) => { const run = runs[model.id] ?? EMPTY_RUN; const cost = estimateCost(model, run.promptTokens, run.completionTokens); const elapsed = elapsedFor(run); const isActive = run.status === "streaming" || run.status === "retrying"; return <article className={`response-card ${run.status}`} key={model.id}><header><div className="response-identity"><div className="retry-actions" aria-label={`Retry ${model.name}`}><button type="button" onClick={() => retryModel(model.id, false)} disabled={isActive || !run.messages.length}>Try again <small>Key {run.keySlot}</small></button><button type="button" onClick={() => retryModel(model.id, true)} disabled={isActive || !run.messages.length || run.keySlot >= MAX_KEY_SLOT}>Try new <small>{run.keySlot < MAX_KEY_SLOT ? `Key ${run.keySlot + 1}` : "No more keys"}</small></button></div><span className="provider">{model.provider} · Key {run.keySlot}</span><h3>{model.name}</h3></div><span className={`status ${run.status}`}>{outcomeFor(run)}</span></header><div className="answer">{run.text ? <p>{run.text}</p> : run.status === "retrying" ? <p className="waiting">Retry {run.retryAttempt ?? 1} scheduled…</p> : run.status === "streaming" ? <p className="waiting">Connecting to model…</p> : run.error ? null : <p className="waiting">Awaiting a shared prompt.</p>}{run.error && <p className="error-text">{run.error}</p>}</div><footer><span>{elapsed !== undefined ? `${(elapsed / 1000).toFixed(1)}s` : "—"}</span><span>{run.totalTokens ? `${run.totalTokens.toLocaleString()} tokens` : "Usage pending"}</span><span>{cost !== undefined ? `≈ $${cost < 0.01 ? cost.toFixed(4) : cost.toFixed(2)}` : "Cost pending"}</span></footer></article>; })}</div></section>}
    </> : <section className="background-view" aria-label="Background diagnostics">
      <div className="background-heading"><div><p className="eyebrow">BACKGROUND {running && <span className="live-reading">LIVE</span>}</p><h1>Run health, at a glance.</h1><p>Updates automatically while requests run. Key values stay server-only.</p></div><span className="memory-badge"><b>{memoryLabel(memoryBytes)}</b> estimated page memory<small>visible history, responses & diagnostics</small></span></div>
      <div className="run-status-table-wrap"><table className="run-status-table"><caption>Model run status</caption><thead><tr><th>Model</th><th>Key</th><th>Status</th><th>Output</th><th>Elapsed</th></tr></thead><tbody>{selectedModels.map((model) => { const run = runs[model.id] ?? EMPTY_RUN; const outcome = outcomeFor(run); const retryIn = run.status === "retrying" && run.retryAt ? Math.max(0, Math.ceil((run.retryAt - now) / 1000)) : undefined; const elapsed = elapsedFor(run); return <tr key={model.id}><td>{model.name}</td><td><span className="key-badge">Key {run.keySlot}</span></td><td><span className={`outcome ${outcome.toLowerCase().replace(" ", "-")}`}>{outcome}</span>{retryIn !== undefined && <small className="retry-countdown">retry {run.retryAttempt} in {retryIn}s</small>}</td><td>{run.text.trim() ? "Yes" : "No"}</td><td>{elapsed !== undefined ? `${(elapsed / 1000).toFixed(1)}s` : "—"}</td></tr>; })}</tbody></table></div>
      <div className="health-grid secondary-metrics" aria-live="polite"><div><b>{summary.tokens.toLocaleString()}</b><span>Tokens</span></div><div><b>≈ ${summary.cost < 0.01 ? summary.cost.toFixed(4) : summary.cost.toFixed(2)}</b><span>Estimated cost</span></div><div><b>{memoryLabel(memoryBytes)}</b><span>Page memory</span></div></div>
      {!selectedModels.length ? <div className="background-empty"><Icon name="background" /><h2>No run data yet</h2><p>Select models and send a shared prompt. Live model telemetry will appear here.</p></div> : <><label className="background-filter" htmlFor="background-model-filter">Show diagnostics for<select id="background-model-filter" value={backgroundFilter} onChange={(event) => setBackgroundFilter(event.target.value)}><option value="all">All models</option>{selectedModels.map((model) => <option key={model.id} value={model.id}>{model.name}</option>)}</select></label><div className="diagnostic-list">{filteredModels.map((model) => { const run = runs[model.id] ?? EMPTY_RUN; const events = diagnostics[model.id] ?? []; const currentEvents = events.filter((item) => item.attemptNumber === run.attemptNumber); const response = currentEvents.find((item) => item.stage === "response"); const latestError = currentEvents.findLast((item) => item.stage === "error" || item.stage === "unavailable"); const elapsed = elapsedFor(run); return <article className="diagnostic-card" key={model.id}><header><div><span className="provider">{model.provider} · Key {run.keySlot}</span><h2>{model.name}</h2></div><span className={`status ${run.status}`}>{outcomeFor(run).toUpperCase()}</span></header><div className="quick-metrics"><span><b>{response?.httpStatus ?? "—"}</b>HTTP</span><span><b>{run.firstTokenMs !== undefined ? `${(run.firstTokenMs / 1000).toFixed(2)}s` : "—"}</b>First token</span><span><b>{elapsed !== undefined ? `${(elapsed / 1000).toFixed(2)}s` : "—"}</b>Elapsed</span><span><b>{run.totalTokens?.toLocaleString() ?? "—"}</b>Tokens</span></div>{latestError && <p className="diagnostic-error"><b>{String(latestError.detail?.errorStage ?? "error")}</b> · {latestError.message}</p>}<details><summary>View safe request & event timeline <span>{events.length} events</span></summary><div className="event-log">{events.map((item, index) => <Fragment key={`${item.attemptNumber}-${item.stage}-${index}`}>{(index === 0 || events[index - 1].attemptNumber !== item.attemptNumber) && <div className="attempt-divider"><b>Attempt {item.attemptNumber}</b><span>Key {item.keySlot}</span></div>}<div className={`event ${item.stage}`}><span>+{(item.at / 1000).toFixed(2)}s</span><b>{item.stage}</b><p>{item.message}</p>{item.httpStatus && <em>HTTP {item.httpStatus}</em>}{item.detail && <pre>{JSON.stringify(item.detail, null, 2)}</pre>}</div></Fragment>)}</div></details></article>; })}</div></>}
    </section>}
  </main>;
}
