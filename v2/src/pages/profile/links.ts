import { isAddress } from "@/lib/chain/address";
import { shortAddr } from "@/lib/format";
import type { Profile } from "@/lib/types";

// A profile lives at /profile/<address>.

export const isAddr = isAddress;

export const profileHref = (address: string) => `/profile/${address.toLowerCase()}`;

/** The name shown for a wallet: its profile name, or the short address. */
export const displayName = (address: string, profile?: Profile | null, head = 6) => profile?.name || shortAddr(address, head, 4);

/** Only real images are shown: http(s) links and our own uploads (/uploads/…); anything else in a profile field is a
 * preset key or junk. */
export const httpUrl = (s?: string | null) => (s && (/^https?:\/\//i.test(s) || /^\/uploads\/[\w.-]+$/.test(s)) ? s : "");
