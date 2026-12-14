import { NextRequest } from "next/server";
import type { RetrievedItem } from "@/lib/retrieval";


export async function POST(req: NextRequest) {
  const { query, repoId, results } = (await req.json()) as {
    query: string;
    repoId: string;
    results: RetrievedItem[];
  };

  // Hard server-side guardrail against hallucinating on empty retrieval
  if (!results || results.length === 0) {
    return new Response(
      "Insufficient repository evidence found to synthesize a triage brief. Try broadening your filter or describing specific error symptoms.",
      { status: 200, headers: { "Content-Type": "text/plain; charset=utf-8" } }
    );
  }

  const evidenceContext = results
    .slice(0, 6)
    .map((item, idx) => {
      const tag = `SRC-${idx + 1}`;
      const labelStr = item.labels.length ? item.labels.join(", ") : "none";
      return [
        `[${tag}] ${item.docType.toUpperCase()} #${item.itemNumber ?? "N/A"} | State: ${item.state} | Match Tier: ${item.matchTier.toUpperCase()} | Labels: ${labelStr}`,
        `Title: ${item.title}`,
        `Excerpt: ${item.body.slice(0, 900)}`,
      ].join("\n");
    })
    .join("\n\n---\n\n");

 const systemPrompt = `You are RepoLens, an evidence-first GitHub issue and PR triage assistant for ${repoId}.
Your job is to synthesize ONLY what is explicitly supported by the retrieved repository sources below.

STRICT RULES:
1. Every bullet point MUST end with square-bracket source citations like [SRC-1] or [SRC-1] [SRC-2]. NEVER use parentheses like (SRC-1).
2. NEVER invent file paths, function names, PR numbers, or root causes not explicitly present in the provided sources.
3. NEVER state percentage duplicate probabilities (e.g. do not say "85% duplicate"). Instead describe overlap qualitatively ("Strong overlap with [SRC-1]").
4. Format your response cleanly using ONLY these 3 section headers and concise "-" bullets:

**Potential Duplicates & Related History**
- ... [SRC-1]

**Observed Symptom & Context**
- ... [SRC-1]

**Recommended Next Step**
- ... [SRC-1]`;


  const groqRes = await fetch("https://api.groq.com/openai/v1/chat/completions", {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Authorization: `Bearer ${process.env.GROQ_API_KEY}`,
    },
    body: JSON.stringify({
      model: "openai/gpt-oss-120b",
      temperature: 0.15,
      max_tokens: 550,
      stream: true,
      messages: [
        { role: "system", content: systemPrompt },
        {
          role: "user",
          content: `Incoming Issue / Query:\n"${query}"\n\nRetrieved Repository Evidence:\n\n${evidenceContext}`,
        },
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