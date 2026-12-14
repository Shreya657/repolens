"use client";

import React, { useState } from "react";
import { ArrowRight, GitBranch, Loader2, Search, Sparkles, Terminal } from "lucide-react";
import type { IngestProgress, RepoRecord } from "./types";

interface LandingHeroProps {
  repos: RepoRecord[];
  selectedRepo: string;
  onSelectRepo: (repoId: string) => void;
  onIngestRepo: (repoUrl: string) => Promise<void>;
  ingestProgress: IngestProgress | null;
  isIngesting: boolean;
  onRunTriage: (query: string) => void;
  onEnterWorkbench: () => void;
}

const SAMPLE_PROMPTS: Record<string, string[]> = {
  "Nano-Collective/nanocoder": [
    "HTML entities inside markdown code blocks parsed incorrectly",
    "CommonMark flanking rules for asterisk emphasis",
    "apply_patch tool for atomic multi-file edits",
  ],
  "microsoft/vscode": [
    "Firefox: buttons/links trigger on click when dragged from editor",
    "Problems table documentation hover stops appearing",
    "Markdown diff line marking repeatedly scans mapped elements",
  ],
};

export function LandingHero({
  repos,
  selectedRepo,
  onSelectRepo,
  onIngestRepo,
  ingestProgress,
  isIngesting,
  onRunTriage,
  onEnterWorkbench,
}: LandingHeroProps) {
  const [query, setQuery] = useState("");
  const [repoInput, setRepoInput] = useState("");
  const [showIngestInput, setShowIngestInput] = useState(false);

  const samples = SAMPLE_PROMPTS[selectedRepo] ?? [
    "Memory leak or high CPU usage during background sync",
    "Parser crashes on malformed markdown input",
    "Authentication token refresh race condition",
  ];

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!query.trim() || !selectedRepo) return;
    onRunTriage(query.trim());
  };

  const handleIngest = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!repoInput.trim()) return;
    await onIngestRepo(repoInput.trim());
    setRepoInput("");
    setShowIngestInput(false);
  };

  return (
    <div className="min-h-screen bg-[#09090b] text-zinc-100 flex flex-col justify-between selection:bg-emerald-500/20 selection:text-emerald-300">
      {/* Subtle architectural grid backdrop */}
      <div
        className="pointer-events-none fixed inset-0 opacity-[0.035]"
        style={{
          backgroundImage:
            "linear-gradient(to right, #ffffff 1px, transparent 1px), linear-gradient(to bottom, #ffffff 1px, transparent 1px)",
          backgroundSize: "48px 48px",
        }}
      />

      {/* Minimal Top Navigation */}
      <header className="relative z-10 max-w-5xl w-full mx-auto px-6 pt-7 flex items-center justify-between">
        <div className="flex items-center gap-2.5">
          <div className="h-7 w-7 rounded-md bg-zinc-900 border border-zinc-800 flex items-center justify-center">
            <Terminal className="h-3.5 w-3.5 text-emerald-400" />
          </div>
          <span className="font-mono text-sm font-medium tracking-tight text-zinc-100">
            repolens
          </span>
          <span className="text-[11px] font-mono px-1.5 py-0.5 rounded bg-zinc-900 border border-zinc-800 text-zinc-400">
            hybrid-rrf
          </span>
        </div>

        <button
          type="button"
          onClick={onEnterWorkbench}
          className="text-xs font-mono text-zinc-400 hover:text-zinc-100 transition-colors flex items-center gap-1.5 px-3 py-1.5 rounded-md border border-zinc-800/80 hover:border-zinc-700 bg-zinc-900/50"
        >
          Open Workbench
          <ArrowRight className="h-3 w-3" />
        </button>
      </header>

      {/* Center Editorial Triage Launcher */}
      <main className="relative z-10 max-w-3xl w-full mx-auto px-6 py-16">
        <div className="space-y-4 mb-10">
          <div className="inline-flex items-center gap-2 px-2.5 py-1 rounded-full bg-zinc-900/90 border border-zinc-800 text-xs font-mono text-zinc-400">
            <span className="h-1.5 w-1.5 rounded-full bg-emerald-400 animate-pulse" />
            Evidence-first issue &amp; PR triage · Zero hallucination guardrails
          </div>

          <h1 className="text-3xl sm:text-5xl font-semibold tracking-tight text-zinc-50 leading-[1.12]">
            Triage GitHub issues against{" "}
            <span className="text-zinc-400 font-normal">real repository history.</span>
          </h1>

          <p className="text-sm sm:text-base text-zinc-400 max-w-xl leading-relaxed">
            Combines dense semantic vectors (<code className="font-mono text-xs text-zinc-300">pgvector</code>) and full-text keyword ranking (<code className="font-mono text-xs text-zinc-300">tsvector</code>) via Reciprocal Rank Fusion—citing exact issues and PRs before synthesizing a single word.
          </p>
        </div>

        {/* Repository Target Selector */}
        <div className="mb-4 flex flex-wrap items-center justify-between gap-2">
          <div className="flex flex-wrap items-center gap-1.5">
            <span className="text-xs font-mono text-zinc-500 mr-1">TARGET:</span>
            {repos.map((r) => {
              const active = r.id === selectedRepo;
              return (
                <button
                  key={r.id}
                  type="button"
                  onClick={() => onSelectRepo(r.id)}
                  className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-md text-xs font-mono transition-all border ${
                    active
                      ? "bg-zinc-100 text-zinc-950 border-zinc-100 font-medium"
                      : "bg-zinc-900/70 text-zinc-400 border-zinc-800 hover:border-zinc-700 hover:text-zinc-200"
                  }`}
                >
                  <GitBranch className="h-3 w-3" />
                  {r.id}
                  <span className={`text-[10px] ${active ? "text-zinc-600" : "text-zinc-500"}`}>
                    ({r.issues_count + r.prs_count})
                  </span>
                </button>
              );
            })}
          </div>

          <button
            type="button"
            onClick={() => setShowIngestInput((v) => !v)}
            className="text-xs font-mono text-emerald-400 hover:text-emerald-300 transition-colors"
          >
            {showIngestInput ? "Cancel" : "+ Index GitHub Repo"}
          </button>
        </div>

        {/* Collapsible Repo Ingestion Bar */}
        {showIngestInput && (
          <form
            onSubmit={handleIngest}
            className="mb-4 p-3 rounded-lg bg-zinc-900/90 border border-zinc-800 flex items-center gap-2"
          >
            <input
              type="text"
              value={repoInput}
              onChange={(e) => setRepoInput(e.target.value)}
              placeholder="https://github.com/owner/repo or owner/repo"
              className="flex-1 bg-transparent text-xs font-mono text-zinc-100 placeholder:text-zinc-500 focus:outline-none"
            />
            <button
              type="submit"
              disabled={isIngesting || !repoInput.trim()}
              className="px-3 py-1.5 rounded bg-zinc-100 text-zinc-950 text-xs font-mono font-medium hover:bg-white disabled:opacity-40 transition-colors"
            >
              {isIngesting ? "Queueing..." : "Sync P0"}
            </button>
          </form>
        )}

        {/* Live BullMQ Ingestion Status Pill */}
        {ingestProgress && (
          <div className="mb-4 px-3 py-2 rounded-lg bg-zinc-900/80 border border-emerald-500/30 flex items-center gap-2 text-xs font-mono text-emerald-300">
            <Loader2 className="h-3.5 w-3.5 animate-spin shrink-0" />
            <span>{ingestProgress.message}</span>
          </div>
        )}

        {/* Main Query Command Box */}
        <form
          onSubmit={handleSubmit}
          className="rounded-xl bg-zinc-900/80 border border-zinc-800 focus-within:border-zinc-600 transition-colors shadow-2xl shadow-black/50"
        >
          <div className="p-4 flex items-start gap-3">
            <Search className="h-4 w-4 text-zinc-500 mt-1 shrink-0" />
            <textarea
              rows={2}
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === "Enter" && !e.shiftKey) {
                  e.preventDefault();
                  handleSubmit(e);
                }
              }}
              placeholder={
                selectedRepo
                  ? `Paste a bug report, stack symptom, or PR question for ${selectedRepo}...`
                  : "Select or index a repository above first..."
              }
              className="w-full bg-transparent text-sm text-zinc-100 placeholder:text-zinc-500 focus:outline-none resize-none leading-relaxed"
            />
          </div>

          <div className="px-4 py-2.5 border-t border-zinc-800/80 flex items-center justify-between bg-zinc-950/40 rounded-b-xl">
            <span className="text-[11px] font-mono text-zinc-500">
              Press <kbd className="px-1.5 py-0.5 rounded bg-zinc-800 text-zinc-300">Enter</kbd> to retrieve &amp; cite
            </span>
            <button
              type="submit"
              disabled={!query.trim() || !selectedRepo}
              className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-md bg-zinc-100 text-zinc-950 text-xs font-medium hover:bg-white disabled:opacity-40 transition-all"
            >
              Run Triage
              <ArrowRight className="h-3.5 w-3.5" />
            </button>
          </div>
        </form>

        {/* 1-Click Verified Test Prompts */}
        <div className="mt-5 space-y-2">
          <div className="flex items-center gap-1.5 text-[11px] font-mono text-zinc-500">
            <Sparkles className="h-3 w-3 text-zinc-500" />
            TRY A REAL QUERY ON {selectedRepo || "REPO"}
          </div>
          <div className="flex flex-wrap gap-2">
            {samples.map((sample) => (
              <button
                key={sample}
                type="button"
                onClick={() => onRunTriage(sample)}
                className="text-left text-xs text-zinc-400 hover:text-zinc-100 bg-zinc-900/50 hover:bg-zinc-900 border border-zinc-800/80 hover:border-zinc-700 px-3 py-1.5 rounded-lg transition-all"
              >
                &ldquo;{sample}&rdquo;
              </button>
            ))}
          </div>
        </div>
      </main>

      {/* Quiet Engineering Footer */}
      <footer className="relative z-10 max-w-5xl w-full mx-auto px-6 py-6 border-t border-zinc-900 flex flex-wrap items-center justify-between gap-2 text-[11px] font-mono text-zinc-500">
        <span>bge-small-en-v1.5 (384d) · Neon pgvector + GIN tsvector · BullMQ</span>
        <span>Calibrated cosine cutoff &ge; 0.58 · Strict [SRC-N] grounding</span>
      </footer>
    </div>
  );
}