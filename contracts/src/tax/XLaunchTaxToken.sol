// SPDX-License-Identifier: MIT
pragma solidity ^0.8.26;

// =============================================================================
//   xlaunch.fun — memecoin launchpad on X Layer
//   https://xlaunch.fun   ·   https://x.com/xlaunchfun
// =============================================================================

import {ERC20} from "@openzeppelin/contracts/token/ERC20/ERC20.sol";
import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";
import {SafeERC20} from "@openzeppelin/contracts/token/ERC20/utils/SafeERC20.sol";

import {XLaunchDividendDistributor} from "./XLaunchDividendDistributor.sol";

interface IXLaunchTaxFactory {
    function creatorRecipient(address token) external view returns (address);
}

interface IUniswapV2Pair {
    function getReserves() external view returns (uint112, uint112, uint32);
    function token0() external view returns (address);
    function token1() external view returns (address);
    function price0CumulativeLast() external view returns (uint256);
    function price1CumulativeLast() external view returns (uint256);
    function swap(uint256 amount0Out, uint256 amount1Out, address to, bytes calldata data)
        external;
}

/**
 * @dev The protocol's maximum cut of a coin's tax, at file level so the factory
 *      can enforce the identical ceiling without an external call. Re-exported
 *      inside the contract as MAX_PROTOCOL_BPS for anyone reading the coin.
 */
uint16 constant PROTOCOL_BPS_CEILING = 2000; // 20% of the tax

/**
 * @title XLaunchTaxToken
 * @notice A coin that pays its holders a dividend in the share it trades
 *         against.
 *
 *         WHY THIS IS A SECOND KIND OF LAUNCH, NOT A REPLACEMENT
 *
 *         The launchpad's ordinary coin lives in a Uniswap V3 pool and takes
 *         nothing on transfer; the pool's own 1% fee is collected by the locker
 *         and split with the creator. That coin is unchanged and stays the
 *         default: V3 gives it concentrated liquidity, aggregator routing and a
 *         fee ceiling of 1%.
 *
 *         A dividend needs a bigger and steerable cut, and the only way to take
 *         one is on transfer. Uniswap V3 cannot carry a coin that does that —
 *         a taxed sell reverts, because the pool checks that it received
 *         exactly what it was promised and a tax makes less arrive. That is not
 *         an opinion; test/TaxTokenOnUniswap.t.sol proves it against the
 *         deployed router, and proves the same coin trades fine on Uniswap V2,
 *         which measures each hop from the pair's real balance instead. So this
 *         coin launches into a Uniswap V2 pair.
 *
 *         WHAT THE HOLDER ACTUALLY RECEIVES
 *
 *         The quote side of the pair. On this launchpad that is usually a
 *         tokenized share — wNVDAx, wTSLAx and thirteen others — so holding the
 *         coin pays out in NVIDIA or Tesla. Competing designs pay dividends in
 *         a stock token they had to go and buy on a third market; here the
 *         stock IS the quote asset, so the dividend is simply the tax, swapped
 *         once, along the pair the coin already trades on.
 *
 *         WHAT IS DELIBERATELY ABSENT
 *
 *         No owner, no setters for the tax, no blocklist, no mint after launch,
 *         no proxy. Every parameter is written once by the factory and then
 *         cannot move — including the tax rates, which is the difference
 *         between a dividend coin and a rug with extra steps. The bounds are
 *         constants IN THIS CONTRACT rather than in an unverified launcher, so
 *         a reader can check the promise without trusting us.
 *
 *         The constructor takes no arguments on purpose: the factory predicts
 *         each address with CREATE2 and the create page mines a salt for a
 *         vanity suffix, and both need the init-code hash identical across
 *         coins.
 */
