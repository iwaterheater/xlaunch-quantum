import { BaseError, decodeErrorResult, HttpRequestError, parseAbi, TimeoutError, type Hex } from "viem";
import { NETWORK } from "@/config/network";
import type { T } from "@/lib/i18n";

// What went wrong with a transaction, sorted into the cases a page explains in its own words. The sources differ a lot:
// a wallet's refusal, a node's text, a contract's custom error, a Uniswap string.

export type TxErrorKind =
  | "cancelled"
  | "connect"
  | "unauthorized"
  | "wallet"
  | "slippage"
  | "graduated"
  | "limit"
  | "funds"
  | "balance"
  | "allowance"
  | "outdated"
  | "closed"
  | "nonce"
  | "pending"
  | "vault-key"
  | "vault-call"
  | "vault-guardian"
  | "permit"
  | "unconfirmed"
  | "busy"
  | "network"
  | "network-unknown"
  | "reverted"
  | "other";

/** Every custom error a trade, a launch or a claim can end in. */
const REVERTS = parseAbi([
  "error Slippage(uint256 got, uint256 wanted)",
  "error MaxWalletExceeded()",
  "error MaxTxExceeded()",
  "error TransferRestricted()",
  "error AlreadyGraduated()",
  "error NotGraduatedYet()",
  "error LaunchDisabled()",
  "error ConfigDisabled()",
  "error UnknownConfig()",
  "error InsufficientLaunchFee()",
  "error FeeSendFailed()",
  "error UnexpectedNativeValue()",
  "error NativePairBuyUsesValue()",
  "error PoolAlreadyInitializedAtWrongPrice()",
  "error InvalidTax(uint16 bps)",
  "error InvalidSplit(uint256 total)",
  "error InvalidShare()",
  "error InvalidDividendFloor(uint256 amount)",
  "error InvalidSwapThreshold(uint256 amount)",
  "error NoDividendShare()",
  "error BadRecipient()",
  "error NotCreatorOrAdmin()",
  "error PermitExpired(uint256 deadline)",
  "error PermitRefused()",
  "error NothingToClaim()",
  "error NothingReceived()",
  "error UnknownPosition()",
  "error UnknownToken()",
  "error ZeroAmount()",
  "error ERC20InsufficientBalance(address sender, uint256 balance, uint256 needed)",
  "error ERC20InsufficientAllowance(address spender, uint256 allowance, uint256 needed)",
  "error SafeERC20FailedOperation(address token)",
  // the quantum vault
  "error Expired(uint256 deadline)",
  "error WrongKey()",
  "error SameKey()",
  "error BadSignature()",
  "error CallFailed(uint256 index)",
  "error BadGuardian()",
  "error BadDelay(uint64 delay)",
  "error OnlyGuardian()",
  "error NoRecovery()",
  "error RecoveryNotReady(uint64 readyAt)",
]);

/** A transaction that would revert, or did: `reason` is the contract's error name or its text. */
export class RevertError extends Error {
  code = "reverted" as const;
  reason: string;
  constructor(reason: string) {
    super(reason ? `The transaction reverts: ${reason}` : "The transaction reverts");
    this.name = "RevertError";
    this.reason = reason;
  }
}

/** Thrown before sending when the wallet is not on X Layer (`chain` is the network it reported) or won't say which one
 *  it is on (`chain` undefined): our contract addresses mean nothing, or something else, on another network. */
export class WrongNetworkError extends Error {
  code = "network" as const;
  chain: number | undefined;
  constructor(chain: number | undefined) {
    super(chain ? `Your wallet is on another network. Switch it to ${NETWORK.name}.` : `Your wallet didn't say which network it is on.`);
    this.name = "WrongNetworkError";
    this.chain = chain;
  }
}

/** The name of a contract's error (or its text) from raw revert data; undefined when it is none we know. */
export function revertReason(data: Hex): string | undefined {
  try {
    // viem also knows Solidity's own Error(string) and Panic(uint256), which its type for a given ABI leaves out
    const e = decodeErrorResult({ abi: REVERTS, data }) as { errorName: string; args?: readonly unknown[] };
    return e.errorName === "Error" ? String(e.args?.[0] ?? "") : e.errorName;
  } catch {
    return undefined;
  }
}

