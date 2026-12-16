import { NextRequest, NextResponse } from "next/server";
import { enqueueWebhookItemJob } from "@/lib/queue";
import crypto from "crypto";




export async function POST(req: NextRequest) {
  const rawBody = await req.text();
  const signatureHeader = req.headers.get("x-relaydock-signature") ?? "";
//   const secret = process.env.RELAYDOCK_WEBHOOK_SECRET;

//   if (!secret) {
//     console.error("[Webhook] Missing RELAYDOCK_WEBHOOK_SECRET");
//     return NextResponse.json({ error: "Server misconfigured" }, { status: 500 });
//   }
  
//   const isValid = verifySignatureManual(rawBody, signatureHeader, secret);

//   if (!isValid) {
//     return NextResponse.json({ error: "Invalid webhook signature" }, { status: 401 });
//   }

  const githubEvent = req.headers.get("x-github-event");
  if (githubEvent === "ping") {
    return NextResponse.json({ ok: true, message: "pong" }, { status: 200 });
  }

  if (githubEvent !== "issues" && githubEvent !== "pull_request") {
    return NextResponse.json({ ok: true, ignored: githubEvent }, { status: 200 });
  }

  let payload: Record<string, any>;
  try {
    payload = JSON.parse(rawBody);
  } catch {
    return NextResponse.json({ error: "Invalid JSON payload" }, { status: 400 });
  }

  const fullName: string | undefined = payload.repository?.full_name;
  const [owner, repo] = fullName?.split("/") ?? [];
  const action: string | undefined = payload.action;

  const docType: "issue" | "pr" = githubEvent === "pull_request" ? "pr" : "issue";
  const itemNumber: number | undefined =
    docType === "pr"
      ? payload.pull_request?.number ?? payload.number
      : payload.issue?.number;

  if (!owner || !repo || !itemNumber) {
    return NextResponse.json({ error: "Missing repository or item number" }, { status: 400 });
  }

  const kind = action === "deleted" || action === "transferred" ? "delete_item" : "upsert_item";

  await enqueueWebhookItemJob({
      kind,
     owner,
     repo,
     docType,
    itemNumber: Number(itemNumber),
  });

  return NextResponse.json(
    {
      accepted: true,
      job: { kind, repo: `${owner}/${repo}`, docType, itemNumber },
    },
    { status: 202 }
  );
}