// One spelling per address: lowercase. Wallets and explorers write the same address in mixed case (a checksum), so it
// is normalized before it is compared or used as a key.
const RE = /^0x[0-9a-fA-F]{40}$/;

export const isAddress = (a: string | null | undefined): a is string => !!a && RE.test(a);

/** The address in lowercase, or null if it isn't one. */
export const normalizeAddress = (a: string | null | undefined): string | null => (isAddress(a) ? a.toLowerCase() : null);

export const sameAddress = (a: string | null | undefined, b: string | null | undefined) => !!a && !!b && a.toLowerCase() === b.toLowerCase();
