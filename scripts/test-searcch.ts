import "dotenv/config";
import { hybridSearchRepo } from "../lib/retrieval";
import { pgPool } from "../lib/pg";

async function main() {
  const query =
    process.argv.slice(2).join(" ") ||
    "HTML entities inside markdown code blocks parsed incorrectly";

  console.log(`\nQuery: "${query}"\n`);

  const response = await hybridSearchRepo("microsoft/vscode", query, {
    docType: "all",
    state: "any",
    limit: 5,
  });

  console.log(`Latency: ${response.latencyMs}ms | Sufficient Context: ${response.hasSufficientContext}`);
  console.log(`Facets:`, response.facets);
  console.log("\n--- Top Hybrid RRF Matches ---");

  for (const item of response.results) {
    console.log(
      `[${item.matchTier.toUpperCase()}] ${item.docType.toUpperCase()} #${item.itemNumber} (${item.state}) — ${item.title}`
    );
    console.log(
      `   RRF: ${item.rrfScore.toFixed(5)} | Semantic Rank: ${item.semanticRank ?? "-"} (cos: ${item.cosineSimilarity.toFixed(3)}) | Keyword Rank: ${item.keywordRank ?? "-"}`
    );
    console.log(`   URL: ${item.htmlUrl}\n`);
  }

  await pgPool.end();
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});