// Calls: short public takes on a token by its holders, with likes and dislikes, a hall of the newest ones and the
// day's best callers (the "kings").
//
// Rules, the same the site states: only a wallet that holds the coin can call it; one call every COOLDOWN seconds per
// wallet (whatever the coin); 1 to MAX_LEN characters. A call can also go on the chart, for holders of at least
// CHART_MIN coins. A call keeps the price and market cap of the moment it was made; a call's "multiple" is the best
// price since then over that price.
import { SUPPLY } from "../../src/config/contracts.ts";
import { all, db, get, run } from "./db.ts";
import { LIMITS } from "./guard.ts";
import { addr, HttpError, int, isAddr, route } from "./http.ts";
import { mustViewer, viewer } from "./auth.ts";
import { norm } from "./chain.ts";
import { aggByToken, now, position, profiles, tokenByAddress, type TokenRow } from "./views.ts";

export const MAX_LEN = 280;
export const COOLDOWN = 120;
/** Coins a wallet must hold for its call to show on the chart (0.01% of supply). */
export const CHART_MIN = 100_000;
const PAGE = 50;

db.exec(`
CREATE TABLE IF NOT EXISTS calls (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  token TEXT NOT NULL,
  address TEXT NOT NULL,
  text TEXT NOT NULL,
  price REAL NOT NULL,
  mcap REAL NOT NULL,
  on_chart INTEGER NOT NULL DEFAULT 0,
  created_at INTEGER NOT NULL,
  hidden INTEGER NOT NULL DEFAULT 0
);
CREATE INDEX IF NOT EXISTS calls_token ON calls (token, id);
CREATE INDEX IF NOT EXISTS calls_address ON calls (address, id);
CREATE INDEX IF NOT EXISTS calls_created ON calls (created_at);
CREATE TABLE IF NOT EXISTS call_votes (
  call_id INTEGER NOT NULL,
  voter TEXT NOT NULL,
  vote INTEGER NOT NULL,
  at INTEGER NOT NULL,
  PRIMARY KEY (call_id, voter)
);
CREATE INDEX IF NOT EXISTS call_votes_voter ON call_votes (voter);
`);

interface CallRow {
  id: number;
  token: string;
  address: string;
  text: string;
  price: number;
  mcap: number;
  on_chart: number;
  created_at: number;
  hidden: number;
}

const mcapOf = (t: Pick<TokenRow, "price">) => t.price * SUPPLY;
const balanceOf = (token: string, holder: string) =>
  get<{ balance: number }>("SELECT balance FROM balances WHERE token = ? AND holder = ?", token, holder)?.balance ?? 0;
const cooldownLeft = (a: string) => {
  const last = get<{ at: number }>("SELECT MAX(created_at) at FROM calls WHERE address = ?", a)?.at ?? 0;
  return Math.max(0, last + COOLDOWN - now());
};

/** Likes, dislikes and likes in the last hour for these calls. */
function counts(ids: number[]) {
  const out = new Map<number, { likes: number; dislikes: number; likes_hour: number }>();
  if (!ids.length) return out;
  const hour = now() - 3600;
  for (let i = 0; i < ids.length; i += 500) {
    const part = ids.slice(i, i + 500);
    const rows = all<{ call_id: number; likes: number; dislikes: number; likes_hour: number }>(
      `SELECT call_id, SUM(vote = 1) likes, SUM(vote = -1) dislikes, SUM(vote = 1 AND at >= ?) likes_hour
       FROM call_votes WHERE call_id IN (${part.map(() => "?").join(",")}) GROUP BY call_id`,
      hour,
      ...part,
    );
    for (const r of rows) out.set(r.call_id, { likes: r.likes ?? 0, dislikes: r.dislikes ?? 0, likes_hour: r.likes_hour ?? 0 });
  }
  return out;
}

