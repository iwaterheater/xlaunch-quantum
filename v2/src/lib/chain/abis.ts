// The parts of the contracts' ABIs the site and the API call, as human-readable signatures (taken from the compiled
// contracts with abitype's formatAbi; the old site keeps the full JSON in web/lib/abis.ts).
import { parseAbi } from "viem";

/** Custom errors, so a failed call names its reason (lib/errors.ts turns the names into sentences). */
const errors = [
  "error Slippage(uint256 got, uint256 wanted)",
  "error MaxWalletExceeded()",
  "error MaxTxExceeded()",
  "error TransferRestricted()",
  "error AlreadyGraduated()",
  "error NotGraduatedYet()",
  "error LaunchDisabled()",
  "error ConfigDisabled()",
  "error InsufficientLaunchFee()",
  "error UnexpectedNativeValue()",
  "error NativePairBuyUsesValue()",
  "error BadRecipient()",
  "error NotCreatorOrAdmin()",
  "error PermitExpired(uint256 deadline)",
  "error PermitRefused()",
  "error NothingToClaim()",
  "error UnknownPosition()",
  "error UnknownToken()",
  "error ZeroAmount()",
  "error ERC20InsufficientBalance(address sender, uint256 balance, uint256 needed)",
  "error ERC20InsufficientAllowance(address spender, uint256 allowance, uint256 needed)",
] as const;

export const erc20Abi = parseAbi([
  "function balanceOf(address account) view returns (uint256)",
  "function transfer(address to, uint256 value) returns (bool)",
  "function allowance(address owner, address spender) view returns (uint256)",
  "function approve(address spender, uint256 value) returns (bool)",
  "function decimals() view returns (uint8)",
  "function symbol() view returns (string)",
  "function totalSupply() view returns (uint256)",
  "event Transfer(address indexed from, address indexed to, uint256 value)",
]);

/** Our coins: ERC-20 plus the wallet cap of the first blocks. */
export const coinAbi = parseAbi([
  "function balanceOf(address account) view returns (uint256)",
  "function allowance(address owner, address spender) view returns (uint256)",
  "function approve(address spender, uint256 value) returns (bool)",
  "function restrictionsActive() view returns (bool)",
  "function maxWalletAmount() view returns (uint256)",
]);

export const factoryAbi = parseAbi([
  ...errors,
  "struct Params { string name; string symbol; string metadataURI; address rewardRecipient; }",
  "struct LaunchConfig { address pairToken; uint256 totalSupply; int24 initialTick; uint16 maxWalletBps; uint32 restrictionBlocks; bool enabled; }",
  "struct DexConfig { address dexFactory; address positionManager; address swapRouter; address weth9; uint24 fee; int24 tickSpacing; bool enabled; string name; }",
  "function launchToken(Params p, uint256 configId, uint256 dexId, bytes32 userSalt, uint256 minTokensOut, uint256 initialBuyPairAmount) payable returns (address token, address pool, uint256 positionId)",
  "function getLaunchConfig(uint256 configId) view returns (LaunchConfig)",
  "function getDexConfig(uint256 dexId) view returns (DexConfig)",
  "function launchConfigCount() view returns (uint256)",
  "function launchFee() view returns (uint256)",
  "function launchEnabled() view returns (bool)",
  "event TokenDeployed(address indexed token, address indexed deployer, address indexed pairToken, uint256 dexId, uint256 launchConfigId, string name, string symbol, string metadataURI)",
  "event TokenLaunched(address indexed token, address indexed deployer, address indexed pool, address pairToken, uint256 dexId, uint256 launchConfigId, uint256 positionId, uint256 restrictionEndBlock, uint256 initialBuyAmount, uint256 initialBuyTokens)",
]);

export const lockerAbi = parseAbi([
  ...errors,
  "function defaultCreatorShareBps() view returns (uint16)",
  "function positionMeta(uint256 tokenId) view returns (address creator, address meme, address pairToken, uint16 creatorShareBps)",
  "function rewardRecipient(uint256 tokenId) view returns (address)",
  "function collect(uint256 tokenId)",
  "function collectMany(uint256[] tokenIds)",
  "event FeesCollected(uint256 indexed tokenId, address indexed meme, uint256 totalPair, uint256 totalMeme, uint256 creatorPair, uint256 burnedMeme)",
]);

export const positionsAbi = parseAbi([
  "struct Collect { uint256 tokenId; address recipient; uint128 amount0Max; uint128 amount1Max; }",
  "function collect(Collect params) payable returns (uint256 amount0, uint256 amount1)",
  "function positions(uint256 tokenId) view returns (uint96 nonce, address operator, address token0, address token1, uint24 fee, int24 tickLower, int24 tickUpper, uint128 liquidity, uint256 feeGrowthInside0LastX128, uint256 feeGrowthInside1LastX128, uint128 tokensOwed0, uint128 tokensOwed1)",
]);

export const uniFactoryAbi = parseAbi(["function getPool(address tokenA, address tokenB, uint24 fee) view returns (address)"]);

export const poolAbi = parseAbi([
  "function slot0() view returns (uint160 sqrtPriceX96, int24 tick, uint16 observationIndex, uint16 observationCardinality, uint16 observationCardinalityNext, uint8 feeProtocol, bool unlocked)",
  "function liquidity() view returns (uint128)",
]);

