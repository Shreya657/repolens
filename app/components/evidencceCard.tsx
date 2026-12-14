"use client";

import React from "react";
import { ArrowUpRight, CircleDot, GitMerge, GitPullRequest, MessageSquare } from "lucide-react";
import type { RetrievedItem } from "./types";

interface EvidenceCardProps {
  item: RetrievedItem;
  index: number;
  highlighted: boolean;
}

export function EvidenceCard({ item, index, highlighted }: EvidenceCardProps) {
  const srcTag = `SRC-${index + 1}`;
  const isStrong = item.matchTier === "strong";

  const stateBadge = () => {
    if (item.state === "merged") {
      return (
        <span className="inline-flex items-center gap-1 text-[11px] font-mono text-indigo-300 bg-indigo-500/10 border border-indigo-500/30 px-2 py-0.5 rounded">
          <GitMerge className="h-3 w-3" />
          merged
        </span>
      );
    }
    if (item.state === "open") {
      return (
        <span className="inline-flex items-center gap-1 text-[11px] font-mono text-emerald-300 bg-emerald-500/10 border border-emerald-500/30 px-2 py-0.5 rounded">
          {item.docType === "pr" ? (
            <GitPullRequest className="h-3 w-3" />
          ) : (
            <CircleDot className="h-3 w-3" />
          )}
          open
        </span>
      );
    }
    return (
      <span className="inline-flex items-center gap-1 text-[11px] font-mono text-zinc-400 bg-zinc-800/80 border border-zinc-700/80 px-2 py-0.5 rounded">
        closed
      </span>
    );
  };

  return (
    <article
      id={`evidence-src-${index + 1}`}
      className={`rounded-xl border p-4 transition-all duration-300 ${
        highlighted
          ? "bg-zinc-900 border-emerald-500/60 ring-1 ring-emerald-500/30"
          : "bg-zinc-900/45 border-zinc-800/90 hover:border-zinc-700"
      }`}
    >
      {/* Top Metadata Row */}
      <div className="flex flex-wrap items-center justify-between gap-2 mb-2">
        <div className="flex flex-wrap items-center gap-2">
          <span className="font-mono text-[11px] font-semibold px-2 py-0.5 rounded bg-zinc-800 text-zinc-200 border border-zinc-700">
            {srcTag}
          </span>

          <span
            className={`font-mono text-[11px] px-2 py-0.5 rounded border ${
              isStrong
                ? "bg-emerald-500/10 text-emerald-300 border-emerald-500/30"
                : "bg-zinc-800/70 text-zinc-300 border-zinc-700/80"
            }`}
          >
            {isStrong ? "STRONG MATCH" : "MODERATE MATCH"}
          </span>

          {stateBadge()}

          <span className="font-mono text-xs text-zinc-400">
            {item.docType.toUpperCase()} #{item.itemNumber}
          </span>
        </div>

        {/* Retrieval Signal Breakdown (No raw RRF clutter) */}
        <div className="flex items-center gap-2 text-[11px] font-mono text-zinc-500">
          {item.semanticRank !== null && <span>sem #{item.semanticRank}</span>}
          {item.keywordRank !== null && <span>· kw #{item.keywordRank}</span>}
          <a
            href={item.htmlUrl}
            target="_blank"
            rel="noreferrer"
            className="inline-flex items-center gap-0.5 text-zinc-300 hover:text-white ml-1"
          >
            GitHub
            <ArrowUpRight className="h-3 w-3" />
          </a>
        </div>
      </div>

      {/* Title */}
      <h3 className="text-sm font-medium text-zinc-100 leading-snug mb-1.5">
        <a href={item.htmlUrl} target="_blank" rel="noreferrer" className="hover:underline">
          {item.title}
        </a>
      </h3>

      {/* Clean Body Excerpt */}
      <p className="text-xs text-zinc-400 line-clamp-3 leading-relaxed mb-3">
        {item.body || "No description body provided."}
      </p>

      {/* Bottom Footer: Author, Labels, Comments */}
      <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] text-zinc-500">
        <div className="flex flex-wrap items-center gap-1.5">
          {item.author && <span className="font-mono">@{item.author}</span>}
          {item.labels.slice(0, 4).map((label) => (
            <span
              key={label}
              className="px-1.5 py-0.2 rounded bg-zinc-800/80 border border-zinc-800 text-zinc-400 font-mono text-[10px]"
            >
              {label}
            </span>
          ))}
        </div>

        {item.commentsCount > 0 && (
          <span className="inline-flex items-center gap-1 font-mono">
            <MessageSquare className="h-3 w-3" />
            {item.commentsCount}
          </span>
        )}
      </div>
    </article>
  );
}