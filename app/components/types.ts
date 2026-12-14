export type MatchTier = "strong" | "moderate";

export interface RepoRecord {
  id: string;
  owner: string;
  name: string;
  status: string;
  issues_count: number;
  prs_count: number;
  code_chunks_count: number;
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
  byType: { issue: number; pr: number; code: number; review: number };
  byState: { open: number; closed: number; merged: number };
}