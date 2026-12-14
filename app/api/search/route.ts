import { NextRequest, NextResponse } from "next/server";
import { hybridSearchRepo, SearchFilters } from "@/lib/retrieval";
import { pgPool } from "@/lib/pg";
import { enqueueRepoP0 } from "@/lib/queue";

const STALE_THRESHOLD_MS = 60 * 60 * 1000; // 1 hour

export async function POST(req: NextRequest) {
  try {
    const body = await req.json();
    const repoId = String(body.repoId ?? "").trim();
    const query = String(body.query ?? "").trim();

    if (!repoId || !query) {
      return NextResponse.json(
        { error: "Both repoId and query are required." },
        { status: 400 }
      );
    }

    const filters: SearchFilters = {
      docType: body.docType ?? "all",
      state: body.state ?? "any",
      limit: body.limit ?? 8,
    };

    const data = await hybridSearchRepo(repoId, query, filters);

    // Check if index is stale (> 1 hour old) and queue a non-blocking background delta sync
    let autoSyncTriggered = false;
    const repoRes = await pgPool.query(
      `SELECT owner, name, status, last_synced_at FROM repos WHERE id = $1`,
      [repoId]
    );
    const repoRow = repoRes.rows[0];
    if (repoRow && repoRow.status !== "indexing_p0" && repoRow.status !== "queued") {
      const lastSynced = repoRow.last_synced_at ? new Date(repoRow.last_synced_at).getTime() : 0;
      if (Date.now() - lastSynced > STALE_THRESHOLD_MS) {
        await pgPool.query(`UPDATE repos SET status = 'queued', updated_at = NOW() WHERE id = $1`, [repoId]);
        await enqueueRepoP0(repoRow.owner, repoRow.name, false);
        autoSyncTriggered = true;
      }
    }

    return NextResponse.json({ ...data, autoSyncTriggered });
  } catch (err) {
    const msg = err instanceof Error ? err.message : "Search failed";
    return NextResponse.json({ error: msg }, { status: 500 });
  }
}