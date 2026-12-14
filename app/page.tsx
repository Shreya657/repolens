"use client";

import React, { useCallback, useEffect, useRef, useState } from "react";
import { GitBranch, Loader2, Plus, RefreshCw, Search, Terminal } from "lucide-react";
import { FacetSidebar } from "./components/facetBar";
import { TriageBrief } from "./components/triage";
import { EvidenceCard } from "./components/evidencceCard";
import type {
  FacetCounts,
  IngestProgress,
  RepoRecord,
  RetrievedItem,
} from "./components/types";
import { LandingHero } from "./components/landing";

export default function RepoLensPage() {
  const [view, setView] = useState<"landing" | "workbench">("landing");
  const [repos, setRepos] = useState<RepoRecord[]>([]);
  const [selectedRepo, setSelectedRepo] = useState<string>("");

  // Ingestion state
  const [newRepoUrl, setNewRepoUrl] = useState("");
  const [showAddRepo, setShowAddRepo] = useState(false);
  const [isIngesting, setIsIngesting] = useState(false);
  const [ingestProgress, setIngestProgress] = useState<IngestProgress | null>(null);

  // Search & Facet state
  const [query, setQuery] = useState("");
  const [docType, setDocType] = useState<"all" | "issue" | "pr">("all");
  const [stateFilter, setStateFilter] = useState<"any" | "open" | "closed" | "merged">("any");
  const [results, setResults] = useState<RetrievedItem[]>([]);
  const [facets, setFacets] = useState<FacetCounts | null>(null);
  const [hasSufficientContext, setHasSufficientContext] = useState<boolean | null>(null);
  const [latencyMs, setLatencyMs] = useState<number | null>(null);
  const [isSearching, setIsSearching] = useState(false);

  // Streaming Groq synthesis state
  const [briefText, setBriefText] = useState("");
  const [isStreamingBrief, setIsStreamingBrief] = useState(false);
  const [highlightedSrc, setHighlightedSrc] = useState<number | null>(null);

  const eventSourceRef = useRef<EventSource | null>(null);

  const loadRepos = useCallback(async () => {
    try {
      const res = await fetch("/api/repos");
      const data = await res.json();
      if (Array.isArray(data.repos)) {
        setRepos(data.repos);
        setSelectedRepo((prev) => prev || data.repos[0]?.id || "");
      }
    } catch {
      // Ignore transient network error
    }
  }, []);

  useEffect(() => {
    loadRepos();
    return () => {
      eventSourceRef.current?.close();
    };
  }, [loadRepos]);

  const handleIngestRepo = async (repoUrl: string) => {
    setIsIngesting(true);
    setIngestProgress({ status: "queued", message: `Queueing ${repoUrl}...` });

    try {
      const res = await fetch("/api/repos", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ repoUrl }),
      });
      const data = await res.json();
      if (!res.ok) {
        setIngestProgress({ status: "error", message: data.error || "Ingestion failed" });
        setIsIngesting(false);
        return;
      }

      const repoId: string = data.repoId;
      setSelectedRepo(repoId);

      eventSourceRef.current?.close();
      const es = new EventSource(`/api/repos/progress?repoId=${encodeURIComponent(repoId)}`);
      eventSourceRef.current = es;

      es.onmessage = (event) => {
        try {
          const parsed: IngestProgress = JSON.parse(event.data);
          setIngestProgress(parsed);
          if (parsed.status === "p0_ready" || parsed.status === "error") {
            es.close();
            setIsIngesting(false);
            loadRepos();
          }
        } catch {
          // Ignore malformed SSE frame
        }
      };

      es.onerror = () => {
        es.close();
        setIsIngesting(false);
      };
    } catch {
      setIngestProgress({ status: "error", message: "Network error starting sync." });
      setIsIngesting(false);
    }
  };

  const executeTriage = useCallback(
    async (
      searchQuery: string,
      overrideDocType?: "all" | "issue" | "pr",
      overrideState?: "any" | "open" | "closed" | "merged"
    ) => {
      if (!selectedRepo || !searchQuery.trim()) return;

      const activeDocType = overrideDocType ?? docType;
      const activeState = overrideState ?? stateFilter;

      setQuery(searchQuery);
      setView("workbench");
      setIsSearching(true);
      setBriefText("");
      setIsStreamingBrief(false);

      try {
        const searchRes = await fetch("/api/search", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            repoId: selectedRepo,
            query: searchQuery,
            docType: activeDocType,
            state: activeState,
            limit: 6,
          }),
        });

        const searchData = await searchRes.json()
        if (searchData.autoSyncTriggered) {
          setIngestProgress({
            status: "queued",
            message: `Index stale — delta-syncing latest updates for ${selectedRepo}...`,
          });
          attachProgressStream(selectedRepo, searchQuery);
        }
        const items: RetrievedItem[] = searchData.results ?? [];

        setResults(items);
        setFacets(searchData.facets ?? null);
        setHasSufficientContext(Boolean(searchData.hasSufficientContext));
        setLatencyMs(searchData.latencyMs ?? null);
        setIsSearching(false);

        if (!searchData.hasSufficientContext || items.length === 0) {
          return;
        }

        // Stream cited Groq synthesis
        setIsStreamingBrief(true);
        const triageRes = await fetch("/api/triage", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            repoId: selectedRepo,
            query: searchQuery,
            results: items,
          }),
        });

        if (!triageRes.body) {
          setIsStreamingBrief(false);
          return;
        }

        const reader = triageRes.body.getReader();
        const decoder = new TextDecoder();

        while (true) {
          const { done, value } = await reader.read();
          if (done) break;
          setBriefText((prev) => prev + decoder.decode(value, { stream: true }));
        }
      } finally {
        setIsSearching(false);
        setIsStreamingBrief(false);
      }
    },
    [selectedRepo, docType, stateFilter]
  );

  const handleCitationClick = (srcNumber: number) => {
    setHighlightedSrc(srcNumber);
    const el = document.getElementById(`evidence-src-${srcNumber}`);
    el?.scrollIntoView({ behavior: "smooth", block: "center" });
    setTimeout(() => setHighlightedSrc(null), 2200);
  };

