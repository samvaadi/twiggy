import type { NextFunction, Request, Response } from "express";

/**
 * Open CORS, so the Genie web app and browser-based MCP clients can connect.
 * Safe here because auth is a bearer token in a header, never a cookie: another
 * site cannot make a visitor's browser send it.
 */
export function cors(req: Request, res: Response, next: NextFunction) {
  res.setHeader("Access-Control-Allow-Origin", "*");
  res.setHeader("Access-Control-Expose-Headers", "WWW-Authenticate, Mcp-Session-Id, Mcp-Protocol-Version");
  if (req.method !== "OPTIONS") return next();
  res.setHeader("Access-Control-Allow-Methods", "GET, POST, PUT, PATCH, DELETE, OPTIONS");
  res.setHeader("Access-Control-Allow-Headers", "Authorization, Content-Type, Accept, Mcp-Session-Id, Mcp-Protocol-Version, Last-Event-ID");
  res.setHeader("Access-Control-Max-Age", "86400");
  res.status(204).end();
}
