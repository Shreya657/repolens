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
}): string {
  const labelStr = item.labels.length ? item.labels.join(", ") : "none";
  return [
    `[${item.docType.toUpperCase()} #${item.itemNumber}] [STATE: ${item.state}] [LABELS: ${labelStr}]`,
    `Title: ${item.title}`,
    `Description: ${item.body.slice(0, 1500)}`,
  ].join("\n");
}

export async function fetchRepoP0Items(
  owner: string,
  repo: string,
  options: { maxPages?: number; since?: string | null } = {}
): Promise<RawRepoItem[]> {
  const maxPages = options.maxPages ?? 2; // Up to 200 recent issues/PRs for fast P0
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

  return collected;
}