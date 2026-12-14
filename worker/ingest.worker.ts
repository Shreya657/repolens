import "dotenv/config";
import { Worker, Job } from "bullmq";
import { createRedisConnection, redisPub } from "../lib/redis";
import { fetchRepoP0Items, RawRepoItem } from "../lib/github";
import { embedBatch, toPgVector } from "../lib/embeddings";
import { pgPool } from "../lib/pg";
import type { IngestP0JobData } from "../lib/queue";

const yieldEventLoop = () =>
  new Promise<void>((resolve) => setImmediate(resolve));

async function publishProgress(
  repoId: string,
  payload: { status: string; message: string; progress?: number }
) {
  try {
    await redisPub.publish(`repo:progress:${repoId}`, JSON.stringify(payload));
  } catch {
    // Non-fatal if pub/sub hiccups
  }
}

async function bulkUpsertItems(items: RawRepoItem[], vectors: number[][]) {
  const CHUNK_SIZE = 25;

  for (let start = 0; start < items.length; start += CHUNK_SIZE) {
    const slice = items.slice(start, start + CHUNK_SIZE);
    const vecSlice = vectors.slice(start, start + CHUNK_SIZE);

    const values: unknown[] = [];
    const placeholders: string[] = [];

    slice.forEach((item, i) => {
      const base = i * 16;
      placeholders.push(
        `($${base + 1}, $${base + 2}, $${base + 3}, $${base + 4}, $${base + 5}, $${base + 6}, $${base + 7}, $${base + 8}, $${base + 9}, $${base + 10}, $${base + 11}, $${base + 12}, $${base + 13}, $${base + 14}, $${base + 15}, $${base + 16}::vector)`
      );
      values.push(
        item.id,
        item.repoId,
        item.docType,
        item.itemNumber,
        item.state,
        item.title,
        item.body,
        item.author,
        item.labels,
        item.changedFiles,
        item.commentsCount,
        item.htmlUrl,
        item.contentHash,
        item.createdAt,
        item.updatedAt,
        toPgVector(vecSlice[i])
      );
    });

    await pgPool.query(
      `INSERT INTO repo_items (
        id, repo_id, doc_type, item_number, state, title, body,
        author, labels, changed_files, comments_count, html_url,
        content_hash, created_at, updated_at, embedding
      ) VALUES ${placeholders.join(", ")}
      ON CONFLICT (id) DO UPDATE SET
        state = EXCLUDED.state,
        title = EXCLUDED.title,
        body = EXCLUDED.body,
        labels = EXCLUDED.labels,
        comments_count = EXCLUDED.comments_count,
        content_hash = EXCLUDED.content_hash,
        updated_at = EXCLUDED.updated_at,
        embedding = EXCLUDED.embedding`,
      values
    );
  }
}

const worker = new Worker<IngestP0JobData>(
  "repo-ingest-p0",
  async (job: Job<IngestP0JobData>) => {
    const { owner, repo, forceFull } = job.data;
    const repoId = `${owner}/${repo}`;
    console.log(`[Worker] Starting P0 ingestion for ${repoId}`);

    try {
      //  Ensure repo row exists and mark indexing_p0
      const existingRepoRes = await pgPool.query(
        `SELECT last_synced_at FROM repos WHERE id = $1`,
        [repoId]
      );
      const lastSyncedAt =
        !forceFull && existingRepoRes.rows[0]?.last_synced_at
          ? new Date(existingRepoRes.rows[0].last_synced_at).toISOString()
          : null;

      await pgPool.query(
        `INSERT INTO repos (id, owner, name, status, updated_at)
         VALUES ($1, $2, $3, 'indexing_p0', NOW())
         ON CONFLICT (id) DO UPDATE SET status = 'indexing_p0', error_message = NULL, updated_at = NOW()`,
        [repoId, owner, repo]
      );

      await publishProgress(repoId, {
        status: "indexing_p0",
        message: lastSyncedAt
          ? `Fetching delta issues & PRs since ${lastSyncedAt.slice(0, 10)}...`
          : `Fetching recent issues & PRs from GitHub...`,
        progress: 15,
      });

      // Fetch Issues & PRs from GitHub
      const fetchedItems = await fetchRepoP0Items(owner, repo, {
        maxPages: 2,
        since: lastSyncedAt,
      });

      //  Filter out items whose content_hash hasn't changed
      const existingHashesRes = await pgPool.query(
        `SELECT id, content_hash FROM repo_items WHERE repo_id = $1`,
        [repoId]
      );
      const existingHashes = new Map<string, string>(
        existingHashesRes.rows.map((r) => [r.id, r.content_hash])
      );

      const itemsToEmbed = fetchedItems.filter(
        (item) => existingHashes.get(item.id) !== item.contentHash
      );

      console.log(
        `[Worker] ${repoId}: fetched ${fetchedItems.length}, changed/new ${itemsToEmbed.length}`
      );

      await publishProgress(repoId, {
        status: "indexing_p0",
        message: `Embedding ${itemsToEmbed.length} new/updated items locally...`,
        progress: 45,
      });

      // Embed in 16-item batches while yielding to event loop so BullMQ lock renews
      if (itemsToEmbed.length > 0) {
        const allVectors: number[][] = [];
        const SUB_BATCH = 16;

        for (let i = 0; i < itemsToEmbed.length; i += SUB_BATCH) {
          const batchSlice = itemsToEmbed.slice(i, i + SUB_BATCH);
          const batchVecs = await embedBatch(
            batchSlice.map((item) => item.embeddingText),
            SUB_BATCH
          );
          allVectors.push(...batchVecs);
          await yieldEventLoop();
        }

        await publishProgress(repoId, {
          status: "indexing_p0",
          message: `Saving ${itemsToEmbed.length} vectors to PostgreSQL...`,
          progress: 80,
        });

        // 5. Bulk upsert into repo_items (25 rows per query)
        await bulkUpsertItems(itemsToEmbed, allVectors);
      }

      //  Recount totals & mark repo p0_ready
      const countsRes = await pgPool.query(
        `SELECT
          COUNT(*) FILTER (WHERE doc_type = 'issue')::int AS issues_count,
          COUNT(*) FILTER (WHERE doc_type = 'pr')::int AS prs_count
         FROM repo_items WHERE repo_id = $1`,
        [repoId]
      );
      const { issues_count, prs_count } = countsRes.rows[0];

      await pgPool.query(
        `UPDATE repos
         SET status = 'p0_ready',
             issues_count = $2,
             prs_count = $3,
             last_synced_at = NOW(),
             updated_at = NOW()
         WHERE id = $1`,
        [repoId, issues_count, prs_count]
      );

      await publishProgress(repoId, {
        status: "p0_ready",
        message: `Ready! Indexed ${issues_count} issues & ${prs_count} PRs.`,
        progress: 100,
      });

      console.log(
        `[Worker] Completed ${repoId}: ${issues_count} issues, ${prs_count} PRs`
      );
    } catch (err) {
      const msg = err instanceof Error ? err.message : "Unknown worker error";
      console.error(`[Worker] Failed ${repoId}:`, msg);
      await pgPool.query(
        `UPDATE repos SET status = 'error', error_message = $2, updated_at = NOW() WHERE id = $1`,
        [repoId, msg]
      );
      await publishProgress(repoId, { status: "error", message: msg });
      throw err;
    }
  },
  {
    connection: createRedisConnection(),
    concurrency: 1,
    lockDuration: 120_000,
  }
);

console.log("[Worker] RepoLens P0 Ingestion Worker listening on Redis...");