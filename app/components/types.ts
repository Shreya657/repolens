export type MatchTier = "strong" | "moderate";

export interface RepoRecord {
  id: string;
  owner: string;
  name: string;
  status: string;
  issues_count: number;
  prs_count: number;
  last_synced_at: string | null;
  error_message: string | null;
}

export interface IngestProgress {
  status: string;
  message: string;
  fetched?: number;
  total?: number;
}

export interface RetrievedItem {
  id: string;
  repoId: string;
  docType: string;
  itemNumber: number | null;
  state: string | null;
  title: string;
  body: string;
  author: string | null;
  labels: string[];
  changedFiles: string[];
  commentsCount: number;
  htmlUrl: string;
  createdAt: string | null;
  updatedAt: string | null;
  cosineSimilarity: number;
  semanticRank: number | null;
  keywordRank: number | null;
  rrfScore: number;
  matchTier: MatchTier;
}

export interface FacetCounts {
  total: number;
  byType: { issue: number; pr: number; review: number };
  byState: { open: number; closed: number; merged: number };
}

export interface GitHubIssueDetail {
  repoId: string;
  owner: string;
  repo: string;
  issueNumber: number;
  title: string;
  body: string;
  state: string;
  author: string;
  labels: string[];
  htmlUrl: string;
  isPullRequest: boolean;
}

export type InputClassification =
  | {
      kind: "valid_github_issue";
      owner: string;
      repo: string;
      issueNumber: number;
      isPullRequest: boolean;
    }
  | { kind: "invalid_input"; reason: string }
  | { kind: "plain_text"; text: string };

export function classifySearchInput(raw: string): InputClassification {
  const trimmed = raw.trim();

  if (!trimmed) {
    return {
      kind: "invalid_input",
      reason: "Enter a GitHub issue/PR URL or describe a bug.",
    };
  }

  if (trimmed.length > 2000) {
    return {
      kind: "invalid_input",
      reason: "Input is too long (max 2,000 characters).",
    };
  }

  const looksLikeUrl =
    /^[a-zA-Z][a-zA-Z0-9+.-]*:\/\//i.test(trimmed) ||
    /^(?:www\.)?[a-zA-Z0-9-]+\.[a-zA-Z]{2,}(?:\/|$)/i.test(trimmed);

  if (looksLikeUrl) {
    const withProtocol = /^[a-zA-Z][a-zA-Z0-9+.-]*:\/\//i.test(trimmed)
      ? trimmed
      : `https://${trimmed}`;

    let parsedUrl: URL;
    try {
      parsedUrl = new URL(withProtocol);
    } catch {
      return {
        kind: "invalid_input",
        reason:
          "Malformed URL. Paste a valid https://github.com/owner/repo/issues/123 or /pull/123 link.",
      };
    }

    if (parsedUrl.protocol !== "https:") {
      return {
        kind: "invalid_input",
        reason: "Only HTTPS github.com issue or PR links are allowed.",
      };
    }

    if (
      parsedUrl.hostname !== "github.com" &&
      parsedUrl.hostname !== "www.github.com"
    ) {
      return {
        kind: "invalid_input",
        reason: `Unsupported domain "${parsedUrl.hostname}". Only github.com issue/PR links are allowed.`,
      };
    }

    const pathMatch = parsedUrl.pathname.match(
      /^\/([a-zA-Z0-9_.-]+)\/([a-zA-Z0-9_.-]+)\/(issues|pull)\/([1-9]\d*)\/?$/
    );

    if (!pathMatch) {
      return {
        kind: "invalid_input",
        reason:
          "Only direct GitHub Issue or PR URLs (https://github.com/owner/repo/issues/123 or /pull/123) are accepted.",
      };
    }

    return {
      kind: "valid_github_issue",
      owner: pathMatch[1],
      repo: pathMatch[2],
      issueNumber: Number(pathMatch[4]),
      isPullRequest: pathMatch[3] === "pull",
    };
  }

  if (trimmed.length < 3) {
    return {
      kind: "invalid_input",
      reason: "Search query must be at least 3 characters.",
    };
  }

  return { kind: "plain_text", text: trimmed };
}