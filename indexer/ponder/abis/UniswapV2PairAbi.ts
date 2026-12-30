// The one event a graduated coin's market produces. V2 reports a swap as four
// amounts — in and out on both sides — rather than V3's signed deltas, so a
// buy is `amount1In > 0` and a sell is `amount0In > 0`, subject to which token
// sorted first.
export const UniswapV2PairAbi = [
  {
    type: "event",
    name: "Swap",
    inputs: [
      { name: "sender", type: "address", indexed: true },
      { name: "amount0In", type: "uint256", indexed: false },
      { name: "amount1In", type: "uint256", indexed: false },
      { name: "amount0Out", type: "uint256", indexed: false },
      { name: "amount1Out", type: "uint256", indexed: false },
      { name: "to", type: "address", indexed: true },
    ],
    anonymous: false,
  },
  {
    type: "event",
    name: "Sync",
    inputs: [
      { name: "reserve0", type: "uint112", indexed: false },
      { name: "reserve1", type: "uint112", indexed: false },
    ],
    anonymous: false,
  },
] as const;
