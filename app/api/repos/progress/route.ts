import { NextRequest } from "next/server";
import Redis from "ioredis";



export async function GET(req: NextRequest) {
  const repoId = req.nextUrl.searchParams.get("repoId");
  if (!repoId) {
    return new Response("Missing repoId", { status: 400 });
  }

  const encoder = new TextEncoder();
  const sub = new Redis(process.env.REDIS_URL || "redis://localhost:6379");
  const channel = `repo:progress:${repoId}`;

  const stream = new ReadableStream({
    async start(controller) {
      let closed = false;

      const cleanup = () => {
        if (closed) return;
        closed = true;
        sub.unsubscribe(channel).finally(() => sub.quit());
        try {
          controller.close();
        } catch {
          // Already closed
        }
      };

      const sendEvent = (data: unknown) => {
        if (closed) return;
        controller.enqueue(encoder.encode(`data: ${JSON.stringify(data)}\n\n`));
      };

      await sub.subscribe(channel);
      sendEvent({ status: "connected", message: `Watching ${repoId}...` });

      sub.on("message", (_ch, message) => {
        try {
          const parsed = JSON.parse(message);
          sendEvent(parsed);
          if (parsed.status === "p0_ready" || parsed.status === "error") {
            cleanup();
          }
        } catch {
          // Ignore malformed event
        }
      });

      req.signal.addEventListener("abort", cleanup);
    },
  });

  return new Response(stream, {
    headers: {
      "Content-Type": "text/event-stream",
      "Cache-Control": "no-cache, no-transform",
      Connection: "keep-alive",
    },
  });
}