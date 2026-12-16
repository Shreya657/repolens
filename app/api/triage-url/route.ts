import { NextRequest, NextResponse } from "next/server";
import {
  classifySearchInput,
  fetchPrChangedFiles,
  fetchSingleGitHubIssue,
} from "@/lib/github";
import { hybridSearchRepo, type SearchFilters } from "@/lib/retrieval";
import { pgPool } from "@/lib/pg";
import { enqueueRepoP0 } from "@/lib/queue";

const ALLOWED_DOC_TYPES = new Set(["all", "issue", "pr", "review"]);
const ALLOWED_STATES = new Set(["any", "open", "closed", "merged"]);

// Extract explicit source file paths mentioned in issue/PR text 
function extractMentionedPaths(text: string): string[] {
  const matches = text.match(
    /\b(?:[a-zA-Z0-9_.-]+\/)+[a-zA-Z0-9_.-]+\.(?:ts|tsx|js|jsx|py|go|rs|java|rb|sql|json|yaml|yml)\b/g
  );
  return matches ? Array.from(new Set(matches)).slice(0, 6) : [];
}

export async function POST(req: NextRequest) {
  try {
    const body = await req.json();
    const rawUrl = String(body.issueUrl ?? "").trim();

    if (rawUrl.length > 500) {
      return NextResponse.json(
        { error: "URL exceeds maximum allowed length." },
        { status: 400 }
      );
    }

    const classified = classifySearchInput(rawUrl);

    if (classified.kind !== "valid_github_issue") {
      return NextResponse.json(
        {
          error:
            classified.kind === "invalid_input"
              ? classified.reason
              : "Expected a GitHub issue or PR URL (https://github.com/owner/repo/issues/123 or /pull/123).",
        },
        { status: 400 }
      );
    }

    const issue = await fetchSingleGitHubIssue(
      classified.owner,
      classified.repo,
      classified.issueNumber
    );

    // If the target URL is a PR, also fetch its modified file paths to boost duplicate/related matching
    const prChangedFiles = issue.isPullRequest
      ? await fetchPrChangedFiles(issue.owner, issue.repo, issue.issueNumber)
      : [];

    // Check whether this repo is already indexed in Postgres
    const repoRes = await pgPool.query(
      `SELECT id, status FROM repos WHERE id = $1`,
      [issue.repoId]
    );

    let repoIndexed = false;
    let autoQueued = false;

    if (repoRes.rows.length === 0) {
      await pgPool.query(
        `INSERT INTO repos (id, owner, name, status, updated_at)
         VALUES ($1, $2, $3, 'queued', NOW())`,
        [issue.repoId, issue.owner, issue.repo]
      );
      await enqueueRepoP0(issue.owner, issue.repo, false);
      autoQueued = true;
    } else {
      repoIndexed = repoRes.rows[0].status === "p0_ready";
    }

    const mentionedPaths = Array.from(
      new Set([
        ...prChangedFiles.slice(0, 8),
        ...extractMentionedPaths(`${issue.title}\n${issue.body}`),
      ])
    ).slice(0, 8);

    const pathBoost =
      mentionedPaths.length > 0 ? `\nFiles: ${mentionedPaths.join(" ")}` : "";
    const searchQuery = `${issue.title}${pathBoost}\n${issue.body.slice(0, 700)}`.trim();

    const docType = ALLOWED_DOC_TYPES.has(body.docType)
      ? (body.docType as SearchFilters["docType"])
      : "all";
    const state = ALLOWED_STATES.has(body.state)
      ? (body.state as SearchFilters["state"])
      : "any";

    const searchData = await hybridSearchRepo(issue.repoId, searchQuery, {
      docType,
      state,
      limit: 6,
      excludeItemNumber: issue.issueNumber,
    });

    return NextResponse.json({
      issue,
      repoIndexed,
      autoQueued,
      ...searchData,
    });
  } catch (err) {
    const msg = err instanceof Error ? err.message : "Failed to triage GitHub URL";
    return NextResponse.json({ error: msg }, { status: 500 });
  }
}