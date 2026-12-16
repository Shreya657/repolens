"use client";

import React from "react";
import { ArrowLeft, CheckCircle2, CircleDot, GitPullRequest, Layers } from "lucide-react";
import type { FacetCounts } from "./types";

interface FacetSidebarProps {
  facets: FacetCounts | null;
 
  docType: DocTypeFilter;
  stateFilter: "any" | "open" | "closed" | "merged";
  onChangeDocType: (val: DocTypeFilter) => void;
  onChangeState: (val: "any" | "open" | "closed" | "merged") => void;
  onBackToLanding: () => void;
}

export type DocTypeFilter = "all" | "issue" | "pr" | "review";

export function FacetSidebar({
  facets,
  docType,
  stateFilter,
  onChangeDocType,
  onChangeState,
  onBackToLanding,
}: FacetSidebarProps) {
  const typeOptions: Array<{
    id: DocTypeFilter;
    label: string;
    count?: number;
    icon: React.ReactNode;
  }> = [
    {
      id: "all",
      label: "All Records",
      count: facets?.total,
      icon: <Layers className="h-3.5 w-3.5" />,
    },
    {
      id: "issue",
      label: "Issues",
      count: facets?.byType.issue,
      icon: <CircleDot className="h-3.5 w-3.5" />,
    },
    {
      id: "pr",
      label: "Pull Requests",
      count: facets?.byType.pr,
      icon: <GitPullRequest className="h-3.5 w-3.5" />,
    },
  ];

  const stateOptions: Array<{
    id: "any" | "open" | "closed" | "merged";
    label: string;
    count?: number;
    dotColor: string;
  }> = [
    { id: "any", label: "Any State", count: facets?.total, dotColor: "bg-zinc-500" },
    { id: "open", label: "Open", count: facets?.byState.open, dotColor: "bg-emerald-400" },
    { id: "closed", label: "Closed", count: facets?.byState.closed, dotColor: "bg-zinc-400" },
    { id: "merged", label: "Merged", count: facets?.byState.merged, dotColor: "bg-indigo-400" },
  ];

  return (
    <aside className="w-full lg:w-60 shrink-0 space-y-6">
      <button
        type="button"
        onClick={onBackToLanding}
        className="inline-flex items-center gap-1.5 text-xs font-mono text-zinc-400 hover:text-zinc-100 transition-colors"
      >
        <ArrowLeft className="h-3.5 w-3.5" />
        Overview
      </button>

      {/* Document Type Facets */}
      <div className="space-y-1.5">
        <div className="px-2 text-[11px] font-mono uppercase tracking-wider text-zinc-500">
          Record Type
        </div>
        <div className="space-y-0.5">
          {typeOptions.map((opt) => {
            const active = docType === opt.id;
            return (
              <button
                key={opt.id}
                type="button"
                onClick={() => onChangeDocType(opt.id)}
                className={`w-full flex items-center justify-between px-2.5 py-1.5 rounded-md text-xs transition-colors ${
                  active
                    ? "bg-zinc-800/90 text-zinc-100 font-medium"
                    : "text-zinc-400 hover:text-zinc-200 hover:bg-zinc-900/60"
                }`}
              >
                <span className="flex items-center gap-2">
                  {opt.icon}
                  {opt.label}
                </span>
                {typeof opt.count === "number" && (
                  <span className="font-mono text-[11px] tabular-nums text-zinc-500">
                    {opt.count}
                  </span>
                )}
              </button>
            );
          })}
        </div>
      </div>

      {/* State Facets */}
      <div className="space-y-1.5">
        <div className="px-2 text-[11px] font-mono uppercase tracking-wider text-zinc-500">
          Status
        </div>
        <div className="space-y-0.5">
          {stateOptions.map((opt) => {
            const active = stateFilter === opt.id;
            return (
              <button
                key={opt.id}
                type="button"
                onClick={() => onChangeState(opt.id)}
                className={`w-full flex items-center justify-between px-2.5 py-1.5 rounded-md text-xs transition-colors ${
                  active
                    ? "bg-zinc-800/90 text-zinc-100 font-medium"
                    : "text-zinc-400 hover:text-zinc-200 hover:bg-zinc-900/60"
                }`}
              >
                <span className="flex items-center gap-2">
                  <span className={`h-1.5 w-1.5 rounded-full ${opt.dotColor}`} />
                  {opt.label}
                </span>
                {typeof opt.count === "number" && (
                  <span className="font-mono text-[11px] tabular-nums text-zinc-500">
                    {opt.count}
                  </span>
                )}
              </button>
            );
          })}
        </div>
      </div>

      {/* Retrieval Contract Card */}
      <div className="p-3 rounded-lg bg-zinc-900/50 border border-zinc-800/80 space-y-2 text-[11px] text-zinc-400">
        <div className="flex items-center gap-1.5 font-mono text-zinc-300">
          <CheckCircle2 className="h-3.5 w-3.5 text-emerald-400" />
          Grounding Policy
        </div>
        <p className="leading-relaxed text-zinc-500">
          Matches below the calibrated semantic floor are discarded before LLM synthesis to prevent hallucinated duplicates.
        </p>
      </div>
    </aside>
  );
}