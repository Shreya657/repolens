import crypto from "crypto";

export interface RawRepoItem {
  id: string;
  repoId: string;
  docType: "issue" | "pr";
  itemNumber: number;
  state: "open" | "closed" | "merged";
  title: string;
  body: string;
  author: string;
  labels: string[];
  changedFiles: string[];
  commentsCount: number;
  htmlUrl: string;
  contentHash: string;
  createdAt: string;
  updatedAt: string;
  embeddingText: string;
}

function getHeaders(): HeadersInit {
  const headers: HeadersInit = {
    Accept: "application/vnd.github+json",
    "User-Agent": "RepoLens-Triage-Engine",
  };
  if (process.env.GITHUB_TOKEN) {
    headers.Authorization = `Bearer ${process.env.GITHUB_TOKEN}`;
  }
  return headers;
}

export function computeContentHash(parts: string[]): string {
  return crypto.createHash("sha256").update(parts.join("|")).digest("hex");
}

export function buildEmbeddingText(item: {
  docType: string;
  itemNumber: number;
  state: string;
  labels: string[];
  title: string;
  body: string;
  changedFiles?: string[];
}): string {
  const labelStr = item.labels.length ? item.labels.join(", ") : "none";
  const filesLine =
    item.changedFiles && item.changedFiles.length > 0
      ? `\nChanged Files: ${item.changedFiles.slice(0, 12).join(", ")}`
      : "";
  return [
    `[${item.docType.toUpperCase()} #${item.itemNumber}] [STATE: ${item.state}] [LABELS: ${labelStr}]${filesLine}`,
    `Title: ${item.title}`,
    `Description: ${item.body.slice(0, 1500)}`,
  ].join("\n");
}

export async function fetchPrChangedFiles(
  owner: string,
  repo: string,
  prNumber: number
): Promise<string[]> {
  try {
    const url = `https://api.github.com/repos/${encodeURIComponent(owner)}/${encodeURIComponent(
      repo
    )}/pulls/${prNumber}/files?per_page=100`;
    const res = await fetch(url, { headers: getHeaders() });
    if (!res.ok) return [];
    const files = await res.json();
    if (!Array.isArray(files)) return [];
    return files
      .map((f: { filename?: string }) => f.filename ?? "")
      .filter(Boolean);
  } catch {
    return [];
  }
}

export async function fetchRepoP0Items(
  owner: string,
  repo: string,
  options: { maxPages?: number; since?: string | null } = {}
): Promise<RawRepoItem[]> {
  const maxPages = options.maxPages ?? 2; // up to 200 recent issues/PRs for fast P0
  const repoId = `${owner}/${repo}`;
  const collected: RawRepoItem[] = [];

  for (let page = 1; page <= maxPages; page++) {
    const url = new URL(`https://api.github.com/repos/${owner}/${repo}/issues`);
    url.searchParams.set("state", "all");
    url.searchParams.set("per_page", "100");
    url.searchParams.set("page", String(page));
    url.searchParams.set("sort", "updated");
    url.searchParams.set("direction", "desc");
    if (options.since) {
      url.searchParams.set("since", options.since);
    }

    const res = await fetch(url.toString(), { headers: getHeaders() });
    if (!res.ok) {
      const errText = await res.text();
      throw new Error(`GitHub API error (${res.status}): ${errText}`);
    }

    const data = await res.json();
    if (!Array.isArray(data) || data.length === 0) break;

    for (const raw of data) {
      const isPr = Boolean(raw.pull_request);
      const docType: "issue" | "pr" = isPr ? "pr" : "issue";
      const state: "open" | "closed" | "merged" =
        isPr && raw.pull_request?.merged_at
          ? "merged"
          : raw.state === "closed"
          ? "closed"
          : "open";

      const title = raw.title ?? "(No title)";
      const body = (raw.body ?? "").trim();
      const labels: string[] = Array.isArray(raw.labels)
        ? raw.labels.map((l: { name?: string }) => l.name ?? "").filter(Boolean)
        : [];

      const contentHash = computeContentHash([
        title,
        body,
        state,
        raw.updated_at ?? "",
      ]);

      collected.push({
        id: `${repoId}#${docType}-${raw.number}`,
        repoId,
        docType,
        itemNumber: raw.number,
        state,
        title,
        body,
        author: raw.user?.login ?? "unknown",
        labels,
        changedFiles: [],
        commentsCount: raw.comments ?? 0,
        htmlUrl: raw.html_url,
        contentHash,
        createdAt: raw.created_at,
        updatedAt: raw.updated_at,
        embeddingText: buildEmbeddingText({
          docType,
          itemNumber: raw.number,
          state,
          labels,
          title,
          body,
        }),
      });
    }

    if (data.length < 100) break;
  }

  // up to 40 most recent PRs with their exact changed_files in batches of 8
  const prItems = collected.filter((item) => item.docType === "pr").slice(0, 40);
  const BATCH_SIZE = 8;
  for (let i = 0; i < prItems.length; i += BATCH_SIZE) {
    const batch = prItems.slice(i, i + BATCH_SIZE);
    await Promise.all(
      batch.map(async (pr) => {
        const files = await fetchPrChangedFiles(owner, repo, pr.itemNumber);
        if (files.length > 0) {
          pr.changedFiles = files;
          pr.embeddingText = buildEmbeddingText({
            docType: pr.docType,
            itemNumber: pr.itemNumber,
            state: pr.state,
            labels: pr.labels,
            title: pr.title,
            body: pr.body,
            changedFiles: files,
          });
        }
      })
    );
  }

  return collected;
}

