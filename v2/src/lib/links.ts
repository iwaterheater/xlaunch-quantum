// A token's links as its metadata stores them. Shared by the launch form and the API (api/src imports this file), so
// both write a link the same way and a launch permit signed over it checks later.

export type LinkKind = "twitter" | "telegram" | "website";

/** A link people can follow, or "": https only; a handle ("@name") or a bare domain is completed. Applying it twice
 *  changes nothing. */
export function cleanLink(v: unknown, kind: LinkKind): string {
  let s = typeof v === "string" ? v.trim() : "";
  if (!s || s.length > 300) return "";
  const handle = /^@?([A-Za-z0-9_]{1,40})$/.exec(s);
  if (handle && kind !== "website") s = `https://${kind === "twitter" ? "x.com" : "t.me"}/${handle[1]}`;
  if (!/^[a-z][a-z0-9+.-]*:/i.test(s)) s = `https://${s.replace(/^\/+/, "")}`;
  try {
    const u = new URL(s);
    if (u.protocol === "http:") u.protocol = "https:";
    if (u.protocol !== "https:" || !u.hostname.includes(".") || u.username || u.password) return "";
    const host = u.hostname.replace(/^(www|mobile)\./, "");
    if (kind === "twitter" && host !== "x.com" && host !== "twitter.com") return "";
    if (kind === "telegram" && host !== "t.me" && host !== "telegram.me") return "";
    return u.href;
  } catch {
    return "";
  }
}