/** Turns a failed dry run into a RevertError when the contract refused, or returns null when the node just didn't
 *  answer (then the wallet gets to try). */
export function asRevert(e: unknown): Error | null {
  if (!(e instanceof BaseError)) return e instanceof Error ? e : new Error(String(e));
  if (e.walk((x) => x instanceof HttpRequestError || x instanceof TimeoutError)) return null;
  const withData = e.walk((x) => typeof (x as { data?: unknown }).data === "string" && /^0x[0-9a-f]{8,}/i.test((x as { data: string }).data)) as { data: Hex } | null;
  if (withData) return new RevertError(revertReason(withData.data) ?? "");
  const said = /reverted(?: with reason string| with the following reason)?:?\s*['"]?([^\n'"]{2,120})/i.exec(e.details || e.message)?.[1];
  if (/execution reverted|reverted/i.test(e.message)) return new RevertError(said?.replace(/\.$/, "") ?? "");
  if (/insufficient funds|exceeds the balance|gas required exceeds/i.test(e.message + (e.details ?? ""))) return e;
  return /rate limit|too many|internal error|unavailable|no answer|did not answer|exceeds defined limit/i.test(e.message + (e.details ?? "")) ? null : e;
}

interface ErrLike {
  name?: string;
  shortMessage?: string;
  message?: string;
  details?: string;
  metaMessages?: string[];
  code?: number | string;
  reason?: string;
  cause?: unknown;
}
function errText(e: unknown): string {
  const out: string[] = [];
  let cur = e as ErrLike | undefined;
  for (let i = 0; cur && i < 8; i++, cur = cur.cause as ErrLike | undefined)
    out.push(cur.name ?? "", cur.shortMessage ?? "", cur.message ?? "", cur.details ?? "", cur.reason ?? "", ...(cur.metaMessages ?? []), cur.code === 4001 ? "user rejected" : "");
  return out.join(" ");
}

/** Sorts a wallet, node or contract error into one of the cases above. */
export function classifyTxError(e: unknown): TxErrorKind {
  const x = e as { code?: unknown; chain?: unknown } | undefined;
  if (x?.code === "network") return x.chain ? "network" : "network-unknown";
  if (x?.code === "connect") return "connect";
  const s = errText(e);
  if (/user rejected|user reject\b|user denied|rejected the request|ACTION_REJECTED|request rejected|user cancel|cancelled by user/i.test(s)) return "cancelled";
  if (/ChainMismatchError|does not match the target chain|current chain of the wallet/i.test(s)) return "network";
  if (/UnauthorizedProviderError|has not been authorized by the user/i.test(s)) return "unauthorized";
  if (/Message channel disconnected|Extension context invalidated|Receiving end does not exist|disconnected from all chains|ProviderNotFoundError|ConnectorNotConnectedError|ConnectorNotFoundError/i.test(s)) return "wallet";
  if (/\bSlippage\b|Too little received|Insufficient WETH9|INSUFFICIENT_OUTPUT_AMOUNT|Too much requested/i.test(s)) return "slippage";
  if (/AlreadyGraduated|NotGraduatedYet|TransferRestricted/.test(s)) return "graduated";
  if (/MaxWalletExceeded|MaxTxExceeded/.test(s)) return "limit";
  if (/WaitForTransactionReceiptTimeout/.test(s)) return "unconfirmed";
  if (/ERC20InsufficientBalance|transfer amount exceeds balance/i.test(s)) return "balance";
  if (/ERC20InsufficientAllowance|insufficient allowance|exceeds allowance|SafeERC20FailedOperation|\bSTF\b|TRANSFER_FROM_FAILED/i.test(s)) return "allowance";
  if (/insufficient funds|exceeds the balance|exceed balance|gas required exceeds/i.test(s)) return "funds";
  if (/UnexpectedNativeValue|NativePairBuyUsesValue|InsufficientLaunchFee|UnknownConfig|UnknownToken|UnknownPosition/.test(s)) return "outdated";
  if (/LaunchDisabled|ConfigDisabled/.test(s)) return "closed";
  if (/PermitExpired|PermitRefused/.test(s)) return "permit";
  if (/\b(WrongKey|BadSignature|SameKey)\b|\bExpired\b/.test(s)) return "vault-key";
  if (/\bCallFailed\b/.test(s)) return "vault-call";
  if (/\b(BadGuardian|BadDelay|OnlyGuardian|NoRecovery|RecoveryNotReady)\b/.test(s)) return "vault-guardian";
  if (/nonce too low|nonce has already been used|nonce provided for the transaction is lower/i.test(s)) return "nonce";
  if (/already known|replacement transaction underpriced|nonce too high|nonce provided for the transaction is higher|already pending/i.test(s)) return "pending";
  if (/less than block base fee|transaction underpriced|fee cap|too many requests|rate limit|HTTP request failed|Failed to fetch|timed? ?out|unavailable|network error|did not answer|exceeds defined limit/i.test(s)) return "busy";
  if (/revert|execution failed/i.test(s)) return "reverted";
  return "other";
}

export const shortError = (e: unknown, fallback: string) => {
  const x = e as ErrLike;
  return x?.shortMessage ?? x?.message?.split("\n")[0] ?? fallback;
};

/** The sentence for a failure that isn't about one page: what happened and what to do. `slipBps` is the slippage the
 *  trade allowed, where there was one. */
export function txErrorMessage(t: T, kind: TxErrorKind, fallback: string, slipBps?: number): string {
  switch (kind) {
    case "cancelled":
      return t("You cancelled in your wallet. Nothing was sent.");
    case "connect":
      return t("Connect a wallet first.");
    case "slippage":
      return slipBps
        ? t("The price moved more than your {p}% slippage before your trade landed, so nothing was traded. Try again, or raise slippage while the market is this busy.", { p: slipBps / 100 })
        : t("The price moved too much, so nothing was traded. Try again.");
    case "unauthorized":
      return t("Your wallet hasn't allowed this site to use this account. Open your wallet, connect it to this site again with this account, then try again.");
    case "wallet":
      return t("Your wallet stopped answering. Reload the page and try again; if it keeps happening, restart your browser.");
    case "graduated":
      return t("This token just graduated, so the trade wasn't made. Refresh the page and try again.");
    case "limit":
      return t("Right after launch one wallet may hold only a small part of the supply. Buy less, or wait a few minutes until the limit lifts.");
    case "funds":
      return t("Not enough {sym} for this and its network fee.", { sym: NETWORK.symbol });
    case "balance":
      return t("There isn't enough of that token in your wallet.");
    case "allowance":
      return t("The token transfer wasn't allowed. Try again and confirm the approval in your wallet.");
    case "outdated":
      return t("This page is out of date. Reload it and try again. Nothing was sent.");
    case "closed":
      return t("This is switched off right now. Pick another pair or try later.");
    case "permit":
      return t("The launch contract didn't take our signature: it ran out, or something about the launch has changed. Nothing was launched. Try again, and the site will sign a new one.");
    case "nonce":
      return t("An earlier transaction from this wallet just went through. Please try again.");
    case "pending":
      return t("This wallet already has a transaction waiting. Wait for it to finish, or speed it up in your wallet.");
    case "vault-key":
      return t("The vault didn't accept this signature: it answers to another key, or the order ran out of time. Try again.");
    case "vault-call":
      return t("The vault accepted the signature, but the transfer itself failed. Check the amount and the address, then try again.");
    case "vault-guardian":
      return t("The vault refused this: check who its guardian is and how long the wait is.");
    case "unconfirmed":
      return t("Not confirmed yet. It may still go through: check it on the explorer before trying again.");
    case "busy":
      return t("The network is very busy and this didn't go through. Check your wallet's activity, then try again.");
    case "network":
      return t("Your wallet is on another network. Switch it to {chain} and try again. Nothing was sent.", { chain: NETWORK.name });
    case "network-unknown":
      return t("Your wallet didn't say which network it is on, so nothing was sent. Make sure it is on {chain}, then try again.", { chain: NETWORK.name });
    case "reverted":
      return t("This can't go through right now, and nothing was changed. Refresh the page and try again.");
    default:
      return fallback;
  }
}
