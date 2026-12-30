// Live pushes on /api/ws. A client sends {sub: "tape"} or {sub: "token:<address>"}; it then gets
// {t: "tape", trades} for every new trade and {t: "token", token, row, trades} when that token changes.
// Only the site's pages may connect (Origin), at most 8 connections per visitor and 2000 in all; a client that
// stops reading (over 1 MB waiting to be sent) is dropped.
import type { IncomingMessage } from "node:http";
import type { Duplex } from "node:stream";
import { WebSocketServer, type WebSocket } from "ws";
import { ourOrigin } from "./config.ts";
import { all } from "./db.ts";
import { clientIp, rateKey } from "./guard.ts";
import type { Change } from "./sync.ts";
import { norm } from "./chain.ts";
import { profiles, tokenByAddress, tokenOut, withQuote, type TradeRow } from "./views.ts";

const wss = new WebSocketServer({ noServer: true, maxPayload: 4096 });
const subs = new Map<WebSocket, Set<string>>();

const MAX_PER_IP = 8;
const MAX_ALL = 2000;
const MAX_BUFFERED = 1024 * 1024;
const perIp = new Map<string, number>();

/**
 * Browsers always send Origin, so this keeps other sites' pages off the feed. A request without one is not from a
 * browser page; it could claim any Origin anyway, so it is let in (the per-IP cap still holds).
 */
const originOk = (o: string | undefined) => o === undefined || ourOrigin(o);

const channelOf = (s: unknown): string | null => {
  if (s === "tape" || s === "stats") return s;
  const token = typeof s === "string" && s.startsWith("token:") ? norm(s.slice(6)) : "";
  return token ? `token:${token}` : null;
};

wss.on("connection", (ws, req: IncomingMessage) => {
  const ip = rateKey(clientIp(req));
  perIp.set(ip, (perIp.get(ip) ?? 0) + 1);
  subs.set(ws, new Set());
  (ws as WebSocket & { alive?: boolean }).alive = true;
  ws.on("pong", () => ((ws as WebSocket & { alive?: boolean }).alive = true));
  ws.on("message", (raw) => {
    let m: { sub?: unknown; unsub?: unknown };
    try {
      m = JSON.parse(String(raw));
    } catch {
      return;
    }
    const set = subs.get(ws)!;
    const add = channelOf(m.sub);
    if (add && set.size < 50) set.add(add);
    const del = channelOf(m.unsub);
    if (del) set.delete(del);
  });
  ws.on("close", () => {
    subs.delete(ws);
    const n = (perIp.get(ip) ?? 1) - 1;
    if (n > 0) perIp.set(ip, n);
    else perIp.delete(ip);
  });
  ws.on("error", () => ws.terminate());
});

// Drop clients that stopped answering pings.
setInterval(() => {
  for (const ws of subs.keys()) {
    const w = ws as WebSocket & { alive?: boolean };
    if (!w.alive) {
      ws.terminate();
      continue;
    }
    w.alive = false;
    ws.ping();
  }
}, 30_000).unref();

function refuse(socket: Duplex, status: string) {
  socket.end(`HTTP/1.1 ${status}\r\nConnection: close\r\nContent-Length: 0\r\n\r\n`);
  socket.destroy();
}

export function upgrade(req: IncomingMessage, socket: Duplex, head: Buffer) {
  if (!originOk(req.headers.origin)) return refuse(socket, "403 Forbidden");
  if (subs.size >= MAX_ALL) return refuse(socket, "503 Service Unavailable");
  if ((perIp.get(rateKey(clientIp(req))) ?? 0) >= MAX_PER_IP) return refuse(socket, "429 Too Many Requests");
  wss.handleUpgrade(req, socket, head, (ws) => wss.emit("connection", ws, req));
}

function sendTo(channel: string, msg: unknown) {
  let text: string | null = null;
  for (const [ws, set] of subs) {
    if (!set.has(channel) || ws.readyState !== ws.OPEN) continue;
    if (ws.bufferedAmount > MAX_BUFFERED) {
      ws.terminate(); // not reading: drop it rather than queue more
      continue;
    }
    ws.send((text ??= JSON.stringify(msg)));
  }
}

export function broadcast(c: Change) {
  if (!subs.size) return;
  const ids = c.trades.map((t) => t.id);
  const trades = ids.length
    ? withQuote(
        all<TradeRow & { name: string; symbol: string; image: string; quote: string }>(
          `SELECT t.*, k.name, k.symbol, k.image, k.quote, k.kind FROM trades t JOIN tokens k ON k.address = t.token WHERE t.id IN (${ids.map(() => "?").join(",")}) ORDER BY t.id`,
          ...ids,
        ),
      )
    : [];
  const p = profiles(trades.map((t) => t.trader));
  const withP = trades.map((t) => ({ ...t, profile: p.get(t.trader) ?? null, hidden: false }));
  if (withP.length) sendTo("tape", { t: "tape", trades: withP });
  for (const token of c.tokens) {
    const row = tokenByAddress(token);
    if (!row) continue;
    sendTo(`token:${token}`, { t: "token", token, row: tokenOut(row), trades: withP.filter((t) => t.token === token) });
  }
}