export async function fetchSingleRepoItem(
  owner: string,
  repo: string,
  docType: "issue" | "pr",
  itemNumber: number
): Promise<RawRepoItem | null> {
  const repoId = `${owner}/${repo}`;
  const url = `https://api.github.com/repos/${encodeURIComponent(owner)}/${encodeURIComponent(
    repo
  )}/issues/${itemNumber}`;

  const res = await fetch(url, { headers: getHeaders() });
  if (res.status === 404) return null;
  if (!res.ok) {
    const errText = await res.text();
    throw new Error(`GitHub API error (${res.status}): ${errText}`);
  }

  const raw = await res.json();
  const isPr = Boolean(raw.pull_request);
  const resolvedType: "issue" | "pr" = isPr ? "pr" : docType;
  const state: "open" | "closed" | "merged" =
    isPr && raw.pull_request?.merged_at
      ? "merged"
      : raw.state === "closed"
      ? "closed"
      : "open";

  const title = raw.title ?? "(No title)";
  const body = (raw.body ?? "").trim();
  const labels: string[] = Array.isArray(raw.labels)
    ? raw.labels.map((l: { name?: string }) => l.name ?? "").filter(Boolean)
    : [];

  const changedFiles =
    resolvedType === "pr" ? await fetchPrChangedFiles(owner, repo, itemNumber) : [];

  const contentHash = computeContentHash([
    title,
    body,
    state,
    raw.updated_at ?? "",
    changedFiles.join(","),
  ]);

  return {
    id: `${repoId}#${resolvedType}-${raw.number}`,
    repoId,
    docType: resolvedType,
    itemNumber: raw.number,
    state,
    title,
    body,
    author: raw.user?.login ?? "unknown",
    labels,
    changedFiles,
    commentsCount: raw.comments ?? 0,
    htmlUrl: raw.html_url,
    contentHash,
    createdAt: raw.created_at,
    updatedAt: raw.updated_at,
    embeddingText: buildEmbeddingText({
      docType: resolvedType,
      itemNumber: raw.number,
      state,
      labels,
      title,
      body,
      changedFiles,
    }),
  };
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
  | { kind: "valid_github_issue"; owner: string; repo: string; issueNumber: number }
  | { kind: "invalid_input"; reason: string }
  | { kind: "plain_text"; text: string };

export function classifySearchInput(raw: string): InputClassification {
  const trimmed = raw.trim();

  if (!trimmed) {
    return { kind: "invalid_input", reason: "Enter a GitHub issue URL or describe a bug." };
  }

  if (trimmed.length > 2000) {
    return { kind: "invalid_input", reason: "Input is too long (max 2,000 characters)." };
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
        reason: "Malformed URL. Paste a valid https://github.com/owner/repo/issues/123 link.",
      };
    }

    if (parsedUrl.protocol !== "https:") {
      return {
        kind: "invalid_input",
        reason: "Only HTTPS github.com issue links are allowed.",
      };
    }

    if (parsedUrl.hostname !== "github.com" && parsedUrl.hostname !== "www.github.com") {
      return {
        kind: "invalid_input",
        reason: `Unsupported domain "${parsedUrl.hostname}". Only github.com issue links are allowed.`,
      };
    }

    if (/^\/[a-zA-Z0-9_.-]+\/[a-zA-Z0-9_.-]+\/pull\/\d+/i.test(parsedUrl.pathname)) {
      return {
        kind: "invalid_input",
        reason:
          "Pull request URLs are not accepted. Paste a GitHub Issue URL (/issues/123) or describe the bug in text.",
      };
    }

    const issueMatch = parsedUrl.pathname.match(
      /^\/([a-zA-Z0-9_.-]+)\/([a-zA-Z0-9_.-]+)\/issues\/([1-9]\d*)\/?$/
    );

    if (!issueMatch) {
      return {
        kind: "invalid_input",
        reason:
          "Only direct GitHub Issue URLs (https://github.com/owner/repo/issues/123) are accepted.",
      };
    }

    return {
      kind: "valid_github_issue",
      owner: issueMatch[1],
      repo: issueMatch[2],
      issueNumber: Number(issueMatch[3]),
    };
  }

  if (trimmed.length < 3) {
    return { kind: "invalid_input", reason: "Search query must be at least 3 characters." };
  }

  return { kind: "plain_text", text: trimmed };
}



export async function fetchSingleGitHubIssue(
  owner: string,
  repo: string,
  issueNumber: number
): Promise<GitHubIssueDetail> {
  const url = `https://api.github.com/repos/${encodeURIComponent(owner)}/${encodeURIComponent(
    repo
  )}/issues/${issueNumber}`;

  const res = await fetch(url, { headers: getHeaders() });

  if (res.status === 404) {
    throw new Error(
      `#${issueNumber} was not found in ${owner}/${repo} (or repository is private).`
    );
  }
  if (!res.ok) {
    const errText = await res.text();
    throw new Error(`GitHub API error (${res.status}): ${errText}`);
  }

  const data = await res.json();
  const isPullRequest = Boolean(data.pull_request);
  const state =
    isPullRequest && data.pull_request?.merged_at
      ? "merged"
      : data.state ?? "open";

  return {
    repoId: `${owner}/${repo}`,
    owner,
    repo,
    issueNumber: data.number,
    title: data.title ?? "(No title)",
    body: (data.body ?? "").trim(),
    state,
    author: data.user?.login ?? "unknown",
    labels: Array.isArray(data.labels)
      ? data.labels.map((l: { name?: string }) => l.name ?? "").filter(Boolean)
      : [],
    htmlUrl: data.html_url,
    isPullRequest,
  };
}