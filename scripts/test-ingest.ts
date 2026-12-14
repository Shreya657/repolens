import "dotenv/config";
import { enqueueRepoP0 } from "../lib/queue";

async function main() {
  const owner = process.argv[2] || "Shreya657";
  const repo = process.argv[3] || "shieldlimit";

  console.log(`Enqueueing P0 ingestion for ${owner}/${repo}...`);
  const job = await enqueueRepoP0(owner, repo);
  console.log(`Queued job ID: ${job.id}`);
  process.exit(0);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});