import type { Request, Response } from "express";

/** Landing page for people who open the server's address in a browser. Static: no database, no request data. */
const PAGE = `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>Twiggy API and MCP server</title>
<style>
  :root { color-scheme: light dark; }
  body { font: 16px/1.6 system-ui, sans-serif; max-width: 42rem; margin: 3rem auto; padding: 0 1rem; }
  code { font-family: ui-monospace, monospace; }
  pre { overflow-x: auto; padding: .75rem 1rem; border: 1px solid #8886; border-radius: 6px; }
</style>
</head>
<body>
<h1>Twiggy</h1>
<p>The server is running. It lets AI assistants search restaurants and order food over MCP.</p>
<h2>Connect</h2>
<ol>
  <li>Get a test token by sending a profile to <code>POST /api/eval/token</code>:
    <pre><code>{"diet": "veg", "allergens": ["peanut"], "city": "Bengaluru", "budget": 500}</code></pre></li>
  <li>Point an MCP client (Streamable HTTP) at <code>/mcp</code> on this address, with the header
    <code>Authorization: Bearer &lt;token&gt;</code>. Opening <code>/mcp</code> in a browser returns an error, because it needs a token.</li>
</ol>
<p><a href="https://github.com/samvaadi/twiggy#readme">Setup guide and source code</a> · <a href="/health">Health check</a></p>
</body>
</html>
`;

export function home(_req: Request, res: Response) {
  res.type("html").send(PAGE);
}
