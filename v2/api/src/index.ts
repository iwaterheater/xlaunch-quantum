// XLaunch server: copies the X Layer indexer into SQLite and serves the site, /api/*, /api/ws, /uploads/* and /img/*.
import { createReadStream, existsSync, statSync } from "node:fs";
import { createServer, type IncomingMessage, type ServerResponse } from "node:http";
import { startBurns } from "./burns.ts";
import { checkChain } from "./chain.ts";
import { CONFIG } from "./config.ts";
import { dispatch, send } from "./http.ts";
import { sendToGateway, serveImage } from "./ipfs.ts";
import { onMeta, startMeta } from "./meta.ts";
import { saveOutside, serveFace, startOutside } from "./outside.ts";
import { hasSite, serveSite } from "./page.ts";
import "./pin.ts";
import { onPrices, startPrices } from "./price.ts";
import "./proxy.ts";
import "./quantum.ts";
import { invalidateLists } from "./routes.ts";
import { startSettings } from "./settings.ts";
import { onChange, repriceTokens, startSync } from "./sync.ts";
import { invalidateStats } from "./views.ts";
import { broadcast, upgrade } from "./ws.ts";

const TYPES: Record<string, string> = { png: "image/png", jpg: "image/jpeg", gif: "image/gif", webp: "image/webp" };

// A stray error must not take the API, the sync and the live pushes down: log it and keep serving.
process.on("unhandledRejection", (e) => console.error("unhandled rejection:", (e as Error)?.stack ?? e));
// After an uncaught exception the process state is unknown: log it and exit, Docker starts a fresh one.
process.on("uncaughtException", (e) => {
  console.error("uncaught exception:", e?.stack ?? e);
  process.exit(1);
});

function serveUpload(path: string, method: string, res: ServerResponse) {
  const m = /^\/uploads\/([0-9a-f]{32})\.(png|jpg|gif|webp)$/.exec(path);
  const file = m ? `${CONFIG.uploadDir}/${m[1]}.${m[2]}` : "";
  const size = m && existsSync(file) ? statSync(file).size : -1;
  if (!m || size < 0) return send(res, 404, { error: "not found" });
  res.writeHead(200, {
    "content-type": TYPES[m[2]],
    "content-length": size,
    "cache-control": "public, max-age=31536000, immutable",
    "x-content-type-options": "nosniff",
  });
  if (method === "HEAD") return res.end();
  createReadStream(file)
    .on("error", () => res.destroy())
    .pipe(res);
}

async function answer(req: IncomingMessage, res: ServerResponse) {
  const url = new URL(req.url ?? "/", "http://x");
  const path = url.pathname;
  const reading = req.method === "GET" || req.method === "HEAD";
  // The previous site's addresses of pictures: its pages stay open in people's browsers after it is replaced.
  if (reading && path.startsWith("/api/logo/")) return serveImage(path.slice(10), Number(url.searchParams.get("w")), req, res);
  if (reading && path.startsWith("/ipfs/")) return sendToGateway(path.slice(6), res);
  if (path.startsWith("/api/")) {
    if (!(await dispatch(req, res))) send(res, 404, { error: "not found" });
    return;
  }
  if (!reading) return send(res, 405, { error: "method not allowed" }, { allow: "GET, HEAD" });
  if (path.startsWith("/uploads/")) return serveUpload(path, req.method!, res);
  if (path.startsWith("/img/who/")) return serveFace(path.slice(9), req, res);
  if (path.startsWith("/img/")) return serveImage(path.slice(5), Number(url.searchParams.get("w")), req, res);
  if (!(await serveSite(path, req, res))) send(res, 404, { error: "not found" });
}

const server = createServer(async (req, res) => {
  try {
    await answer(req, res);
  } catch (e) {
    if ((e as { code?: string }).code !== "ERR_INVALID_URL") console.error(req.method, req.url?.slice(0, 200), (e as Error)?.stack ?? e);
    if (res.headersSent) res.destroy();
    else send(res, (e as { code?: string }).code === "ERR_INVALID_URL" ? 400 : 500, { error: "server error" });
  }
});

server.on("upgrade", (req, socket, head) => {
  socket.on("error", () => socket.destroy());
  try {
    if (new URL(req.url ?? "/", "http://x").pathname === "/api/ws") return upgrade(req, socket, head);
  } catch {
    // a malformed URL: refuse below
  }
  socket.destroy();
});

const refreshLists = () => {
  invalidateStats();
  invalidateLists();
};
onChange((c) => {
  refreshLists();
  broadcast(c);
});
onMeta((token) => {
  invalidateLists();
  broadcast({ trades: [], tokens: new Set([token]) });
});
// Coins on a stock or USDC follow their pair's price in OKB between trades.
onPrices(() => {
  if (repriceTokens()) refreshLists();
});

// Docker stops a container with SIGTERM: finish what is being answered, then leave.
for (const sig of ["SIGTERM", "SIGINT"] as const)
  process.on(sig, () => {
    try {
      saveOutside();
    } catch (e) {
      console.error("calls: could not be handed over:", (e as Error).message);
    }
    server.close(() => process.exit(0));
    server.closeAllConnections();
    setTimeout(() => process.exit(0), 3000).unref();
  });

server.listen(CONFIG.port, CONFIG.host, async () => {
  console.log(`XLaunch on http://${CONFIG.host}:${CONFIG.port}${hasSite() ? "" : " (API only: no built site in STATIC_DIR)"}`);
  await checkChain().catch((e) => {
    console.error((e as Error).message);
    process.exit(1);
  });
  startSettings();
  startMeta();
  startBurns();
  startOutside();
  // Amounts are stored in OKB too, so the copy starts once the pairs have a price.
  await startPrices();
  startSync();
});
