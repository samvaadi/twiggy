import { StreamableHTTPServerTransport } from "@modelcontextprotocol/sdk/server/streamableHttp.js";
import { Router } from "express";
import { requireAuth } from "../auth/middleware";
import type { Ctx } from "../context";
import { rateLimit } from "../lib/rateLimit";
import { buildMcpServer } from "./server";

/**
 * Streamable HTTP in stateless mode: each POST gets its own server and transport.
 * Nothing is held in memory between requests, so restarts, free-tier sleeping
 * and extra instances never break a connected client.
 */
export function mcpRouter(ctx: Ctx) {
  const r = Router();
  r.use(requireAuth(ctx.db), rateLimit({ name: "mcp", windowMs: 60_000, max: 300, key: (req) => req.user?.id }));

  r.post("/", async (req, res) => {
    const { server, repairBody } = buildMcpServer(ctx, req.user!.id);
    const transport = new StreamableHTTPServerTransport({ sessionIdGenerator: undefined, enableJsonResponse: true });
    res.on("close", () => {
      transport.close().catch(() => {});
      server.close().catch(() => {});
    });
    await server.connect(transport);
    await transport.handleRequest(req, res, repairBody(req.body));
  });

  // GET (server push) and DELETE (end session) only mean something with sessions. The spec's answer is 405.
  r.all("/", (_req, res) => {
    res.status(405).set("Allow", "POST").json({ jsonrpc: "2.0", error: { code: -32000, message: "Method not allowed. Use POST." }, id: null });
  });
  return r;
}
