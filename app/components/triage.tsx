"use client";

import React, { useEffect, useState } from "react";
import {
  AlertTriangle,
  Check,
  ChevronDown,
  ChevronUp,
  Copy,
  FileCheck2,
  Loader2,
} from "lucide-react";

interface TriageBriefProps {
  briefText: string;
  isStreaming: boolean;
  hasSufficientContext: boolean | null;
  latencyMs: number | null;
  onCitationClick: (srcNumber: number) => void;
}

export function TriageBrief({
  briefText,
  isStreaming,
  hasSufficientContext,
  latencyMs,
  onCitationClick,
}: TriageBriefProps) {
  const [isExpanded, setIsExpanded] = useState(true);
  const [copied, setCopied] = useState(false);

  const [mainBrief, maintainerComment] = briefText.split(
    "---MAINTAINER_COMMENT---"
  );

  useEffect(() => {
    if (isStreaming) setIsExpanded(true);
  }, [isStreaming]);

  if (hasSufficientContext === null && !isStreaming && !briefText) {
    return null;
  }

  if (hasSufficientContext === false) {
    return (
      <div className="rounded-xl bg-zinc-900/60 border border-amber-500/30 p-4 flex items-start gap-3">
        <AlertTriangle className="h-4 w-4 text-amber-400 mt-0.5 shrink-0" />
        <div className="space-y-1">
          <div className="text-xs font-mono font-medium text-amber-300">
            INSUFFICIENT REPOSITORY EVIDENCE
          </div>
          <p className="text-xs text-zinc-400 leading-relaxed">
            No indexed issues or pull requests cleared the calibrated similarity threshold for this query. Synthesis was skipped to prevent hallucinating unrelated history.
          </p>
        </div>
      </div>
    );
  }

  const renderInlineTokens = (text: string) => {
    const tokenRegex = /(\*\*[^*]+\*\*|`[^`]+`|[\[(]SRC-\d+[\])])/g;
    const parts = text.split(tokenRegex);

    return parts.map((part, idx) => {
      if (!part) return null;

      const srcMatch = part.match(/^[\[(]SRC-(\d+)[\])]$/);
      if (srcMatch) {
        const num = Number(srcMatch[1]);
        return (
          <button
            key={idx}
            type="button"
            onClick={() => onCitationClick(num)}
            className="inline-flex items-center mx-1 px-1.5 py-0.5 rounded bg-emerald-500/15 border border-emerald-500/40 text-emerald-300 font-mono text-[11px] leading-none hover:bg-emerald-500/25 transition-colors cursor-pointer align-baseline"
            title={`Jump to Evidence #${num}`}
          >
            SRC-{num}
          </button>
        );
      }

      if (part.startsWith("**") && part.endsWith("**") && part.length > 4) {
        return (
          <strong key={idx} className="font-semibold text-zinc-100">
            {part.slice(2, -2)}
          </strong>
        );
      }

      if (part.startsWith("`") && part.endsWith("`") && part.length > 2) {
        return (
          <code
            key={idx}
            className="px-1.5 py-0.5 mx-0.5 rounded bg-zinc-800/90 border border-zinc-700/80 text-emerald-300 font-mono text-xs"
          >
            {part.slice(1, -1)}
          </code>
        );
      }

      return <React.Fragment key={idx}>{part}</React.Fragment>;
    });
  };

  const renderStructuredBrief = (raw: string) => {
    const lines = raw.split("\n");
    const blocks: React.ReactNode[] = [];
    let currentBullets: string[] = [];

    const flushBullets = (keyPrefix: string) => {
      if (currentBullets.length === 0) return;
      blocks.push(
        <ul key={keyPrefix} className="space-y-2 pl-1">
          {currentBullets.map((bullet, bIdx) => (
            <li
              key={bIdx}
              className="flex items-start gap-2.5 text-sm text-zinc-300 leading-relaxed"
            >
              <span className="mt-2 h-1.5 w-1.5 rounded-full bg-emerald-400/80 shrink-0" />
              <span className="flex-1">{renderInlineTokens(bullet)}</span>
            </li>
          ))}
        </ul>
      );
      currentBullets = [];
    };

    lines.forEach((line, idx) => {
      const trimmed = line.trim();

      if (!trimmed) {
        flushBullets(`bullets-${idx}`);
        return;
      }

      const headingMatch =
        trimmed.match(/^#{1,3}\s+(.+)$/) ||
        trimmed.match(/^\*\*([^*]+)\*\*:?$/);

      if (headingMatch) {
        flushBullets(`bullets-before-h-${idx}`);
        blocks.push(
          <h3
            key={`heading-${idx}`}
            className="text-xs font-mono uppercase tracking-wider text-zinc-100 pt-2 first:pt-0 flex items-center gap-2"
          >
            <span className="h-3 w-0.5 bg-emerald-400 rounded-full" />
            {headingMatch[1].replace(/\*\*/g, "")}
          </h3>
        );
        return;
      }

      const bulletMatch = trimmed.match(/^[-*]\s+(.+)$/);
      if (bulletMatch) {
        currentBullets.push(bulletMatch[1]);
        return;
      }

      flushBullets(`bullets-before-p-${idx}`);
      blocks.push(
        <p key={`p-${idx}`} className="text-sm text-zinc-300 leading-relaxed">
          {renderInlineTokens(trimmed)}
        </p>
      );
    });

    flushBullets("bullets-end");
    return blocks;
  };

  const trimmedMain = (mainBrief ?? "").trim();
  const trimmedComment = (maintainerComment ?? "").trim();

  return (
    <section className="rounded-xl bg-zinc-900/70 border border-zinc-800 p-5">
      <div
        onClick={() => setIsExpanded((prev) => !prev)}
        className={`flex items-center justify-between gap-2 cursor-pointer select-none ${
          isExpanded ? "border-b border-zinc-800/80 pb-3 mb-4" : ""
        }`}
      >
        <div className="flex items-center gap-2">
          <FileCheck2 className="h-4 w-4 text-emerald-400" />
          <h2 className="text-xs font-mono uppercase tracking-wider text-zinc-200">
            Grounded Triage Brief
          </h2>
          {isStreaming && (
            <span className="inline-flex items-center gap-1 text-[11px] font-mono text-emerald-400">
              <Loader2 className="h-3 w-3 animate-spin" />
              synthesizing
            </span>
          )}
        </div>

        <div className="flex items-center gap-3">
          {latencyMs !== null && (
            <span className="text-[11px] font-mono text-zinc-500">
              retrieval {latencyMs}ms
            </span>
          )}
          <button
            type="button"
            onClick={(e) => {
              e.stopPropagation();
              setIsExpanded((prev) => !prev);
            }}
            className="p-1 rounded-md text-zinc-400 hover:text-zinc-100 hover:bg-zinc-800 transition-colors"
            title={isExpanded ? "Minimize brief" : "Expand brief"}
            aria-label={isExpanded ? "Minimize brief" : "Expand brief"}
          >
            {isExpanded ? (
              <ChevronUp className="h-4 w-4" />
            ) : (
              <ChevronDown className="h-4 w-4" />
            )}
          </button>
        </div>
      </div>

      {isExpanded && (
        <div className="space-y-3">
          {trimmedMain ? (
            renderStructuredBrief(trimmedMain)
          ) : (
            <span className="text-xs font-mono text-zinc-500">
              Reading verified evidence snippets...
            </span>
          )}

          {trimmedComment && (
            <div className="mt-4 pt-4 border-t border-zinc-800/80 space-y-2">
              <div className="flex items-center justify-between">
                <span className="text-[11px] font-mono uppercase tracking-wider text-zinc-400">
                  GitHub Maintainer Comment Draft
                </span>
                <button
                  type="button"
                  onClick={() => {
                    navigator.clipboard.writeText(trimmedComment);
                    setCopied(true);
                    setTimeout(() => setCopied(false), 2000);
                  }}
                  className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-md bg-zinc-800 hover:bg-zinc-700 border border-zinc-700 text-[11px] font-mono text-zinc-200 transition-colors"
                >
                  {copied ? (
                    <>
                      <Check className="h-3 w-3 text-emerald-400" />
                      Copied
                    </>
                  ) : (
                    <>
                      <Copy className="h-3 w-3" />
                      Copy Markdown
                    </>
                  )}
                </button>
              </div>
              <pre className="p-3 rounded-lg bg-zinc-950/90 border border-zinc-800 text-xs text-zinc-300 font-mono whitespace-pre-wrap leading-relaxed">
                {trimmedComment}
              </pre>
            </div>
          )}
        </div>
      )}
    </section>
  );
}