contract XLaunchTaxToken is ERC20 {
    using SafeERC20 for IERC20;

    // -------------------------------------------------------------------------
    //  Bounds. Constants, so they are auditable without trusting the factory.
    // -------------------------------------------------------------------------

    /// @dev A tax below this is not worth the gas it adds to every trade.
    uint16 public constant MIN_TAX_BPS = 100; // 1%
    /**
     * @dev The hard ceiling on each side.
     *
     *      Five percent, where the nearest comparable contracts on this chain
     *      allow ten. A holder pays this twice — once entering, once leaving —
     *      so ten percent each way means a fifth of the position is gone before
     *      the price moves at all. Five is the most that can still be described
     *      to a buyer honestly.
     */
    uint16 public constant MAX_TAX_BPS = 500; // 5%

    uint16 private constant BPS = 10_000;

    /**
     * @dev The most the protocol may ever take off the top of the tax.
     *
     *      A constant here, not a number in the factory, because this is the
     *      one slice the coin's holders do not choose and cannot refuse. Fixing
     *      the ceiling in the coin means a reader can bound the protocol's cut
     *      without reading — or trusting — whatever launched it. The rate
     *      itself is written once at initialize and has no setter, so a coin's
     *      cut cannot be raised after people have bought it.
     */
    uint16 public constant MAX_PROTOCOL_BPS = PROTOCOL_BPS_CEILING;

    /// @dev Eligibility floor for dividends, bounded so a creator cannot set it
    ///      high enough to exclude everyone but themselves.
    uint256 public constant MIN_DIVIDEND_BALANCE_FLOOR = 1e18;
    uint256 public constant MIN_DIVIDEND_BALANCE_CEILING = 1_000_000e18;

    // -------------------------------------------------------------------------
    //  Write-once state. There is no setter for any of it.
    // -------------------------------------------------------------------------

    address public factory;
    address public locker;
    address public creator;

    /// The token this coin is quoted against — and what dividends are paid in.
    address public pairToken;
    /**
     * @notice The bonding curve this coin trades on before it has a pair.
     *
     * @dev Zero for a coin launched straight into a pool. While it is set and
     *      `pair` is not, the coin is IN THE CURVE PHASE and refuses any
     *      transfer that does not involve the curve — see `_update`.
     */
    address public curve;
    /**
     * @notice A router allowed to hold this coin while it is still on the curve.
     *
     * @dev The curve phase forbids sideways transfers so nobody can open a
     *      second, unofficial market. That rule also blocks the one contract
     *      that legitimately needs to hold coins for an instant: a router
     *      selling them on the holder's behalf, so somebody with OKB and no
     *      wNVDAx can trade at all.
     *
     *      Permitted for TRANSFERS during the curve phase and nothing else — it
     *      is not in `_excluded`, so once the pair opens it pays tax like any
     *      other address and earns dividends like any other holder.
     */
    address public curveRouter;
    /// The Uniswap V2 pair. Written once, after it exists.
    address public pair;

    /**
     * @notice Where this coin's pool will be, worked out before it is created.
     *
     * @dev A V2 pair lives at a CREATE2 address derived from the factory and
     *      the two token addresses, so it can be named long before anybody
     *      deploys it. Knowing it is what lets the curve phase close that one
     *      address instead of closing every transfer — see `_update`.
     */
    address public reservedPair;

    /**
     * @notice What this coin has decided about an address: 0 not asked, 1 not
     *         a market, 2 a market.
     *
     * @dev Only ever written for addresses that HAVE code. An address with none
     *      is judged afresh every time, because an empty address can become a
     *      pool later — that is precisely how a pair is opened — and a cached
     *      "not a market" would be a permanent hole at exactly the address
     *      somebody was aiming for.
     */
    mapping(address => uint8) private _marketVerdict;

    /**
     * @dev The pair's own price accumulator, as this coin last saw it, and when.
     *
     *      A Uniswap V2 pair adds `price * secondsElapsed` to a running total on
     *      every trade, so the difference between two readings divided by the
     *      time between them is the time-weighted average price over that
     *      window — a number nobody can move without holding the price away
     *      from the market for the whole window, at their own expense, rather
     *      than for the single block a sandwich occupies.
     */
    uint256 private priceCumulativeRef;
    uint32 private priceRefTime;

    XLaunchDividendDistributor public distributor;

    string private _tokenName;
    string private _tokenSymbol;
    string public metadataURI;

    uint16 public buyTaxBps;
    uint16 public sellTaxBps;

    /// Taken off the top of the swapped tax, before the split below.
    address public protocolTreasury;
    uint16 public protocolBps;

    /**
     * @dev How the tax is divided. Must sum to 10000.
     *
     *      `burnBps` is spent FIRST and in coins — see `_liquidate`. The other
     *      two divide the money the rest is sold for.
     */
    uint16 public dividendBps;
    uint16 public creatorBps;
    uint16 public burnBps;

    /// Tax accrues in-kind until this much is held, then it is swapped.
    uint256 public swapThreshold;

    /**
     * @dev The most of the pair's coin side one liquidation may sell, in bps.
     *
     *      The swap goes out with no minimum-output guard, because there is
     *      nobody to choose one: it runs inside a stranger's sell, from a
     *      contract with no owner and no oracle. An unbounded sale with no
     *      guard is a standing invitation to sandwich it — the bigger the sale,
     *      the more it moves the price and the more there is to steal, and what
     *      is stolen comes out of the holders' dividend.
     *
     *      Capping the sale at half a percent of the pool bounds the price
     *      impact, and with it the profit available to anyone trying. Tax above
     *      the cap is not lost; it stays accrued and goes out on the next sell.
     */
    uint16 private constant MAX_LIQUIDATION_BPS_OF_POOL = 50; // 0.5%

    /*
     * There is deliberately NO minimum-output floor on the liquidation swap,
     * and the number that used to sit here has been removed rather than left
     * looking like one.
     *
     * A `LIQUIDATION_MIN_OUT_BPS = 9000` was declared, documented at length as
     * "the least a liquidation will accept" — and never referenced by a single
     * line of code. A reader, or an auditor, would have taken the comment for
     * the behaviour. A promise nothing implements is worse than an absence
     * nobody was promised.
     *
     * It cannot simply be switched on either. A floor is measured against the
     * pair's own price, and the band it would need is far tighter than this
     * pool can hold: bands of 30% and 50% were both tried against a freshly
     * graduated pool and both refused ordinary sells, because a fresh
     * graduation is a few thousand dollars deep and early sells move it hard.
     * At 90% the tax would essentially never sell at all.
     *
     * What bounds the loss instead is two things that do not depend on a price
     * being quoted honestly. The slice is capped at half a percent of the pool
     * above, so there is very little to extract; and the sale is refused
     * outright when the pool is quoting under a fifth of its own five-minute
     * average — see `_priceIsSane`. An attacker also has to buy and sell THIS
     * coin to set the trap, paying its tax twice, against a target worth a
     * fraction of half a percent of the pool.
     */

    /**
     * @dev The shortest stretch of time this coin will average a price over.
     *
     *      A time-weighted average is only worth as much as the window it
     *      covers. Taken over the seconds since the last sale it is nearly the
     *      current price, and a sandwich that moved the pool one block earlier
     *      is already most of the average — so the check would agree with the
     *      manipulation it exists to catch. Over five minutes it does not:
     *      dragging the average means holding the pool away from the market for
     *      a large share of two hundred and fifty blocks, paying arbitrageurs
     *      the whole way, to reach a slice capped at half a percent of that same
     *      pool.
     *
     *      The cost is that tax is sold in batches rather than on every trade.
     *      It is not lost while it waits.
     */
    uint32 private constant TWAP_MIN_WINDOW = 300; // seconds

    /**
     * @dev How far under its own recent average a pool may be and still be sold
     *      into.
     *
     *      A backstop, deliberately, and not a brake. Measured on a fork: an
     *      ordinary pair of sells into a freshly graduated pool moved the price
     *      to 27% of its own five-minute average, because a fresh graduation is
     *      a few thousand dollars deep and early sells are enormous against it.
     *      Bands of 30% and then 50% both refused that — they would have stopped
     *      paying dividends during exactly the trading that earns them.
     *
     *      It does not need to be tight, because the size cap above already
     *      makes the attack unprofitable by itself: the slice is half a percent
     *      of the pool, so even giving it away wins an attacker half a percent,
     *      while shoving a constant-product pool down by four fifths costs them
     *      several times that in slippage each way, plus this coin's tax on both
     *      legs. What this adds is the one thing the cap cannot say — that the
     *      number the pool is quoting is a price at all, rather than the wreckage
     *      of somebody standing on it.
     */
    uint16 private constant TWAP_MIN_BPS = 2000; // a fifth of the average

    /**
     * @dev Gas a trade lends to paying other holders their dividends.
     *
     *      Enough to reach a handful of holders per liquidation, which is all
     *      that is needed: liquidations happen every few trades and the cursor
     *      carries on where it stopped, so the whole list is covered over time
     *      without any single trade paying for it.
     */
    uint256 private constant AUTO_PAYOUT_GAS = 250_000;
    /**
     * @dev How many holders one trade carries, as a COUNT rather than "as many
     *      as the gas allows".
     *
     *      A gas-shaped budget makes a trade cost more to run than to estimate,
     *      because the estimator finds a limit at which the payout declines to
     *      start. A seller lost a transaction to exactly that. Two holders is
     *      what a trade can carry comfortably inside the stipend above, and the
     *      cursor means the queue still rotates.
     */
    uint256 private constant AUTO_PAYOUT_HOLDERS = 2;

    /// @dev Re-entry latch for the contract's own swap.
    bool private _swapping;

    address public constant BURN_SINK = 0x000000000000000000000000000000000000dEaD;

    error NotFactory();
    error AlreadyInitialized();
    error InvalidTax(uint16 bps);
    error InvalidSplit(uint256 total);
    error InvalidProtocolShare(uint16 bps);
    error InvalidDividendFloor(uint256 amount);
    error TransferRestricted();
    error OnlyCurve();
    error LiquidationShortfall();
    error NotThePairForThisCoin();
    error OnlySelf();
    error PriceOffTheAverage();
    error NoDividendShare();
    error InvalidSwapThreshold(uint256 amount);

    event TaxCollected(address indexed from, uint256 amount, bool isBuy);
    event TaxLiquidated(uint256 coinsSold, uint256 received);
    event TaxBurned(uint256 coins);
    event FundsSplit(uint256 toDividends, uint256 toCreator, uint256 toProtocol);

    /**
     * @dev Whoever deployed this coin. Recorded so `initialize` can refuse
     *      everybody else — see the check there.
     *
     *      Taken from `msg.sender` rather than passed in, because a constructor
     *      ARGUMENT would make each coin's creation code different and turn the
     *      create page's salt mining into hashing seven kilobytes per attempt.
     *      Reading the caller costs nothing and leaves the init-code hash the
     *      same for every coin, which is the property the mining depends on.
     *
     *      Storage rather than `immutable`, and that is not a style choice. An
     *      immutable is written into the RUNTIME code at construction, so the
     *      deployed bytecode stops being the same bytes the compiler produced —
     *      and the explorer payload every coin is verified from is one constant
     *      file. As an immutable it made `build-verify-assets` refuse outright,
     *      and shipping past that would have left every new coin unverified.
     *      It is read twice in a coin's life, both times during `initialize`,
     *      so a storage slot costs nothing worth measuring.
     */
    address private deployedBy;

    constructor() ERC20("", "") {
        deployedBy = msg.sender;
    }

    /// @dev The factory the deploying helper answers to, or zero if whatever
    ///      deployed this coin is not one. Asked without an interface so a
    ///      plain deployer is a zero rather than a revert.
    function _deployersFactory() private view returns (address f) {
        (bool ok, bytes memory out) =
            deployedBy.staticcall(abi.encodeWithSignature("FACTORY()"));
        if (ok && out.length == 32) f = abi.decode(out, (address));
    }

    struct InitParams {
        string name;
        string symbol;
        string metadataURI;
        address creator;
        address locker;
        address pairToken;
        address reservedPair;
        address protocolTreasury;
        uint256 totalSupply;
        uint16 protocolBps;
        uint16 buyTaxBps;
        uint16 sellTaxBps;
        uint16 dividendBps;
        uint16 creatorBps;
        uint16 burnBps;
        uint256 minDividendBalance;
        uint256 swapThreshold;
    }

    /**
     * @notice Called by the deploying factory in the same transaction as the
     *         deployment. Nobody else can reach it: the address is unknown
     *         until the deploy returns, and the factory initializes it in the
     *         next instruction.
     */
    function initialize(InitParams calldata p) external {
        if (factory != address(0)) revert AlreadyInitialized();

        /*
         * Only the address that deployed this coin, or the factory its deployer
         * answers to, may do this.
         *
         * It used to be open to anyone while `factory` was still zero, and the
         * argument for that was true but not a guarantee: the factory deploys
         * and initializes in one transaction, so there is no block in which a
         * stranger could get in between. That holds for the launch path we
         * wrote and for nothing else — separate the two steps for any reason
         * and whoever calls this first becomes the factory, picks the tax, the
         * treasury, the creator and the supply, and mints the lot to
         * themselves. A property that depends on the caller being careful is
         * not a property.
         *
         * Two callers, because there are two shapes. In production the coin is
         * deployed by the CREATE2 helper and initialized by the factory that
         * helper serves. Deployed directly — a test, a script — the deployer is
         * the initializer, and it is already the only party that could have
         * done either.
         */
        if (msg.sender != deployedBy && msg.sender != _deployersFactory()) {
            revert NotFactory();
        }

        if (p.buyTaxBps < MIN_TAX_BPS || p.buyTaxBps > MAX_TAX_BPS) revert InvalidTax(p.buyTaxBps);
        if (p.sellTaxBps < MIN_TAX_BPS || p.sellTaxBps > MAX_TAX_BPS) {
            revert InvalidTax(p.sellTaxBps);
        }

        if (p.protocolBps > MAX_PROTOCOL_BPS) revert InvalidProtocolShare(p.protocolBps);

        uint256 split = uint256(p.dividendBps) + p.creatorBps + p.burnBps;
        if (split != BPS) revert InvalidSplit(split);

        /*
         * Something other than the burn has to be left, or the coin breaks in
         * two different ways at once.
         *
         * `burnBps = 10000` passes the sum above — dividends and creator both
         * zero — and then: after graduation `_liquidate` computes a burn equal
         * to the whole slice, leaves nothing to sell, and returns before the
         * burn is carried out, so the tax piles up in the contract forever and
         * is never burned at all. And on the curve, where there is nothing to
         * burn, the split divides by `dividendBps + creatorBps` — zero — and
         * every wei goes to the holders instead. A coin advertised as burning
         * all of its tax would burn none of it and pay all of it out.
         *
         * One basis point of something else is enough to keep both paths sane,
         * so that is all this asks for.
         */
        if (p.burnBps == BPS) revert InvalidSplit(split);

        /*
         * A dividend coin has to pay a dividend.
         *
         * The split is checked to total 10,000 and nothing more, so a share of
         * zero to holders passes — a coin taking five percent of every trade
         * and handing all of it to its creator, listed beside the others and
         * described the same way. It also rules out the mirror case of the burn
         * check above, `creatorBps == 10000`, since the three must total the
         * whole and holders now have some of it.
         */
        if (p.dividendBps == 0) revert NoDividendShare();

        /*
         * And the tax has to be reachable.
         *
         * Liquidation is the ONLY thing that ever moves tax out of this
         * contract, and it runs on a sell once the balance reaches
         * `swapThreshold`. Set that beyond the supply — or to zero, which the
         * check reads as "never" — and the tax accrues on every trade and stays
         * forever: not sold, not burned, not paid, and not recoverable, because
         * the coin has no owner and no way to sweep itself. Measured at 9.8M
         * coins collected and not one wei distributed.
         *
         * The launch form sends a ten-thousandth of the supply. A hundredth is
         * a hundred times that and still leaves the tax reachable within a
         * day's trading, so this rejects the unreachable without dictating a
         * policy to anyone launching through the contracts directly.
         */
        if (p.swapThreshold == 0 || p.swapThreshold > p.totalSupply / 100) {
            revert InvalidSwapThreshold(p.swapThreshold);
        }

        if (
            p.minDividendBalance < MIN_DIVIDEND_BALANCE_FLOOR
                || p.minDividendBalance > MIN_DIVIDEND_BALANCE_CEILING
        ) revert InvalidDividendFloor(p.minDividendBalance);

        factory = msg.sender;
        locker = p.locker;
        creator = p.creator;
        pairToken = p.pairToken;
        // Worked out by the factory, which is the only thing that can call
        // this, and which has the room for the arithmetic — see
        // XLaunchTaxFactory._pairAddress. The coin was doing it itself until
        // its creation code and the deployer that carries it together crossed
        // the 24,576-byte ceiling; this contract is the one with no room left.
        reservedPair = p.reservedPair;
        protocolTreasury = p.protocolTreasury;
        protocolBps = p.protocolBps;

        _tokenName = p.name;
        _tokenSymbol = p.symbol;
        metadataURI = p.metadataURI;

        buyTaxBps = p.buyTaxBps;
        sellTaxBps = p.sellTaxBps;
        dividendBps = p.dividendBps;
        creatorBps = p.creatorBps;
        burnBps = p.burnBps;
        swapThreshold = p.swapThreshold;

        distributor =
            new XLaunchDividendDistributor(address(this), p.pairToken, p.minDividendBalance);

        // The whole supply to the factory, which places it in the pair inside
        // this same transaction. It is never held by a person.
        _mint(msg.sender, p.totalSupply);
    }

    /// @notice Called once by the factory, before any trading, when this coin
    ///         is to live on a bonding curve first.
    function setCurve(address curve_, address router_) external {
        if (msg.sender != factory) revert NotFactory();
        if (curve != address(0)) revert AlreadyInitialized();
        curve = curve_;
        curveRouter = router_;
    }



    /**
     * @notice Called once, immediately after the pair exists.
     * @dev By the factory for a direct launch, or by the curve at graduation —
     *      the curve is the one that opens the pair, so it is the one that
     *      knows the address.
     */
    function setPair(address pair_) external {
        if (msg.sender != factory && msg.sender != curve) revert NotFactory();
        if (pair != address(0)) revert AlreadyInitialized();

        /*
         * The pair has to be a pair between THIS coin and its quote token.
         *
         * The coin sells its tax straight into whatever address is written
         * here, so a wrong one is not a cosmetic error — it is where the
         * holders' money goes. Asking the pair which two tokens it holds is the
         * question that actually matters, and it is answered by the pair
         * itself, so no third address has to be trusted to answer it honestly.
         */
        address t0;
        address t1;
        // Asked defensively: an address that is not a pair answers neither
        // question, and "it did not answer" should reach the caller as the same
        // plain refusal as "it answered wrongly" rather than as a bare,
        // dataless revert nobody can read.
        try IUniswapV2Pair(pair_).token0() returns (address a) {
            t0 = a;
            try IUniswapV2Pair(pair_).token1() returns (address b) {
                t1 = b;
            } catch {}
        } catch {}
        bool holdsBoth = (t0 == address(this) && t1 == pairToken)
            || (t1 == address(this) && t0 == pairToken);
        if (!holdsBoth) revert NotThePairForThisCoin();

        pair = pair_;

        /*
         * Start the price window here, at the moment the pool opens.
         *
         * Liquidation averages the price over the stretch since this was last
         * read, and it declines to sell until that stretch is long enough to
         * mean anything. Taking the first reading now rather than at the first
         * attempted sale means the clock is already running while the coin is
         * being traded, so the first liquidation is not itself the thing that
         * starts it and then has to be thrown away.
         */
        priceRefTime = uint32(block.timestamp);
        priceCumulativeRef = IUniswapV2Pair(pair_).token0() == address(this)
            ? IUniswapV2Pair(pair_).price0CumulativeLast()
            : IUniswapV2Pair(pair_).price1CumulativeLast();

        // Liquidity is seeded before this is called — the pair does not exist
        // to be named until it has been created and filled — so during that
        // window the pair looked like an ordinary holder and accrued shares on
        // half the supply. Clearing them here is what makes the ordering safe;
        // without it the pool would quietly collect most of every dividend.
        distributor.setShare(pair_, 0);
    }

    /// @notice Called by the factory at the end of the launch transaction,
    ///         after the creator's opening buy, so every later trade in the
    ///         window is capped.


    function name() public view override returns (string memory) {
        return _tokenName;
    }

    function symbol() public view override returns (string memory) {
        return _tokenSymbol;
    }

    /// @notice Combined cost of a round trip, in basis points. For the UI, so
    ///         the number a buyer is quoted comes from the coin itself.
    function roundTripTaxBps() external view returns (uint256) {
        return uint256(buyTaxBps) + sellTaxBps;
    }

    // -------------------------------------------------------------------------
    //  Transfers
    // -------------------------------------------------------------------------

    /**
     * @dev Addresses that neither pay tax nor earn dividends.
     *
     *      The pair is the important one: it holds most of the supply, so
     *      counting it as a holder would send nearly every dividend back into
     *      the pool. The rest are plumbing — this contract while it is selling
     *      tax, the distributor holding rewards, the factory during the launch
     *      transaction, the locker holding LP, and the burn sink.
     */
    function _excluded(address who) internal view returns (bool) {
        return who == address(this) || who == address(distributor) || who == factory
            || who == locker || who == BURN_SINK || who == curve || who == address(0);
    }


    /**
     * @dev Is this address a market for this coin?
     *
     *      A dividend coin used to tax one address: the pair it graduated into.
     *      Every other venue for the same coin — a second pair against a
     *      different quote, one on another factory, anything of that shape —
     *      traded free of the tax, which is to say free of the dividend, the
     *      burn and the creator's share all at once. Nothing stops such a pool
     *      being opened; and if the liquidity went there, what is left is an
     *      ordinary memecoin with a paragraph about dividends attached.
     *
     *      A pool cannot hide what it is. It has to hold the coin, so the coin
     *      has to be sent to it, and every constant-product pool worth trading
     *      on will say which two tokens it holds. Asking is therefore a
     *      question about behaviour rather than a list somebody has to keep —
     *      no registry, no owner, nothing to add a venue to after the fact.
     *
     *      Asked once per contract and remembered, so the cost falls on the
     *      first trade against a venue and not on the rest. An address with no
     *      code is not a market and is not remembered: it may become one, and a
     *      remembered "no" would outlive the truth.
     *
     *      Two things this does NOT catch, said plainly so they are known
     *      rather than discovered. A venue that holds the coin without
     *      admitting to it — a custom AMM with no token0() — is never
     *      recognised; closing that would mean taxing every contract, bridges
     *      and multisigs included. And a verdict of "not a market" is kept for
     *      good, so a PROXY judged before its implementation made it a pool
     *      stays untaxed afterwards. Both are narrower than the hole this
     *      closes, which was every venue but one.
     */
    function _isMarket(address who) private returns (bool) {
        if (who == pair) return true;
        if (who.code.length == 0) return false;

        uint8 verdict = _marketVerdict[who];
        if (verdict != 0) return verdict == 2;

        /*
         * BOTH selectors have to answer, and the two answers have to differ.
         *
         * Asking for either one alone and taking the first `yes` recognised
         * anything that happened to expose a `token0` naming this coin — a
         * vault, a staking contract, a bridge adapter — and taxed it as a
         * venue while cutting it out of dividends. A pool is a pair: it holds
         * two different tokens and says so from both selectors. Requiring both
         * costs nothing in coverage, because every constant-product pool worth
         * trading on answers both, and it drops the whole class of contracts
         * that merely resemble one from the side.
         *
         * Asked without an interface so a contract that answers neither costs
         * one failed call rather than a revert to catch.
         */
        (bool has0, address t0) = _reportedToken(who, 0x0dfe1681);
        (bool has1, address t1) = _reportedToken(who, 0xd21220a7);
        bool yes = has0 && has1 && t0 != t1 && (t0 == address(this) || t1 == address(this));
        _marketVerdict[who] = yes ? 2 : 1;

        /*
         * A market recognised HERE may already be carrying shares, and they
         * have to be given up at the moment it is recognised.
         *
         * This question is only ever asked once a pair exists — during the
         * curve phase `_update` returns before reaching it — so a contract
         * shaped like a pool can be filled with coins while nobody is asking,
         * and `_syncShares` credits it like any other holder. From the verdict
         * on, `_syncShares` SKIPS a market rather than zeroing it, so without
         * this line the share count it happened to be holding at this instant
         * would simply stay: the coins walk back out, the shares do not, and
         * the register is left with a holder that owns nothing, can never call
         * `claim`, and takes a cut of every dividend the coin will ever pay.
         * Measured on a fork: 422,388,705 phantom shares — 35% of the register
         * — for 10 wNVDAx parked and withdrawn, with `totalShares` left larger
         * than the supply that exists.
         *
         * Settling here rather than skipping costs one call, once per market.
         * What the market accrued BEFORE it was recognised stays as its `owed`
         * and is stranded; that is bounded by the curve phase and cannot grow,
         * which is the whole difference between a leak and a scar.
         *
         * `setShare` is accounting and nothing else — it never transfers and
         * cannot revert — so it is safe on the transfer path.
         */
        if (yes && address(distributor) != address(0)) {
            distributor.setShare(who, 0);
        }
        return yes;
    }

    /// @dev What `who` answers to `sel`, and whether it answered at all with
    ///      something that is an address rather than 32 bytes of anything.
    function _reportedToken(address who, bytes4 sel)
        private
        view
        returns (bool ok, address token)
    {
        bytes memory out;
        (ok, out) = who.staticcall(abi.encodeWithSelector(sel));
        if (!ok || out.length != 32) return (false, address(0));
        token = abi.decode(out, (address));
        ok = token != address(0);
    }

    function _update(address from, address to, uint256 value) internal override {
        /*
         * One address is closed while the coin is on the curve: the pool it
         * will graduate into.
         *
         * Coins parked there before graduation are not a sideways trade, they
         * are a claim on the migration. A Uniswap V2 pair address is CREATE2
         * and therefore knowable before it exists, so anyone could send coins
         * to it, add the quote side, mint LP against them and wait — and
         * graduation then pours the entire migration allocation and everything
         * the curve raised into a pool where that LP is already sitting.
         * Measured on a fork: 4 wNVDAx in, 21.6 of the 41.8 raised back out,
         * plus 214M coins.
         *
         * This used to be enforced by refusing every transfer that did not
         * involve the curve, which stopped the same attack by stopping
         * everything — holders could not send each other coins at all, and a
         * blanket freeze is a much bigger thing to ask people to trust than the
         * one address it was really protecting. The address is computed at
         * launch and is the only one closed; ordinary transfers are ordinary.
         */
        if (
            pair == address(0) && reservedPair != address(0) && to == reservedPair
                && !_excluded(from)
        ) {
            // The curve and the factory are the ones that fill this pool, and
            // they do it before anybody is told the pair exists — the seeding
            // transfer lands here with `pair` still unset, so they have to be
            // let through or graduation would refuse itself.
            revert TransferRestricted();
        }

        /*
         * There is no wallet cap on a dividend coin, and there never really
         * was one.
         *
         * The field existed and could not fire. Its window was counted from
         * launch — three hundred blocks, about ten minutes — while the cap is
         * only consulted once a pair exists, and reaching a pair means buying
         * a curve out for thousands of dollars. No coin has ever done that
         * inside ten minutes, so the check was dead on every path: skipped
         * outright during the curve phase, expired by the time the pool opened.
         *
         * A scanner flagged the shape of the code guarding it, which was fair —
         * the shape was the only real thing about it. Carrying a defence that
         * cannot trigger is worse than not claiming one, so it is gone. The
         * anti-snipe cap belongs to the V3 product, where a pool exists from
         * the first block and the window means something.
         */

        // The contract selling its own tax must not be taxed, and must not
        // recurse into another sale.
        if (_swapping || pair == address(0) || _excluded(from) || _excluded(to)) {
            super._update(from, to, value);
            _syncShares(from, to);
            return;
        }

        bool isBuy = _isMarket(from);
        bool isSell = _isMarket(to);

        // Wallet to wallet is untaxed. Only trades pay.
        if (!isBuy && !isSell) {
            super._update(from, to, value);
            _syncShares(from, to);
            return;
        }

        // Liquidate on SELLS only, never on buys. During a buy the pair is
        // inside its own reentrancy lock, and swapping back into it from here
        // would revert the buyer's trade for reasons they could never diagnose.
        //
        // A sale into a SECOND market is a sell like any other and pays like
        // one, but it must not set the liquidation going: the coin sells its
        // tax into `pair`, and doing that from inside somebody else's pool is
        // a swap in the middle of a swap. The tax waits for a trade on the
        // pair, which is where it can be sold.
        if (to == pair && balanceOf(address(this)) >= swapThreshold && swapThreshold != 0) {
            _liquidate();
        }

        uint16 rate = isBuy ? buyTaxBps : sellTaxBps;
        uint256 tax = (value * rate) / BPS;

        if (tax != 0) {
            super._update(from, address(this), tax);
            emit TaxCollected(from, tax, isBuy);
        }

        uint256 net = value - tax;
        super._update(from, to, net);
        _syncShares(from, to);
    }


    /**
     * @dev Tell the distributor both sides' new balances.
     *
     *      Accounting only — see XLaunchDividendDistributor. This can never
     *      revert on a holder's behalf, so no transfer of this coin can be
     *      blocked by anything to do with dividends.
     */

    /// @dev A market this coin has already recognised. Reads the cache only —
    ///      no calls, and no verdict is formed here.
    function _judgedMarket(address who) private view returns (bool) {
        return who == pair || _marketVerdict[who] == 2;
    }

    function _syncShares(address from, address to) private {
        if (address(distributor) == address(0)) return;
        /*
         * Markets do not hold, they store.
         *
         * The pair was always excluded here, for the reason in `_excluded`: it
         * holds most of the supply, so counting it as a holder would send
         * nearly every dividend straight back into the pool. A second market is
         * the same thing wearing a different address — and teaching the coin to
         * TAX one without teaching it to stop COUNTING one would have been
         * worse than leaving it untaxed: the dividend it now pays would accrue
         * to an address that cannot call `claim`, sit in `totalDeposited` for
         * good, and dilute every real holder by the whole float sitting in that
         * pool.
         *
         * Read from the verdict already cached rather than asked again: this
         * runs on every transfer, including ones that never computed a side,
         * and a plain SLOAD costs nothing next to two external calls.
         *
         * The curve's router is skipped as well. It is deliberately NOT in
         * `_excluded` — after the pair opens it must pay tax like any address —
         * but it does hold coins for a few lines in the middle of a sale, and
         * dividends funded during that same transaction would be credited to a
         * contract that has no way to claim them. Excluded from SHARES only;
         * its tax treatment is untouched.
         */
        if (
            from != address(0) && !_judgedMarket(from) && from != curveRouter
                && !_excluded(from)
        ) {
            distributor.setShare(from, balanceOf(from));
        }
        if (to != address(0) && !_judgedMarket(to) && to != curveRouter && !_excluded(to)) {
            distributor.setShare(to, balanceOf(to));
        }
    }

    /**
     * @dev Sell the accrued tax for the quote token and split the proceeds.
     *
     *      Failures are swallowed on purpose. This runs inside somebody else's
     *      sell, and if the pair is thin or the swap reverts for any reason,
     *      the right outcome is that their trade still goes through and the tax
     *      waits for the next attempt — not that trading in the coin stops
     *      until an admin intervenes. There is no admin.
     */
    function _liquidate() private {
        uint256 amount = balanceOf(address(this));
        if (amount == 0) return;

        /*
         * Cap FIRST, then burn what is actually being processed.
         *
         * The burn used to be taken from the whole accrued balance while only
         * the capped slice was sold, so whatever the cap left behind was burned
         * again on the next liquidation, and again after that. A coin
         * configured to burn 5% burned 15.7% in a measured run — the missing
         * third came out of the holders' and the creator's shares. Each unit of
         * tax now passes through this once and is burned at the rate the
         * creator actually chose.
         */
        uint256 cap = (balanceOf(pair) * MAX_LIQUIDATION_BPS_OF_POOL) / BPS;
        if (cap == 0) return;
        if (amount > cap) amount = cap;

        /*
         * The burn is decided here but only carried out if the sale below
         * actually goes through.
         *
         * Burning first looked harmless while the swap was wrapped in a
         * try/catch that quietly left the tax accrued for the next sell. It was
         * not: a Uniswap V2 pair is locked for the duration of a flash swap, so
         * anyone can borrow a coin from the pair and repay it, have the
         * repayment count as a sell, and watch the liquidation's own swap
         * revert on that lock. The catch swallowed it — but the burn had
         * already happened. Sixty rounds of this cost an attacker five
         * hundredths of a coin and destroyed 1.27M of the dividend pot without
         * a single wei ever reaching a holder. Burn and sale now live or die
         * together.
         */
        uint256 burning = burnBps == 0 ? 0 : (amount * burnBps) / BPS;
        amount -= burning;
        if (amount == 0) return;

        _swapping = true;

        // The output goes to the distributor, not here. Uniswap V2 rejects a
        // swap whose recipient is one of the pair's own tokens — `to` may not
        // be this contract — so the proceeds land there and the slices that are
        // not dividends are released back out below.
        address sink = address(distributor);
        uint256 before = IERC20(pairToken).balanceOf(sink);

        /*
         * Called on itself so the whole sale can be abandoned as one.
         *
         * The coins have to reach the pair BEFORE the pair will swap them, and
         * a pair can refuse — it is locked for the duration of a flash swap,
         * and anyone may open one. A try/catch only rolls back what the callee
         * did, so sending the coins from here and catching there would leave
         * them sitting in the pool as a donation. Going through an external
         * call to this same contract puts the transfer inside the frame that
         * gets rolled back, and a refused sale then costs nothing at all: the
         * tax stays where it was and the next sell tries again.
         */
        uint256 received;
        bool sold;
        // Judged out here, so a refusal still leaves the reference moved on.
        if (_priceIsSane()) try this.sellTaxIntoPair(amount, sink) {
            received = IERC20(pairToken).balanceOf(sink) - before;
            sold = true;
        } catch {
            // Left accrued, burn and all; the next sell tries again.
        }

        if (sold) {
            if (burning != 0) {
                _burn(address(this), burning);
                emit TaxBurned(burning);
            }
            emit TaxLiquidated(amount, received);
            if (received != 0) _distribute(received);
        }

        _swapping = false;
    }

    /**
     * @notice Sell `amount` of accrued tax into this coin's own pair.
     *
     * @dev External only so `_liquidate` can wrap it in a try/catch; it refuses
     *      every caller but this contract, and `_swapping` is already true when
     *      it runs, so the transfer below is untaxed and cannot recurse.
     *
     *      NO ROUTER IS INVOLVED, and that is the point. The coin used to hand
     *      an allowance over its own balance to an address the factory had
     *      supplied, then call it and read the result. Both halves of that were
     *      trouble: whatever validation the address passed, it was still the
     *      one deciding whether the sale really happened, and an allowance that
     *      outlived the call was a standing claim on tax that had not been
     *      collected yet. A pair speaks a narrower language — hand it the
     *      coins, tell it how much to send back, and it either does that or
     *      reverts on its own invariant — so there is nothing left to trust and
     *      nothing left approved.
     */
    function sellTaxIntoPair(uint256 amount, address sink) external {
        if (msg.sender != address(this)) revert OnlySelf();

        address p = pair;
        (uint112 r0, uint112 r1, uint32 tsLast) = IUniswapV2Pair(p).getReserves();
        bool coinIsToken0 = IUniswapV2Pair(p).token0() == address(this);
        (uint256 rCoin, uint256 rQuote) =
            coinIsToken0 ? (uint256(r0), uint256(r1)) : (uint256(r1), uint256(r0));
        if (rCoin == 0 || rQuote == 0) revert LiquidationShortfall();

        // Uniswap's own formula, pool fee and all. The coin is excluded from
        // its own tax, so the pair receives exactly `amount` and this is
        // exactly what its invariant will allow back out.
        uint256 inWithFee = amount * 997;
        uint256 out = (inWithFee * rQuote) / (rCoin * 1000 + inWithFee);
        if (out == 0) revert LiquidationShortfall();

        tsLast; // the price was judged before this call — see _priceIsSane

        _update(address(this), p, amount);
        (uint256 out0, uint256 out1) = coinIsToken0 ? (uint256(0), out) : (out, uint256(0));
        IUniswapV2Pair(p).swap(out0, out1, sink, "");
    }

    /**
     * @dev Is the pool quoting a price, or the wreckage of somebody standing
     *      on it?
     *
     *      Sizing the sale off the reserves as they stand is no defence against
     *      somebody who moved those reserves a moment earlier: everything
     *      derived from them agrees with the manipulation, and the tax goes out
     *      at whatever was staged for it. The pair's own accumulator answers
     *      that, because it sums over TIME — holding a price away from the
     *      market costs an attacker for every block they hold it, where a
     *      sandwich costs them nothing beyond fees.
     *
     *      RETURNS rather than reverts, and is called from `_liquidate` rather
     *      than from inside the sale, because of what has to survive a refusal.
     *      The reference is re-anchored here on EVERY reading that has a real
     *      window behind it, pass or fail; done inside the sale it would be
     *      rolled back along with it, and the coin would stay anchored to a
     *      price the market had left. That was not theoretical — a holder
     *      dumping their whole position took a live pool to 4% of where it had
     *      been, which is a real move and not an attack, and the tax then had
     *      no way back until the old average aged out. Re-anchoring means the
     *      worst case is one window: five minutes later the coin is judging
     *      against where the market actually is.
     *
     *      An attacker gains nothing from the re-anchor. To be judged against
     *      their own price they have to still be holding it a full window
     *      later, with arbitrage pulling against them the whole time, for a
     *      slice capped at half a percent of the pool.
     */
    function _priceIsSane() private returns (bool) {
        address p = pair;
        (uint112 r0, uint112 r1, uint32 tsLast) = IUniswapV2Pair(p).getReserves();
        bool coinIsToken0 = IUniswapV2Pair(p).token0() == address(this);
        (uint256 rCoin, uint256 rQuote) =
            coinIsToken0 ? (uint256(r0), uint256(r1)) : (uint256(r1), uint256(r0));
        if (rCoin == 0 || rQuote == 0) return false;

        uint256 cum = coinIsToken0
            ? IUniswapV2Pair(p).price0CumulativeLast()
            : IUniswapV2Pair(p).price1CumulativeLast();

        // The pair only folds elapsed time into the accumulator when somebody
        // trades, so bring it up to now the way Uniswap's own oracle does.
        uint32 ts = uint32(block.timestamp);
        uint256 spotQ112 = (rQuote << 112) / rCoin;
        unchecked {
            if (tsLast != ts) cum += spotQ112 * uint32(ts - tsLast);
        }

        uint32 refTime = priceRefTime;
        uint32 age;
        unchecked {
            age = ts - refTime;
        }

        // Nothing to average over yet. Start the clock and wait.
        if (refTime == 0) {
            priceRefTime = ts;
            priceCumulativeRef = cum;
            return false;
        }
        // Too short a window to mean anything: an average over seconds is just
        // the price, sandwich included. Left un-anchored so it keeps growing.
        if (age < TWAP_MIN_WINDOW) return false;

        uint256 avgQ112;
        unchecked {
            avgQ112 = (cum - priceCumulativeRef) / age;
        }

        priceRefTime = ts;
        priceCumulativeRef = cum;

        return spotQ112 * BPS >= avgQ112 * TWAP_MIN_BPS;
    }

    /**
     * @dev Split proceeds that are already sitting in the distributor.
     *
     *      Order matters: the creator's and burn slices are released FIRST, and
     *      only then is `deposit` called. Deposit shares out whatever is left
     *      unattributed, so the dividend slice needs no arithmetic of its own —
     *      it is the remainder, and rounding dust lands with the holders rather
     *      than being stranded.
     */
    /**
     * @dev Who the creator slice goes to, asked of the factory each time.
     *
     *      The factory can redirect it — the creator moving their own income,
     *      or an admin performing a community takeover on an abandoned project.
     *      Asked rather than stored so this coin keeps no setter of its own.
     *
     *      A factory that reverts or answers with nothing falls back to the
     *      launching wallet. This runs inside a liquidation, and a liquidation
     *      that fails leaves the tax stuck until the next sale — so the answer
     *      to "the registry is unreachable" has to be "pay who we always paid",
     *      not "stop paying anyone".
     */
    function _creatorPayee() private view returns (address) {
        try IXLaunchTaxFactory(factory).creatorRecipient(address(this)) returns (address to) {
            return to == address(0) ? creator : to;
        } catch {
            return creator;
        }
    }

    /**
     * @notice Split quote the curve has already delivered to the distributor.
     *
     * @dev    Dividends start on the bonding curve, not at graduation.
     *
     *         There is no pair to sell tax against while the curve is the
     *         market, so the tax cannot be taken in coins the way `_liquidate`
     *         takes it later. The curve takes it in QUOTE instead — a surcharge
     *         on its own trading fee — hands it straight to the distributor and
     *         calls this. The split is then the same code, the same
     *         `protocolBps`, and the same creator-to-holder ratio as after
     *         graduation, so a holder's share does not change shape when the
     *         pair opens; only where the tax is collected does.
     *
     *         The burn slice has nothing to burn here: every coin in existence
     *         is either sold to a holder or held back by the curve for the pair,
     *         and destroying either would break the curve's promise to deliver
     *         what it still owes. `_distribute` divides by
     *         `dividendBps + creatorBps`, so on the curve the burn's share is
     *         split between the creator and the holders in the ratio the
     *         creator chose. Burning begins with the first liquidation after
     *         graduation.
     *
     *         The amount MUST already be sitting unattributed in the
     *         distributor — the curve transfers first and calls second.
     */
    function settleCurveTax(uint256 amount) external {
        if (msg.sender != curve) revert OnlyCurve();
        if (amount == 0) return;
        _distribute(amount);
    }

    function _distribute(uint256 received) private {
        uint256 toProtocol = (received * protocolBps) / BPS;
        uint256 rest = received - toProtocol;

        // Measured against the shares that SURVIVED the burn, so choosing to
        // burn more does not quietly shrink the creator relative to holders —
        // the ratio a creator picked between the two is the ratio they get.
        uint256 shares = uint256(dividendBps) + creatorBps;
        uint256 toCreator = shares == 0 ? 0 : (rest * creatorBps) / shares;

        /*
         * Each payout is caught on its own.
         *
         * This runs in the SUCCESS arm of the try/catch around the swap, and
         * Solidity does not catch a revert raised there — so a payee that
         * cannot receive would revert the stranger's trade that triggered the
         * liquidation, and every trade after it. That is not hypothetical: the
         * tokenized shares screen recipients against a sanctions oracle, and
         * the creator's payee is an address the platform can point anywhere.
         *
         * A refused slice is simply not released. It stays unattributed, which
         * means `deposit` below hands it to the holders — a blocked creator
         * donates their share rather than freezing the market for everybody.
         */
        if (toProtocol != 0) {
            try distributor.releaseTo(protocolTreasury, toProtocol) {} catch {}
        }
        if (toCreator != 0) {
            try distributor.releaseTo(_creatorPayee(), toCreator) {} catch {}
        }

        uint256 toDividends = distributor.deposit();

        /*
         * Nobody eligible means nobody banks it for later.
         *
         * `deposit` cannot divide by zero shares, so it used to leave the money
         * where it was and try again next time. That quietly built a prize: a
         * coin whose holders have all sold, or are all under the creator's
         * dividend floor, accrues tax trade after trade with no owner — and the
         * next wallet to hold a share takes the entire accumulation in one
         * transaction. Measured at the shipped floor: 0.5926 of a 0.5927 pot,
         * to somebody who funded none of it and sold immediately after.
         *
         * So it is settled at collection instead of banked. The protocol
         * treasury is the sink rather than the creator, because the creator is
         * the one who chooses the dividend floor and would otherwise be paid
         * for setting it out of reach.
         */
        if (toDividends == 0) {
            uint256 orphaned = distributor.unattributed();
            if (orphaned != 0) {
                try distributor.releaseTo(protocolTreasury, orphaned) {} catch {}
            }
        }

        emit FundsSplit(toDividends, toCreator, toProtocol);

        /*
         * Push what was just funded out to holders, and never let it stop a
         * trade.
         *
         * Dividends arriving on their own is the point of the product — a
         * holder who never visits the site should still be paid. But this runs
         * inside somebody else's transfer, and an audit of the previous version
         * found that a revert on this path freezes every sell of the coin,
         * permanently, with no admin able to undo it. So the whole call is
         * swallowed: a failed pass costs a rotation, not a market.
         *
         * The budget is what a trade can afford to carry. The distributor stops
         * on it and remembers where it got to, so the work is spread across
         * trades rather than landed on one unlucky trader.
         *
         * And it is bounded by a COUNT, with no gas arithmetic anywhere on the
         * path. That is the third shape this bound has taken, and the first one
         * that a wallet can estimate.
         *
         * A budget passed as an argument was an honour system, so a slow holder
         * could eat the trade's gas. A real `{gas:}` stipend fixed that and
         * broke something worse: `{gas: N}` means "N OR 63/64 of what is left",
         * so how much the pass could afford still depended on how much the
         * sender gave — and `eth_estimateGas` finds the smallest limit that
         * works, which is one where the pass quietly does nothing. Run at that
         * estimate plus a wallet's margin and the pass suddenly can afford to
         * work, and spends what nobody counted. A seller's transaction died at
         * exactly its limit for that reason: 728,716 of 728,716, no logs.
         *
         * Two holders costs the same to estimate as to execute. The reward
         * token is the coin's own pair token — ours, not arbitrary — so there
         * is no untrusted callee here to need a stipend from.
         */
        try distributor.processFixed(AUTO_PAYOUT_HOLDERS) {} catch {}
    }
}