/** Calls as the site shows them: the caller's profile and position, the token, the votes. */
function out(rows: CallRow[]) {
  const tokens = new Map<string, TokenRow | undefined>();
  for (const r of rows) if (!tokens.has(r.token)) tokens.set(r.token, tokenByAddress(r.token));
  const p = profiles(rows.map((r) => r.address));
  const c = counts(rows.map((r) => r.id));
  const aggs = new Map<string, Map<string, ReturnType<typeof aggByToken>[number]>>();
  const agg = (token: string, trader: string) => {
    if (!aggs.has(token)) aggs.set(token, new Map(aggByToken(token).map((a) => [a.trader, a])));
    return aggs.get(token)!.get(trader);
  };
  return rows.map((r) => {
    const t = tokens.get(r.token);
    const bal = balanceOf(r.token, r.address);
    const ps = t ? position(agg(r.token, r.address), bal, t.price) : null;
    const total = SUPPLY;
    return {
      id: r.id,
      address: r.address,
      token: r.token,
      text: r.text,
      price: r.price,
      mcap: r.mcap,
      on_chart: !!r.on_chart,
      created_at: r.created_at,
      name: t?.name ?? "",
      symbol: t?.symbol ?? "",
      image: t?.image ?? "",
      graduated: t?.graduated ?? 0,
      mcap_now: t ? mcapOf(t) : 0,
      profile: p.get(r.address) ?? null,
      likes: c.get(r.id)?.likes ?? 0,
      dislikes: c.get(r.id)?.dislikes ?? 0,
      likes_hour: c.get(r.id)?.likes_hour ?? 0,
      position: ps
        ? {
            balance: bal,
            spent: ps.spent,
            received: ps.received,
            value: ps.value,
            unrealized: ps.unrealized,
            pnl: ps.pnl,
            pnlPct: ps.pnlPct,
            share: total > 0 ? (bal / total) * 100 : 0,
          }
        : null,
      hidden: false,
    };
  });
}

const tokenOr404 = (a: string) => {
  const t = tokenByAddress(addr(a));
  if (!t) throw new HttpError(404, "token not found", "not-found");
  return t;
};

// ---------- a token's calls ----------

route("GET", "/api/tokens/:a/calls", (r) => {
  const t = tokenOr404(r.params.a);
  return out(all<CallRow>("SELECT * FROM calls WHERE token = ? AND hidden = 0 ORDER BY id DESC LIMIT 200", t.address));
});

route("GET", "/api/tokens/:a/calls/eligibility", (r) => {
  const t = tokenOr404(r.params.a);
  const w = isAddr(r.query.get("address")) ? norm(r.query.get("address")!) : "";
  const balance = w ? balanceOf(t.address, w) : 0;
  return {
    balance,
    cooldown: w ? cooldownLeft(w) : 0,
    chartMin: CHART_MIN,
    chartEligible: balance >= CHART_MIN,
  };
});

route(
  "POST",
  "/api/tokens/:a/calls",
  async (r) => {
    const me = mustViewer(r);
    const t = tokenOr404(r.params.a);
    const body = await r.json<{ text?: unknown; onChart?: unknown }>();
    const text = typeof body.text === "string" ? body.text.trim().replace(/\r\n?/g, "\n").replace(/\n{3,}/g, "\n\n") : "";
    const len = [...text].length;
    if (!len) throw new HttpError(400, "Write something first", "empty");
    if (len > MAX_LEN) throw new HttpError(400, `At most ${MAX_LEN} characters`, "too-long");
    const balance = balanceOf(t.address, me);
    if (balance <= 0) throw new HttpError(403, "Only holders can call this token", "holder");
    const wait = cooldownLeft(me);
    if (wait > 0) throw new HttpError(429, `One call every ${COOLDOWN / 60} minutes: ${wait} s left`, "cooldown");
    const onChart = body.onChart === true && balance >= CHART_MIN ? 1 : 0;
    const id = Number(
      run(
        "INSERT INTO calls (token, address, text, price, mcap, on_chart, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)",
        t.address,
        me,
        text,
        t.price,
        mcapOf(t),
        onChart,
        now(),
      ).lastInsertRowid,
    );
    return out([get<CallRow>("SELECT * FROM calls WHERE id = ?", id)!])[0];
  },
  LIMITS.write,
);

// ---------- the hall ----------

route("GET", "/api/calls", (r) => {
  const before = int(r.query.get("before"), 0, 0, Number.MAX_SAFE_INTEGER);
  const tokens = (r.query.get("tokens") ?? "")
    .split(",")
    .filter((x) => isAddr(x))
    .slice(0, 200)
    .map((x) => norm(x));
  const where = ["hidden = 0"];
  const args: (string | number)[] = [];
  if (before > 0) {
    where.push("id < ?");
    args.push(before);
  }
  if (tokens.length) {
    where.push(`token IN (${tokens.map(() => "?").join(",")})`);
    args.push(...tokens);
  }
  return out(all<CallRow>(`SELECT * FROM calls WHERE ${where.join(" AND ")} ORDER BY id DESC LIMIT ${PAGE}`, ...args));
});

