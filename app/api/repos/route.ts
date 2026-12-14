import { NextRequest, NextResponse } from "next/server";
import { pgPool } from "@/lib/pg";
import { enqueueRepoP0 } from "@/lib/queue";

function parseGitHubRepo(input: string): { owner: string; repo: string } | null {
  const cleaned = input.trim().replace(/\.git$/, "").replace(/\/+$/, "");
  const urlMatch = cleaned.match(/github\.com\/([^/]+)\/([^/]+)/i);
  if (urlMatch) {
    return { owner: urlMatch[1], repo: urlMatch[2] };
  }
  const slugMatch = cleaned.match(/^([a-zA-Z0-9_.-]+)\/([a-zA-Z0-9_.-]+)$/);
  if (slugMatch) {
    return { owner: slugMatch[1], repo: slugMatch[2] };
  }
  return null;
}

export async function GET() {
  try {
    const res = await pgPool.query(
      `SELECT id, owner, name, status, issues_count, prs_count, code_chunks_count, last_synced_at, error_message
       FROM repos
       ORDER BY updated_at DESC`
    );
    return NextResponse.json({ repos: res.rows });
  } catch (err) {
    const msg = err instanceof Error ? err.message : "Failed to fetch repos";
    return NextResponse.json({ error: msg }, { status: 500 });
  }
}

export async function POST(req: NextRequest) {
  try {
    const body = await req.json();
    const parsed = parseGitHubRepo(body.repoUrl ?? "");
    if (!parsed) {
      return NextResponse.json(
        { error: "Enter a valid GitHub URL or owner/repo slug." },
        { status: 400 }
      );
    }

    const repoId = `${parsed.owner}/${parsed.repo}`
    await pgPool.query(
      `INSERT INTO repos (id, owner, name, status, updated_at)
       VALUES ($1, $2, $3, 'queued', NOW())
       ON CONFLICT (id) DO UPDATE SET status = 'queued', error_message = NULL, updated_at = NOW()`,
      [repoId, parsed.owner, parsed.repo]
    );

    const job = await enqueueRepoP0(parsed.owner, parsed.repo, Boolean(body.forceFull));
    return NextResponse.json({ repoId, jobId: job.id, status: "queued" });
  } catch (err) {

    const msg = err instanceof Error ? err.message : "Failed to enqueue repo";
    return NextResponse.json({ error: msg }, { status: 500 })
  }
}