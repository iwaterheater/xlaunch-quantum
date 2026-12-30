// The text a wallet signs to prove who it is: to sign in, or to change its profile. Shared by the site and the API, which
// rebuilds it word for word to check the signature. It moves nothing and costs nothing, and says so.

export function signedMessage(action: string, wallet: string, nonce: string, fields: Record<string, string | number> = {}): string {
  return [
    "XLaunch (xlaunch.fun)",
    "This signature is free and sends no transaction.",
    "",
    `Action: ${action}`,
    `Wallet: ${wallet.toLowerCase()}`,
    ...Object.entries(fields).map(([k, v]) => `${k}: ${v}`),
    `Nonce: ${nonce}`,
  ].join("\n");
}