export const quoterAbi = parseAbi([
  "struct Single { address tokenIn; address tokenOut; uint256 amountIn; uint24 fee; uint160 sqrtPriceLimitX96; }",
  "function quoteExactInput(bytes path, uint256 amountIn) returns (uint256 amountOut, uint160[] sqrtPriceX96AfterList, uint32[] initializedTicksCrossedList, uint256 gasEstimate)",
  "function quoteExactInputSingle(Single params) returns (uint256 amountOut, uint160 sqrtPriceX96After, uint32 initializedTicksCrossed, uint256 gasEstimate)",
]);

export const routerAbi = parseAbi([
  "struct Input { bytes path; address recipient; uint256 amountIn; uint256 amountOutMinimum; }",
  "struct InputSingle { address tokenIn; address tokenOut; uint24 fee; address recipient; uint256 amountIn; uint256 amountOutMinimum; uint160 sqrtPriceLimitX96; }",
  "function exactInput(Input params) payable returns (uint256 amountOut)",
  "function exactInputSingle(InputSingle params) payable returns (uint256 amountOut)",
  "function swapExactTokensForTokens(uint256 amountIn, uint256 amountOutMin, address[] path, address to) payable returns (uint256 amountOut)",
  "function multicall(bytes[] data) payable returns (bytes[] results)",
  "function unwrapWETH9(uint256 amountMinimum, address recipient) payable",
]);

export const taxFactoryAbi = parseAbi([
  ...errors,
  "struct Params { string name; string symbol; string metadataURI; uint16 buyTaxBps; uint16 sellTaxBps; uint16 dividendBps; uint16 creatorBps; uint16 burnBps; uint256 minDividendBalance; uint256 swapThreshold; }",
  "struct LaunchConfig { address pairToken; uint256 totalSupply; bool enabled; uint256 virtualToken; uint256 virtualQuote; uint256 curveTokens; uint16 curveFeeBps; }",
  "function launchToken(Params p, uint256 configId, bytes32 userSalt, uint256 initialBuy, uint256 minTokensOut) payable returns (address token, address curve)",
  "function getLaunchConfig(uint256 id) view returns (LaunchConfig)",
  "function launchConfigCount() view returns (uint256)",
  "function launchFee() view returns (uint256)",
  "function launchEnabled() view returns (bool)",
  "function protocolFeeBps() view returns (uint16)",
  "function owner() view returns (address)",
  "function creatorRecipient(address token) view returns (address)",
  "function setCreatorRecipient(address token, address recipient)",
  "event TokenLaunched(address indexed token, address indexed creator, address curve, address pairToken, address distributor, uint256 configId, uint256 initialBuy, uint256 boughtTokens)",
]);

export const curveAbi = parseAbi([
  ...errors,
  "function graduated() view returns (bool)",
  "function virtualToken() view returns (uint256)",
  "function virtualQuote() view returns (uint256)",
  "function VIRTUAL_QUOTE_0() view returns (uint256)",
  "function CURVE_TOKENS() view returns (uint256)",
  "function tokensLeft() view returns (uint256)",
  "function progressBps() view returns (uint256)",
  "function quoteRaised() view returns (uint256)",
  "function TRADE_FEE_BPS() view returns (uint16)",
  "function BUY_TAX_BPS() view returns (uint16)",
  "function SELL_TAX_BPS() view returns (uint16)",
  "function buy(uint256 quoteIn, uint256 minTokensOut) returns (uint256 tokensOut)",
  "function sell(uint256 tokensIn, uint256 minQuoteOut) returns (uint256 quoteOut)",
]);

export const curveRouterAbi = parseAbi([
  ...errors,
  "function buyWithNative(address curve, bytes bridgePath, uint256 minTokensOut) payable returns (uint256 tokensOut)",
  "function sellToNative(address curve, uint256 tokensIn, bytes bridgePath, uint256 minNativeOut) returns (uint256 nativeOut)",
]);

export const taxTokenAbi = parseAbi([
  "function factory() view returns (address)",
  "function pair() view returns (address)",
  "function distributor() view returns (address)",
  "function buyTaxBps() view returns (uint16)",
  "function sellTaxBps() view returns (uint16)",
  "function dividendBps() view returns (uint16)",
  "function creatorBps() view returns (uint16)",
  "function burnBps() view returns (uint16)",
  "function protocolBps() view returns (uint16)",
  "function swapThreshold() view returns (uint256)",
]);

export const pairAbi = parseAbi([
  "function getReserves() view returns (uint112 reserve0, uint112 reserve1, uint32 blockTimestampLast)",
  "function token0() view returns (address)",
]);

export const distributorAbi = parseAbi([
  ...errors,
  "function claimable(address holder) view returns (uint256)",
  "function claim() returns (uint256 amount)",
  "function totalDeposited() view returns (uint256)",
  "function totalClaimed() view returns (uint256)",
  "function shareholderCount() view returns (uint256)",
  "function MIN_SHARE_BALANCE() view returns (uint256)",
  "function accounts(address) view returns (uint256 shares, uint256 debt, uint256 owed, uint256 claimed)",
]);
