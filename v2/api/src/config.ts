// Settings from the environment (api/.env.example lists them). The contracts are not settings: src/config/contracts.ts.
import { fileURLToPath } from "node:url";

const env = process.env;
const list = (v: string | undefined, def: string) =>
  (v || def)
    .split(",")
    .map((s) => s.trim().replace(/\/+$/, ""))
    .filter(Boolean);
const path = (v: string | undefined, def: string) => v || fileURLToPath(new URL(def, import.meta.url));

const rpcs = list(env.RPC_URL, "https://rpc.xlayer.tech,https://xlayerrpc.okx.com,https://xlayer.drpc.org");

export const CONFIG = {
  port: Number(env.PORT || 8890),
  host: env.HOST || "127.0.0.1",
  /** The site's own address: link previews, and the origins allowed to upload and to open /api/ws. */
  site: (env.SITE_URL || "https://xlaunch.fun").replace(/\/+$/, ""),
  /** More origins with the same rights, comma-separated (staging). localhost always has them. */
  origins: list(env.ALLOWED_ORIGINS, ""),
  /** X Layer RPCs, the first one that answers wins. */
  rpcs,
  /** The RPCs behind the site's /api/rpc: keys of their own, so visitors can't use up the server's quota. */
  rpcProxies: env.RPC_PROXY_URL ? list(env.RPC_PROXY_URL, "") : rpcs,
  /** Calls per 10 s the proxy passes for all visitors together. */
  rpcProxyLimit: Math.max(1, Number(env.RPC_PROXY_LIMIT || 1500)),
  /** The Ponder indexer's GraphQL (indexer/ponder). In compose: http://indexer:42069/graphql. */
  indexer: env.INDEXER_URL || "https://xlaunch.fun/indexer/graphql",
  /** How often the indexer is asked for news, ms. */
  pollMs: Math.max(500, Number(env.POLL_MS || 2000)),
  /** IPFS gateways for coin metadata and images, tried in order ("<gateway>/<cid>"). */
  gateways: list(env.IPFS_GATEWAYS, "https://ipfs.filebase.io/ipfs,https://ipfs.io/ipfs,https://dweb.link/ipfs"),
  /** Where a browser is sent for an image the server could not get. */
  publicGateway: (env.IPFS_PUBLIC_GATEWAY || "https://ipfs.filebase.io/ipfs").replace(/\/+$/, ""),
  /** Pinning (launches need it): a Filebase RPC token, or its key and secret. */
  filebase: {
    url: (env.FILEBASE_RPC_URL || "https://rpc.filebase.io").replace(/\/+$/, ""),
    auth: env.FILEBASE_TOKEN || (env.FILEBASE_KEY && env.FILEBASE_SECRET ? Buffer.from(`${env.FILEBASE_KEY}:${env.FILEBASE_SECRET}`).toString("base64") : ""),
  },
  /** Local testing without pinning: small images go into the metadata itself. */
  inlineMetadata: env.ALLOW_DATA_URI_METADATA === "true",
  /** The key that signs launches (quantum.ts), 32 bytes in hex. Empty: one is made once and kept in DATA_DIR. */
  pqSeed: (env.PQ_SEED || "").trim(),
  /** Calls people make on other sites (outside.ts): each source works only with its key. The addresses change in tests. */
  pumpKey: (env.PUMP_API_KEY || "").trim(),
  pumpUrl: (env.PUMP_API_URL || "https://api.pump.fun/v1").replace(/\/+$/, ""),
  /** pumpfomo.com, a third party that reads pump.fun: with its key pump.fun's callouts come from there, not from pump.fun
   *  itself. Its plans count credits; the second number is how many this server may spend in a UTC day (free: 2,500 a month). */
  pumpfomoKey: (env.PUMPFOMO_API_KEY || "").trim(),
  pumpfomoUrl: (env.PUMPFOMO_API_URL || "https://api.pumpfomo.com/v1").replace(/\/+$/, ""),
  pumpfomoDaily: Math.max(4, Number(env.PUMPFOMO_DAILY_CREDITS) || 80),
  gmgnKey: (env.GMGN_API_KEY || "").trim(),
  gmgnUrl: (env.GMGN_API_URL || "https://openapi.gmgn.ai").replace(/\/+$/, ""),
  dataDir: path(env.DATA_DIR, "../data/"),
  uploadDir: path(env.UPLOAD_DIR, "../data/uploads/"),
  /** Coin images fetched from IPFS and their small copies. Safe to delete: they are fetched again. */
  imageDir: path(env.IMAGE_DIR, "../data/images/"),
  /** The built site (v2/dist): served by this process when the folder is there. */
  staticDir: path(env.STATIC_DIR, "../../dist/"),
  /** Uploads stop once the upload folder holds this many MB. */
  uploadQuotaMb: Math.max(1, Number(env.UPLOAD_QUOTA_MB || 2048)),
  /** The image cache is trimmed, oldest first, above this many MB. */
  imageQuotaMb: Math.max(50, Number(env.IMAGE_QUOTA_MB || 2048)),
};

/** Whether a page of `origin` is one of ours: the site, ALLOWED_ORIGINS, or a local one. */
const ORIGINS = new Set([CONFIG.site, CONFIG.site.replace("://", "://www."), ...CONFIG.origins]);
const LOCAL = /^https?:\/\/(localhost|127\.0\.0\.1|\[::1\])(:\d{1,5})?$/;
export const ourOrigin = (o: string | undefined): boolean => !!o && (ORIGINS.has(o) || LOCAL.test(o));
