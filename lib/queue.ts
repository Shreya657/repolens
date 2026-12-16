import { Queue } from "bullmq";
import { createRedisConnection } from "./redis";

export type RepoIngestJobData =
  | {
      kind?: "full_p0";
      owner: string;
      repo: string;
      forceFull?: boolean;
    }
  | {
      kind: "upsert_item" | "delete_item";
      owner: string;
      repo: string;
      docType: "issue" | "pr";
      itemNumber: number;
    };

export const ingestP0Queue = new Queue<RepoIngestJobData>("repo-ingest-p0", {
  connection: createRedisConnection(),
  defaultJobOptions: {
    attempts: 3,
    backoff: {
      type: "exponential",
      delay: 3000,
    },
    removeOnComplete: 50,
    removeOnFail: 50,
  },
});

export async function enqueueRepoP0(owner: string, repo: string, forceFull = false) {
  return ingestP0Queue.add(
    "ingest-p0",
    { kind: "full_p0", owner, repo, forceFull },
    { jobId: `p0-${owner}-${repo}-${Date.now()}` }
  );
}

export async function enqueueWebhookItemJob(params: {
  kind: "upsert_item" | "delete_item";
  owner: string;
  repo: string;
  docType: "issue" | "pr";
  itemNumber: number;
}) {
  const { kind, owner, repo, docType, itemNumber } = params;
  // jobId + 3s delay deduplicates rapid bursts (e.g., edited + labeled)
  const jobId = `wh-${kind}-${owner}-${repo}-${docType}-${itemNumber}`;

  const existing = await ingestP0Queue.getJob(jobId);
  if (existing) {
    const state = await existing.getState();
    if (state === "delayed" || state === "waiting") {
      await existing.remove();
    }
  }

  return ingestP0Queue.add(kind, params, {
    jobId,
    delay: 3000,
  });
}