const attachProgressStream = useCallback(
    (repoId: string, rerunQuery?: string) => {
      eventSourceRef.current?.close();
      setIsIngesting(true);

      const es = new EventSource(`/api/repos/progress?repoId=${encodeURIComponent(repoId)}`);
      eventSourceRef.current = es;

      es.onmessage = (event) => {
        try {
          const parsed: IngestProgress = JSON.parse(event.data);
          setIngestProgress(parsed);
          if (parsed.status === "p0_ready" || parsed.status === "error") {
            es.close();
            setIsIngesting(false);
            loadRepos();
            if (parsed.status === "p0_ready" && rerunQuery?.trim()) {
              executeTriage(rerunQuery);
            }
          }
        } catch {
          // Ignore malformed SSE frame
        }
      };

      es.onerror = () => {
        es.close();
        setIsIngesting(false);
      };
    },
    [loadRepos] // eslint-disable-line react-hooks/exhaustive-deps
  );

  if (view === "landing") {
    return (
      <div className="transition-opacity duration-500">
        <LandingHero
          repos={repos}
          selectedRepo={selectedRepo}
          onSelectRepo={setSelectedRepo}
          onIngestRepo={handleIngestRepo}
          ingestProgress={ingestProgress}
          isIngesting={isIngesting}
          onRunTriage={(q) => executeTriage(q)}
          onEnterWorkbench={() => setView("workbench")}
        />
      </div>
    );
  }

  return (
    <div className="min-h-screen bg-[#09090b] text-zinc-100 transition-all duration-500">
      {/* Top Workbench Header */}
      <header className="sticky top-0 z-20 bg-[#09090b]/90 backdrop-blur border-b border-zinc-800/90">
        <div className="max-w-7xl mx-auto px-4 sm:px-6 h-14 flex items-center justify-between gap-4">
          <div className="flex items-center gap-3">
            <button
              type="button"
              onClick={() => setView("landing")}
              className="flex items-center gap-2 hover:opacity-80 transition-opacity"
            >
              <div className="h-7 w-7 rounded-md bg-zinc-900 border border-zinc-800 flex items-center justify-center">
                <Terminal className="h-3.5 w-3.5 text-emerald-400" />
              </div>
              <span className="font-mono text-sm font-medium text-zinc-100">repolens</span>
            </button>

            <span className="text-zinc-700">/</span>

            {/* Active Repo Dropdown */}
            <div className="flex items-center gap-1.5">
              <GitBranch className="h-3.5 w-3.5 text-zinc-500" />
              <select
                value={selectedRepo}
                onChange={(e) => {
                  setSelectedRepo(e.target.value);
                  setResults([]);
                  setBriefText("");
                  setHasSufficientContext(null);
                }}
                className="bg-zinc-900 border border-zinc-800 rounded-md px-2.5 py-1 text-xs font-mono text-zinc-200 focus:outline-none focus:border-zinc-600"
              >
                {repos.map((r) => (
                  <option key={r.id} value={r.id}>
                    {r.id} ({r.issues_count + r.prs_count})
                  </option>
                ))}
              </select>

              <button
                type="button"
                onClick={() => setShowAddRepo((v) => !v)}
                className="p-1.5 rounded-md bg-zinc-900 border border-zinc-800 text-zinc-400 hover:text-zinc-100 hover:border-zinc-700 transition-colors"
                title="Index another GitHub repository"
              >
                <Plus className="h-3.5 w-3.5" />
              </button>

              <button
                type="button"
                disabled={isIngesting || !selectedRepo}
                onClick={() => handleIngestRepo(selectedRepo)}
                className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-md bg-zinc-900 border border-zinc-800 text-xs font-mono text-zinc-400 hover:text-zinc-100 hover:border-zinc-700 disabled:opacity-40 transition-colors"
                title="Delta-sync latest GitHub issues & PRs"
              >
                <RefreshCw className={`h-3 w-3 ${isIngesting ? "animate-spin text-emerald-400" : ""}`} />
                <span className="hidden md:inline">Sync</span>
              </button>
            </div>
          </div>

          {/* Live Worker Progress Pill */}
          {ingestProgress && (
            <div className="hidden sm:flex items-center gap-2 px-2.5 py-1 rounded-md bg-zinc-900 border border-emerald-500/30 text-[11px] font-mono text-emerald-300">
              {isIngesting && <Loader2 className="h-3 w-3 animate-spin" />}
              <span>{ingestProgress.message}</span>
            </div>
          )}
        </div>

        {/* Inline Add-Repo Drawer */}
        {showAddRepo && (
          <div className="border-t border-zinc-800/80 bg-zinc-900/70 px-4 sm:px-6 py-2.5">
            <form
              onSubmit={async (e) => {
                e.preventDefault();
                if (!newRepoUrl.trim()) return;
                await handleIngestRepo(newRepoUrl.trim());
                setNewRepoUrl("");
                setShowAddRepo(false);
              }}
              className="max-w-7xl mx-auto flex items-center gap-2"
            >
              <input
                type="text"
                value={newRepoUrl}
                onChange={(e) => setNewRepoUrl(e.target.value)}
                placeholder="https://github.com/owner/repo"
                className="flex-1 bg-zinc-950 border border-zinc-800 rounded-md px-3 py-1.5 text-xs font-mono text-zinc-100 placeholder:text-zinc-500 focus:outline-none focus:border-zinc-600"
              />
              <button
                type="submit"
                disabled={isIngesting || !newRepoUrl.trim()}
                className="px-3 py-1.5 rounded-md bg-zinc-100 text-zinc-950 text-xs font-mono font-medium hover:bg-white disabled:opacity-40"
              >
                {isIngesting ? "Syncing..." : "Index Repo"}
              </button>
            </form>
          </div>
        )}
      </header>

      {/* Main 2-Column Workbench */}
      <div className="max-w-7xl mx-auto px-4 sm:px-6 py-6 flex flex-col lg:flex-row gap-8">
        <FacetSidebar
          facets={facets}
          docType={docType}
          stateFilter={stateFilter}
          onChangeDocType={(next) => {
            setDocType(next);
            if (query.trim()) executeTriage(query, next, stateFilter);
          }}
          onChangeState={(next) => {
            setStateFilter(next);
            if (query.trim()) executeTriage(query, docType, next);
          }}
          onBackToLanding={() => setView("landing")}
        />

        <main className="flex-1 min-w-0 space-y-6">
          {/* Persistent Search Input */}
          <form
            onSubmit={(e) => {
              e.preventDefault();
              executeTriage(query);
            }}
            className="flex items-center gap-2 rounded-xl bg-zinc-900/80 border border-zinc-800 focus-within:border-zinc-600 px-3.5 py-2.5 transition-colors"
          >
            <Search className="h-4 w-4 text-zinc-500 shrink-0" />
            <input
              type="text"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder={`Search issues & PRs in ${selectedRepo}...`}
              className="flex-1 bg-transparent text-sm text-zinc-100 placeholder:text-zinc-500 focus:outline-none"
            />
            <button
              type="submit"
              disabled={isSearching || !query.trim()}
              className="px-3.5 py-1.5 rounded-lg bg-zinc-100 text-zinc-950 text-xs font-medium hover:bg-white disabled:opacity-40 transition-colors"
            >
              {isSearching ? "Searching..." : "Triage"}
            </button>
          </form>

          {/* Grounded AI Triage Brief */}
          <TriageBrief
            briefText={briefText}
            isStreaming={isStreamingBrief}
            hasSufficientContext={hasSufficientContext}
            latencyMs={latencyMs}
            onCitationClick={handleCitationClick}
          />

          {/* Verified Evidence Cards */}
          {results.length > 0 && (
            <section className="space-y-3">
              <div className="flex items-center justify-between">
                <h2 className="text-xs font-mono uppercase tracking-wider text-zinc-400">
                  Retrieved Evidence ({results.length})
                </h2>
                <span className="text-[11px] font-mono text-zinc-500">
                  Ordered by Hybrid RRF
                </span>
              </div>

              <div className="space-y-3">
                {results.map((item, idx) => (
                  <EvidenceCard
                    key={item.id}
                    item={item}
                    index={idx}
                    highlighted={highlightedSrc === idx + 1}
                  />
                ))}
              </div>
            </section>
          )}
        </main>
      </div>
    </div>
  );
}