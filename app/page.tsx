"use client";

import  { useCallback, useEffect, useRef, useState } from "react";
import {
  AlertCircle,
  ArrowUpRight,
  GitBranch,
  Loader2,
  Plus,
  RefreshCw,
  Search,
  Terminal,
} from "lucide-react";
import { FacetSidebar, type DocTypeFilter } from "./components/facetBar";
import { TriageBrief } from "./components/triage";
import { EvidenceCard } from "./components/evidencceCard";
import {
  classifySearchInput,
  type FacetCounts,
  type GitHubIssueDetail,
  type IngestProgress,
  type RepoRecord,
  type RetrievedItem,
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
  const [docType, setDocType] = useState<DocTypeFilter>("all");
  const [stateFilter, setStateFilter] = useState<"any" | "open" | "closed" | "merged">("any");
  const [results, setResults] = useState<RetrievedItem[]>([]);
  const [facets, setFacets] = useState<FacetCounts | null>(null);
  const [hasSufficientContext, setHasSufficientContext] = useState<boolean | null>(null);
  const [latencyMs, setLatencyMs] = useState<number | null>(null);
  const [isSearching, setIsSearching] = useState(false);

  // URL Triage & Validation state
  const [targetIssue, setTargetIssue] = useState<GitHubIssueDetail | null>(null);
  const [inputError, setInputError] = useState<string | null>(null);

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

  const executeTriageRef = useRef<
    (
      searchQuery: string,
      overrideDocType?: DocTypeFilter,
      overrideState?: "any" | "open" | "closed" | "merged"
    ) => Promise<void>
  >(async () => {});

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
              executeTriageRef.current(rerunQuery);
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
    [loadRepos]
  );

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
      attachProgressStream(repoId);
    } catch {
      setIngestProgress({ status: "error", message: "Network error starting sync." });
      setIsIngesting(false);
    }
  };

  const executeTriage = useCallback(
    async (
      searchQuery: string,
      overrideDocType?: DocTypeFilter,
      overrideState?: "any" | "open" | "closed" | "merged"
    ) => {
      if (!searchQuery.trim()) return;

      const classified = classifySearchInput(searchQuery);
      if (classified.kind === "invalid_input") {
        setQuery(searchQuery);
        setInputError(classified.reason);
        setTargetIssue(null);
        setResults([]);
        setBriefText("");
        setHasSufficientContext(null);
        setView("workbench");
        return;
      }

      const isUrlMode = classified.kind === "valid_github_issue";
      if (!isUrlMode && !selectedRepo) {
        setInputError("Select or index a repository before running a plain-text search.");
        setView("workbench");
        return;
      }

      const activeDocType = overrideDocType ?? docType;
      const activeState = overrideState ?? stateFilter;

      setInputError(null);
      setQuery(searchQuery);
      setView("workbench");
      setIsSearching(true);
      setBriefText("");
      setIsStreamingBrief(false);
      setTargetIssue(null);

      try {
        const endpoint = isUrlMode ? "/api/triage-url" : "/api/search";
        const payload = isUrlMode
          ? {
              issueUrl: searchQuery.trim(),
              docType: activeDocType,
              state: activeState,
            }
          : {
              repoId: selectedRepo,
              query: searchQuery,
              docType: activeDocType,
              state: activeState,
              limit: 6,
            };

        const searchRes = await fetch(endpoint, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(payload),
        });

        const searchData = await searchRes.json();
        if (!searchRes.ok) {
          setInputError(searchData.error || "Triage request failed.");
          setResults([]);
          setHasSufficientContext(null);
          setIsSearching(false);
          return;
        }

        const activeIssue: GitHubIssueDetail | null = searchData.issue ?? null;
        const activeRepoId = activeIssue?.repoId ?? selectedRepo;

        if (activeIssue) {
          setTargetIssue(activeIssue);
          setSelectedRepo(activeIssue.repoId);
          loadRepos();
        }

        if (searchData.autoSyncTriggered || searchData.autoQueued) {
          setIngestProgress({
            status: "queued",
            message: searchData.autoQueued
              ? `New repo detected — indexing ${activeRepoId} before triaging...`
              : `Index stale — delta-syncing latest updates for ${activeRepoId}...`,
          });
          attachProgressStream(activeRepoId, searchQuery);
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
            repoId: activeRepoId,
            query: searchQuery,
            results: items,
            targetIssue: activeIssue,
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
      } catch {
        setInputError("Network error communicating with RepoLens API.");
      } finally {
        setIsSearching(false);
        setIsStreamingBrief(false);
      }
    },
    [selectedRepo, docType, stateFilter, attachProgressStream, loadRepos]
  );

  useEffect(() => {
    executeTriageRef.current = executeTriage;
  }, [executeTriage]);

  const handleCitationClick = (srcNumber: number) => {
    setHighlightedSrc(srcNumber);
    const el = document.getElementById(`evidence-src-${srcNumber}`);
    el?.scrollIntoView({ behavior: "smooth", block: "center" });
    setTimeout(() => setHighlightedSrc(null), 2200);
  };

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
          <div className="flex items-center gap-3 min-w-0">
            <button
              type="button"
              onClick={() => setView("landing")}
              className="flex items-center gap-2 hover:opacity-80 transition-opacity shrink-0"
            >
              <div className="h-7 w-7 rounded-md bg-zinc-900 border border-zinc-800 flex items-center justify-center">
                <Terminal className="h-3.5 w-3.5 text-emerald-400" />
              </div>
              <span className="font-mono text-sm font-medium text-zinc-100">repolens</span>
            </button>

            <span className="text-zinc-700">/</span>

            {/* Active Repo Dropdown */}
            <div className="flex items-center gap-1.5 min-w-0">
              <GitBranch className="h-3.5 w-3.5 text-zinc-500 shrink-0" />
              <select
                value={selectedRepo}
                onChange={(e) => {
                  setSelectedRepo(e.target.value);
                  setResults([]);
                  setFacets(null);
                  setBriefText("");
                  setTargetIssue(null);
                  setInputError(null);
                  setHasSufficientContext(null);
                }}
                aria-label="Select indexed repository"
                className="bg-zinc-900 border border-zinc-800 rounded-md px-2.5 py-1 text-xs font-mono text-zinc-200 focus:outline-none focus:border-zinc-600 max-w-[220px] sm:max-w-xs truncate"
              >
                {repos.length === 0 ? (
                  <option value="">No indexed repositories</option>
                ) : (
                  repos.map((r) => (
                    <option key={r.id} value={r.id}>
                      {r.id} ({r.issues_count} issues · {r.prs_count} PRs)
                    </option>
                  ))
                )}
              </select>

              <button
                type="button"
                onClick={() => setShowAddRepo((v) => !v)}
                className="p-1.5 rounded-md bg-zinc-900 border border-zinc-800 text-zinc-400 hover:text-zinc-100 hover:border-zinc-700 transition-colors shrink-0"
                title="Index another GitHub repository"
              >
                <Plus className="h-3.5 w-3.5" />
              </button>

              <button
                type="button"
                disabled={isIngesting || !selectedRepo}
                onClick={() => handleIngestRepo(selectedRepo)}
                className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-md bg-zinc-900 border border-zinc-800 text-xs font-mono text-zinc-400 hover:text-zinc-100 hover:border-zinc-700 disabled:opacity-40 transition-colors shrink-0"
                title="Delta-sync latest GitHub issues & PRs"
              >
                <RefreshCw className={`h-3 w-3 ${isIngesting ? "animate-spin text-emerald-400" : ""}`} />
                <span className="hidden md:inline">Sync</span>
              </button>
            </div>
          </div>

          {/* Live Worker Progress Pill */}
          {ingestProgress && (
            <div className="hidden sm:flex items-center gap-2 px-2.5 py-1 rounded-md bg-zinc-900 border border-emerald-500/30 text-[11px] font-mono text-emerald-300 shrink-0">
              {isIngesting && <Loader2 className="h-3 w-3 animate-spin" />}
              <span className="max-w-xs truncate">{ingestProgress.message}</span>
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
              onChange={(e) => {
                setQuery(e.target.value);
                if (inputError) setInputError(null);
              }}
              placeholder={`Paste a GitHub issue/PR URL or search ${selectedRepo || "repository"}...`}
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

          {/* Strict URL / Input Validation Error Banner */}
          {inputError && (
            <div className="rounded-xl bg-red-950/40 border border-red-500/40 px-4 py-3 flex items-center gap-2.5 text-xs text-red-200">
              <AlertCircle className="h-4 w-4 text-red-400 shrink-0" />
              <span>{inputError}</span>
            </div>
          )}

          {/* Live GitHub Target Issue/PR Context Card */}
          {targetIssue && (
            <div className="rounded-xl bg-zinc-900/60 border border-zinc-800 px-4 py-3 flex flex-wrap items-center justify-between gap-2">
              <div className="space-y-0.5 min-w-0">
                <div className="flex items-center gap-2 text-[11px] font-mono text-emerald-400">
                  <span>
                    TRIAGING LIVE {targetIssue.isPullRequest ? "PR" : "ISSUE"} #
                    {targetIssue.issueNumber}
                  </span>
                  <span className="text-zinc-500">· {targetIssue.repoId}</span>
                </div>
                <div className="text-sm font-medium text-zinc-100 truncate">
                  {targetIssue.title}
                </div>
              </div>
              <a
                href={targetIssue.htmlUrl}
                target="_blank"
                rel="noreferrer"
                className="inline-flex items-center gap-1 text-xs font-mono text-zinc-400 hover:text-zinc-100 shrink-0"
              >
                Open on GitHub
                <ArrowUpRight className="h-3.5 w-3.5" />
              </a>
            </div>
          )}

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