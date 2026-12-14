import { pgPool } from "./pg";
import { embedText, toPgVector } from "./embeddings";

export type MatchTier = "strong" | "moderate";

export interface SearchFilters {
  docType?: "all" | "issue" | "pr" | "code" | "review";
  state?: "any" | "open" | "closed" | "merged";
  limit?: number;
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
  byType: { issue: number; pr: number; code: number; review: number };
  byState: { open: number; closed: number; merged: number };
}

export interface HybridSearchResponse {
  results: RetrievedItem[];
  facets: FacetCounts;
  hasSufficientContext: boolean;
  latencyMs: number;
}

const QUERY_STOP_WORDS = new Set([
  "issue",
  "issues",
  "bug",
  "bugs",
  "error",
  "errors",
  "feature",
  "help",
  "problem",
  "fix",
  "how",
  "what",
  "why",
  "the",
  "and",
  "for",
  "with",
]);

// Convert user prompt into an OR-based tsquery so partial technical matches rank properly
function buildOrTsQuery(rawQuery: string): string {
  const tokens = rawQuery
    .toLowerCase()
    .replace(/[^a-z0-9_#-]+/g, " ")
    .trim()
    .split(/\s+/)
    .filter((w) => w.length >= 2 && !QUERY_STOP_WORDS.has(w))
    .slice(0, 15);

  if (tokens.length === 0)
   return "";
  return tokens.join(" | ");
}

// calibrated for bge-small-en-v1.5 cosine distribution (baseline noise sits ~0.42-0.54)
function classifyMatchTier(
  cosineSimilarity: number,
  keywordRank: number | null
): MatchTier | null {
  if (
    cosineSimilarity >= 0.74 ||
    (cosineSimilarity >= 0.67 && keywordRank !== null && keywordRank <= 10)
  ) {
    return "strong";
  }
  if (
    cosineSimilarity >= 0.58 ||
    (cosineSimilarity >= 0.53 && keywordRank !== null && keywordRank <= 5)
  ) {
    return "moderate";
  }
  return null; // Reject irrelevant matches
}

export async function getRepoFacetCounts(repoId: string): Promise<FacetCounts> {
  const res = await pgPool.query(
    `SELECT
      COUNT(*)::int AS total,
      COUNT(*) FILTER (WHERE doc_type = 'issue')::int AS issue_count,
      COUNT(*) FILTER (WHERE doc_type = 'pr')::int AS pr_count,
      COUNT(*) FILTER (WHERE doc_type = 'code')::int AS code_count,
      COUNT(*) FILTER (WHERE doc_type = 'review')::int AS review_count,
      COUNT(*) FILTER (WHERE state = 'open')::int AS open_count,
      COUNT(*) FILTER (WHERE state = 'closed')::int AS closed_count,
      COUNT(*) FILTER (WHERE state = 'merged')::int AS merged_count
     FROM repo_items
     WHERE repo_id = $1`,
    [repoId]
  );

  const row = res.rows[0] ?? {};
  return {
    total: row.total ?? 0,
    byType: {
      issue: row.issue_count ?? 0,
      pr: row.pr_count ?? 0,
      code: row.code_count ?? 0,
      review: row.review_count ?? 0,
    },
    byState: {
      open: row.open_count ?? 0,
      closed: row.closed_count ?? 0,
      merged: row.merged_count ?? 0,
    },
  };
}

export async function hybridSearchRepo(
  repoId: string,
  query: string,
  filters: SearchFilters = {}
): Promise<HybridSearchResponse> {
  const startTime = performance.now();
  const limit = Math.min(filters.limit ?? 6, 20);
  const docType =
    filters.docType && filters.docType !== "all" ? filters.docType : null;
  const state =
    filters.state && filters.state !== "any" ? filters.state : null;
//convert query to embedding vector 
  const queryVec = await embedText(query);
  //nd serialize the embedding vector to a PostgreSQL-compatible format
  const vecLiteral = toPgVector(queryVec);
  // tsquery is a PostgreSQL full-text search query that uses an OR-based approach to match any of the tokens in the user query. This is done to ensure that partial technical matches are ranked properly in the search results.
  const orTsQuery = buildOrTsQuery(query);

  const [searchRes, facets] = await Promise.all([
    pgPool.query(
      `WITH filtered AS (
        SELECT
          id, repo_id, doc_type, item_number, state, title, body,
          author, labels, changed_files, comments_count, html_url,
          created_at, updated_at, embedding, tsv
        FROM repo_items
        WHERE repo_id = $1
          AND ($3::text IS NULL OR doc_type = $3)
          AND ($4::text IS NULL OR state = $4)
      ),
      semantic AS (
        SELECT
          id,
          (1 - (embedding <=> $2::vector)) AS cosine_sim,
          ROW_NUMBER() OVER (ORDER BY embedding <=> $2::vector ASC) AS rank
        FROM filtered
        ORDER BY embedding <=> $2::vector ASC
        LIMIT 30
      ),
      ts_q AS (
        SELECT CASE
          WHEN $5::text = '' THEN ''::tsquery
          ELSE to_tsquery('english', $5)
        END AS q
      ),
      keyword AS (
        SELECT
          f.id,
          ROW_NUMBER() OVER (ORDER BY ts_rank_cd(f.tsv, ts_q.q) DESC) AS rank
        FROM filtered f, ts_q
        WHERE ts_q.q <> ''::tsquery
          AND f.tsv @@ ts_q.q
        ORDER BY ts_rank_cd(f.tsv, ts_q.q) DESC
        LIMIT 30
      ),
      fused AS (
        SELECT
          COALESCE(s.id, k.id) AS id,
          COALESCE(s.cosine_sim, 0) AS cosine_sim,
          s.rank AS semantic_rank,
          k.rank AS keyword_rank,
          (
            COALESCE(1.0 / (60 + s.rank), 0.0) +
            COALESCE(1.0 / (60 + k.rank), 0.0)
          ) AS rrf_score
        FROM semantic s
        FULL OUTER JOIN keyword k ON s.id = k.id
      )
      SELECT
        f.id, f.repo_id, f.doc_type, f.item_number, f.state, f.title, f.body,
        f.author, f.labels, f.changed_files, f.comments_count, f.html_url,
        f.created_at, f.updated_at,
        fused.cosine_sim,
        fused.semantic_rank::int,
        fused.keyword_rank::int,
        fused.rrf_score::float
      FROM fused
      JOIN filtered f ON f.id = fused.id
      ORDER BY fused.rrf_score DESC
      LIMIT 15`,
      [repoId, vecLiteral, docType, state, orTsQuery]
    ),
    getRepoFacetCounts(repoId),
  ]);

  const results: RetrievedItem[] = [];

  for (const row of searchRes.rows) {
    const cosineSimilarity = Number(row.cosine_sim ?? 0);
    const semanticRank = row.semantic_rank ?? null;
    const keywordRank = row.keyword_rank ?? null;
    const rrfScore = Number(row.rrf_score ?? 0);

    const matchTier = classifyMatchTier(cosineSimilarity, keywordRank);
    if (!matchTier)
     continue; // Drop irrelevant noise results

    results.push({
      id: row.id,
      repoId: row.repo_id,
      docType: row.doc_type,
      itemNumber: row.item_number,
      state: row.state,
      title: row.title,
      body: row.body,
      author: row.author,
      labels: row.labels ?? [],
      changedFiles: row.changed_files ?? [],
      commentsCount: row.comments_count ?? 0,
      htmlUrl: row.html_url,
      createdAt: row.created_at ? new Date(row.created_at).toISOString() : null,
      updatedAt: row.updated_at ? new Date(row.updated_at).toISOString() : null,
      cosineSimilarity,
      semanticRank,
      keywordRank,
      rrfScore,
      matchTier,
    });

    if (results.length >= limit) break;
  }

  return {
    results,
    facets,
    hasSufficientContext: results.length > 0,
    latencyMs: Math.round(performance.now() - startTime),
  };
}