import { NextRequest } from "next/server";
import type { RetrievedItem } from "@/lib/retrieval";
import type { GitHubIssueDetail } from "@/lib/github";

export async function POST(req: NextRequest) {
  const { query, repoId, results, targetIssue } = (await req.json()) as {
    query: string;
    repoId: string;
    results: RetrievedItem[];
    targetIssue?: GitHubIssueDetail | null;
  };

  if (!results || results.length === 0) {
    return new Response(
      "Insufficient repository evidence found to synthesize a triage brief. Try broadening your filter or describing specific error symptoms.",
      { status: 200, headers: { "Content-Type": "text/plain; charset=utf-8" } }
    );
  }

  const topResults = results.slice(0, 6);

  // Collect exact file paths modified in retrieved PRs
  const candidateFiles: Array<{ path: string; src: string; origin: string }> = [];
  const seenPaths = new Set<string>();

  topResults.forEach((item, idx) => {
    const tag = `SRC-${idx + 1}`;
    if (item.changedFiles?.length) {
      for (const fp of item.changedFiles.slice(0, 6)) {
        if (fp && !seenPaths.has(fp)) {
          seenPaths.add(fp);
          candidateFiles.push({
            path: fp,
            src: tag,
            origin: `PR #${item.itemNumber ?? "N/A"}`,
          });
        }
      }
    }
  });

  const evidenceContext = topResults
    .map((item, idx) => {
      const tag = `SRC-${idx + 1}`;
      const labelStr = item.labels.length ? item.labels.join(", ") : "none";
      const filesStr = item.changedFiles.length
        ? `\nChanged Files: ${item.changedFiles.slice(0, 10).join(", ")}`
        : "";
      return [
        `[${tag}] ${item.docType.toUpperCase()} #${item.itemNumber ?? "N/A"} | State: ${item.state} | Match Tier: ${item.matchTier.toUpperCase()} | Labels: ${labelStr}${filesStr}`,
        `Title: ${item.title}`,
        `Excerpt: ${item.body.slice(0, 900)}`,
      ].join("\n");
    })
    .join("\n\n---\n\n");

  const candidateFilesBlock =
    candidateFiles.length > 0
      ? `HISTORICAL PR FILE CHANGES FROM RETRIEVED SOURCES (List relevant files from this list under "Historically Related Files"):\n${candidateFiles
          .map((f) => `- \`${f.path}\` (modified in ${f.origin}) [${f.src}]`)
          .join("\n")}`
      : `HISTORICAL PR FILE CHANGES FROM RETRIEVED SOURCES: NONE (Output "- No historical PR file changes matched this symptom." with NO [SRC-N] citation under "Historically Related Files").`;

  const systemPrompt = `You are RepoLens, an evidence-first GitHub issue and PR triage assistant for ${repoId}.
Your job is to synthesize ONLY what is explicitly supported by the retrieved issues and pull requests below.

${candidateFilesBlock}

STRICT RULES:
1. In PART 1 (Internal Triage Brief), every bullet point that cites a source MUST end with square-bracket citations like [SRC-1] or [SRC-1] [SRC-2]. NEVER use parentheses like (SRC-1).
2. NEVER invent file paths, function names, PR numbers, or root causes not explicitly present in the provided sources.
3. In "Historically Related Files":
   - If HISTORICAL PR FILE CHANGES is non-empty, list the top 1–4 relevant backticked file paths from that list with their [SRC-N] tag and explain what the related PR changed in those files.
   - ONLY when HISTORICAL PR FILE CHANGES is NONE, output exactly: "- No historical PR file changes matched this symptom." (with NO [SRC-N] tags).
4. NEVER state percentage duplicate probabilities. Describe overlap qualitatively ("Strong overlap with [SRC-1]").
5. Output TWO parts separated by the exact delimiter line "---MAINTAINER_COMMENT---":

PART 1 (Internal Triage Brief):
**Potential Duplicates & Related History**
- ... [SRC-1]

**Historically Related Files**
- \`path/to/file.ts\` — modified in related PR #... [SRC-2]

**Observed Symptom & Context**
- ... [SRC-1]

**Recommended Next Step**
- ... [SRC-1]

---MAINTAINER_COMMENT---
PART 2 (GitHub-ready Markdown comment to post directly on the issue — reference real GitHub #numbers like #2280 and backticked file paths instead of [SRC-1], keep it polite, factual, and concise):
Thanks for reporting this! Looking through repository history, here is what relates to this issue:
- Related issue/PR: #... (brief factual context)
- Historically related files: \`path/to/file.ts\` (omit this bullet if none)
- Suggested next step: ...`;

  const userMessage = targetIssue
    ? `Target GitHub ${targetIssue.isPullRequest ? "PR" : "Issue"} #${targetIssue.issueNumber} (${targetIssue.htmlUrl}):\nTitle: ${targetIssue.title}\nLabels: ${targetIssue.labels.join(", ") || "none"}\nDescription:\n${targetIssue.body.slice(0, 1200)}\n\nRetrieved Repository Evidence:\n\n${evidenceContext}`
    : `Incoming Issue / Query:\n"${query}"\n\nRetrieved Repository Evidence:\n\n${evidenceContext}`;

  const groqRes = await fetch("https://api.groq.com/openai/v1/chat/completions", {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Authorization: `Bearer ${process.env.GROQ_API_KEY}`,
    },
    body: JSON.stringify({
      model: "openai/gpt-oss-120b",
      temperature: 0.15,
      max_tokens: 850,
      stream: true,
      messages: [
        { role: "system", content: systemPrompt },
        { role: "user", content: userMessage },
      ],
    }),
  });

  if (!groqRes.ok || !groqRes.body) {
    const errText = await groqRes.text();
    return new Response(`Groq API error: ${errText}`, { status: 502 });
  }

  const encoder = new TextEncoder();
  const decoder = new TextDecoder();

  const stream = new ReadableStream({
    async start(controller) {
      const reader = groqRes.body!.getReader();
      let buffer = "";

      while (true) {
        const { done, value } = await reader.read();
        if (done) break;

        buffer += decoder.decode(value, { stream: true });
        const lines = buffer.split("\n");
        buffer = lines.pop() ?? "";

        for (const line of lines) {
          const trimmed = line.trim();
          if (!trimmed.startsWith("data:")) continue;
          const dataStr = trimmed.slice(5).trim();
          if (dataStr === "[DONE]") {
            controller.close();
            return;
          }
          try {
            const json = JSON.parse(dataStr);
            const token = json.choices?.[0]?.delta?.content;
            if (token) {
              controller.enqueue(encoder.encode(token));
            }
          } catch {
            // Skip incomplete JSON frame
          }
        }
      }
      controller.close();
    },
  });

  return new Response(stream, {
    headers: {
      "Content-Type": "text/plain; charset=utf-8",
      "Cache-Control": "no-cache",
    },
  });
}