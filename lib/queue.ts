import { Queue } from "bullmq";
import { createRedisConnection } from "./redis";

export interface IngestP0JobData {
  owner: string;
  repo: string;
  forceFull?: boolean;
}

export const ingestP0Queue = new Queue<IngestP0JobData>("repo-ingest-p0", {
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
  const repoId = `${owner}/${repo}`;
  return ingestP0Queue.add(
    "ingest-p0",
    { owner, repo, forceFull },
    { jobId: `p0-${owner}-${repo}-${Date.now()}` }
  );
}