/** The day's (UTC) best calls: each caller's best multiple since their call, best first. */
route("GET", "/api/calls/kings", () => {
  const dayStart = now() - (now() % 86400);
  const rows = all<CallRow>("SELECT * FROM calls WHERE hidden = 0 AND created_at >= ? ORDER BY id DESC LIMIT 2000", dayStart);
  const best = new Map<string, { row: CallRow; peak: number; multiple: number }>();
  for (const c of rows) {
    const peak = get<{ p: number | null }>("SELECT MAX(price) p FROM trades WHERE token = ? AND ts >= ?", c.token, c.created_at)?.p ?? 0;
    const multiple = c.price > 0 ? Math.max(1, peak / c.price) : 1;
    const prev = best.get(c.address);
    if (!prev || multiple > prev.multiple) best.set(c.address, { row: c, peak: Math.max(peak, c.price), multiple });
  }
  const top = [...best.values()].sort((a, b) => b.multiple - a.multiple || a.row.id - b.row.id).slice(0, 20);
  const shown = out(top.map((x) => x.row));
  return {
    day_start: dayStart,
    calls_today: rows.length,
    callers_today: best.size,
    kings: top.map((x, i) => ({
      rank: i + 1,
      id: x.row.id,
      address: x.row.address,
      profile: shown[i].profile,
      token: x.row.token,
      symbol: shown[i].symbol,
      name: shown[i].name,
      image: shown[i].image,
      graduated: shown[i].graduated,
      text: x.row.text,
      created_at: x.row.created_at,
      mcap: x.row.mcap,
      peak_mcap: x.row.mcap * x.multiple,
      mcap_now: shown[i].mcap_now,
      multiple: x.multiple,
    })),
  };
});

// ---------- votes ----------

route(
  "POST",
  "/api/calls/:id/vote",
  async (r) => {
    const me = mustViewer(r);
    const id = int(r.params.id, 0, 0, Number.MAX_SAFE_INTEGER);
    const c = get<CallRow>("SELECT * FROM calls WHERE id = ? AND hidden = 0", id);
    if (!c) throw new HttpError(404, "call not found", "not-found");
    if (c.address === me) throw new HttpError(409, "You can't vote on your own call", "own");
    const { vote } = await r.json<{ vote?: unknown }>();
    const v = vote === 1 || vote === -1 ? vote : 0;
    if (v) run("INSERT INTO call_votes (call_id, voter, vote, at) VALUES (?, ?, ?, ?) ON CONFLICT (call_id, voter) DO UPDATE SET vote = excluded.vote, at = excluded.at", id, me, v, now());
    else run("DELETE FROM call_votes WHERE call_id = ? AND voter = ?", id, me);
    const n = counts([id]).get(id) ?? { likes: 0, dislikes: 0, likes_hour: 0 };
    return { id, ...n, mine: v };
  },
  LIMITS.write,
);

route("GET", "/api/me/call-votes", (r) => {
  const me = viewer(r);
  if (!me) return {};
  const token = isAddr(r.query.get("token")) ? norm(r.query.get("token")!) : "";
  const rows = token
    ? all<{ call_id: number; vote: number }>(
        "SELECT v.call_id, v.vote FROM call_votes v JOIN calls c ON c.id = v.call_id WHERE v.voter = ? AND c.token = ?",
        me,
        token,
      )
    : all<{ call_id: number; vote: number }>("SELECT call_id, vote FROM call_votes WHERE voter = ? ORDER BY at DESC LIMIT 1000", me);
  return Object.fromEntries(rows.map((x) => [x.call_id, x.vote]));
});

route("GET", "/api/me/following-calls", (r) => {
  const me = mustViewer(r);
  return out(
    all<CallRow>(
      `SELECT c.* FROM calls c JOIN follows f ON f.followee = c.address WHERE f.follower = ? AND c.hidden = 0 ORDER BY c.id DESC LIMIT ${PAGE}`,
      me,
    ),
  );
});

route("GET", "/api/profiles/:a/calls", (r) => out(all<CallRow>("SELECT * FROM calls WHERE address = ? AND hidden = 0 ORDER BY id DESC LIMIT 100", addr(r.params.a))));
