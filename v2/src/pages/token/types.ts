import type { Profile, Token, Trade, UserPosition } from "@/lib/types";

// Shapes the token page reads beyond the shared ones (lib/types.ts).

/** /api/tokens/<address> carries a few more fields than the list rows. */
export interface TokenFull extends Token {
  creator_profile?: Profile | null;
  /** The creator's wallet had named a quantum key by the launch: a launch without that key's signature is suspect. */
  key_expected?: boolean;
  /** The first coin launched with this name or ticker, and how many others use it. */
  og?: boolean;
  same_name?: number;
}

export interface CallEligibility {
  balance: number;
  /** Seconds until this wallet may call this coin again. */
  cooldown: number;
  /** How many of the coin a wallet has to hold for its call to show on the chart, and whether this one does. */
  chartMin: number;
  chartEligible: boolean;
}

/** A position as the page shows it: the API's one, recomputed with the live balance. */
export interface PositionView extends Omit<UserPosition, "firstBuy" | "lastTrade" | "costRemaining"> {
  firstBuy: number | null;
  lastTrade: number | null;
}

export type TradeRow = Trade;
