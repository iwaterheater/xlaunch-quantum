// SPDX-License-Identifier: MIT
pragma solidity ^0.8.26;

// =============================================================================
//   xlaunch.fun — memecoin launchpad on X Layer
//   https://xlaunch.fun   ·   https://x.com/xlaunchfun
// =============================================================================

import {ReentrancyGuard} from "@openzeppelin/contracts/utils/ReentrancyGuard.sol";
import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";
import {SafeERC20} from "@openzeppelin/contracts/token/ERC20/utils/SafeERC20.sol";

import {XLaunchTaxToken, PROTOCOL_BPS_CEILING} from "../tax/XLaunchTaxToken.sol";
import {XLaunchTaxTokenDeployer} from "../tax/XLaunchTaxTokenDeployer.sol";
import {XLaunchCurve} from "../tax/XLaunchCurve.sol";
import {LaunchGate, LaunchPermit} from "./LaunchGate.sol";
import {XLaunchUpgrades} from "./XLaunchUpgrades.sol";

/**
 * @title XLaunchDividendFactory
 * @notice Launches dividend coins onto a bonding curve.
 *
 *         A dividend coin takes its cut on every transfer, which Uniswap V3
 *         cannot carry, so it lives on Uniswap V2. It gets there through a
 *         curve: buyers put up the quote side, and when the curve sells out it
 *         opens the pair itself and burns the liquidity's shares.
 *
 *         Successor of XLaunchTaxFactory. Two things are new: a launch without
 *         the platform's post-quantum signature is refused, and the contract
 *         stands behind an XLaunchProxy, so its code can be replaced through
 *         XLaunchUpgrades.
 *
 *         WHAT A REPLACEMENT REACHES
 *
 *         A coin and its curve are whole contracts of their own with no way to
 *         change them, and the liquidity of a coin that left its curve belongs
 *         to nobody. But live coins do ask this contract two things, and new
 *         code answers them too:
 *
 *           - a curve that sells out calls `onGraduated` here, and the coin takes
 *             its pair from here. New code without it, or with bad intent, keeps
 *             coins from leaving their curve; selling back to the curve works
 *             all the same;
 *           - a coin asks who its creator's share goes to.
 *
 *         So before replacing this code, test that a coin launched on the old
 *         one still graduates (test/UpgradeableDividends.t.sol).
 */
contract XLaunchDividendFactory is LaunchGate, ReentrancyGuard {
    using SafeERC20 for IERC20;

    /// @dev Where the coin sends its burn slice. Not address(0): a V2 pair
    ///      rejects it, and the coin shares this address with the curve's LP.
    address public constant BURN_SINK = 0x000000000000000000000000000000000000dEaD;

    XLaunchTaxTokenDeployer public immutable TOKEN_DEPLOYER;
    address public immutable V2_FACTORY;
    /// @dev Handed to each coin, which uses it to sell collected tax. This
    ///      factory never calls it.
    address public immutable V2_ROUTER;
    address public immutable PROTOCOL_TREASURY;

    /**
     * @notice The router that lets somebody buy a curve-stage coin with OKB.
     *
     * @dev Owner-settable, and snapshotted into each coin at launch: a coin
     *      trusts the router it was born with and cannot be handed a different
     *      one later. Zero is fine — the coin simply has no router and trades
     *      only in its pair token, which is what it did before this existed.
     */
    address public curveRouter;

    struct LaunchConfig {
        /**
         * @dev The token the coin is quoted against — and what its holders are
         *      paid dividends in. Must be non-rebasing and must not itself take
         *      a fee on transfer: a quote token that shrinks in transit would
         *      corrupt the dividend accounting on every liquidation.
         */
        address pairToken;
        uint256 totalSupply;
        bool enabled;
        /**
         * @dev The curve's shape.
         *
         *      `virtualQuote / virtualToken` is the opening price, so a whole
         *      supply opens at `virtualQuote * totalSupply / virtualToken` —
         *      the number the site shows as the starting valuation. Whatever
         *      `curveTokens` leaves over is held back to open the pair with,
         *      alongside everything the curve raised.
         */
        uint256 virtualToken;
        uint256 virtualQuote;
        uint256 curveTokens;
        uint16 curveFeeBps;
    }

    struct LaunchParams {
        string name;
        string symbol;
        string metadataURI;
        uint16 buyTaxBps;
        uint16 sellTaxBps;
        uint16 dividendBps;
        uint16 creatorBps;
        uint16 burnBps;
        uint256 minDividendBalance;
        uint256 swapThreshold;
    }

    struct LaunchedToken {
        address creator;
        address curve;
        address pairToken;
        address distributor;
        /// Zero until the curve sells out and opens the pair.
        address pair;
        uint256 launchConfigId;
    }

    LaunchConfig[] private _launchConfigs;
    mapping(address => LaunchedToken) private _launchedTokens;

    /**
     * @dev Where a coin's creator slice is actually paid, when it is not the
     *      creator.
     *
     *      Kept HERE and not in the coin on purpose. The coin's whole claim is
     *      that it has no owner and not one setter — a claim a reader can check
     *      in a minute, and which one admin-callable function would destroy. So
     *      the coin asks this contract who to pay, and this contract is the one
     *      that already has an owner.
     */
    mapping(address => address) private _creatorRecipient;

    bool public launchEnabled;
    uint256 public launchFee;
    /// @notice The most `launchFee` can be set to.
    uint256 public constant MAX_LAUNCH_FEE = 0.1 ether;

    /**
     * @notice The protocol's cut of every coin's tax, in basis points.
     *
     * @dev Owner-settable, but SNAPSHOTTED into each coin at launch. Changing
     *      it prices future launches and can never touch a coin that already
     *      exists — the coin has no setter for its own rate. That is the
     *      difference between a published price and a lever over money that is
     *      already somebody else's.
     *
     *      The coin enforces its own ceiling too, so this cannot be pushed past
     *      it however careless an owner is.
     */
    uint16 public protocolFeeBps;

    error UnknownConfig();
    error ConfigDisabled();
    error LaunchDisabled();
    error InsufficientLaunchFee();
    error LaunchFeeTooHigh(uint256 fee);
    error UnexpectedNativeValue();
    error FeeSendFailed();
    error ProtocolShareTooHigh(uint16 bps);
    error NotTheCurve();
    error NotCreatorOrAdmin();
    error UnknownToken();

    event TokenLaunched(
        address indexed token,
        address indexed creator,
        address curve,
        address pairToken,
        address distributor,
        uint256 configId,
        uint256 initialBuy,
        uint256 boughtTokens
    );
    /**
     * @notice A coin's curve sold out and its pair is open.
     *
     * @dev Emitted HERE rather than only on the curve, and that is the whole
     *      reason `onGraduated` exists. An indexer can subscribe to every coin
     *      and every curve this factory ever creates, because their addresses
     *      appear in this contract's own events — but a pair's address appears
     *      for the first time inside a curve, one level further out, and
     *      subscribing to it would mean discovering contracts from the events
     *      of contracts that were themselves discovered from events. Reporting
     *      the pair back to the factory keeps every address the site needs one
     *      hop from here.
     */
    event Graduated(address indexed token, address indexed pair, uint256 tokens, uint256 quote);
    event ProtocolFeeChanged(uint16 bps);
    event CurveRouterChanged(address router);
    event CreatorRecipientChanged(address indexed token, address recipient, bool byAdmin);
    event LaunchConfigAdded(uint256 indexed configId, address pairToken);
    event LaunchConfigUpdated(uint256 indexed configId);

    constructor(
        XLaunchUpgrades upgrades,
        XLaunchTaxTokenDeployer tokenDeployer,
        address v2Factory,
        address v2Router,
        address treasury
    ) LaunchGate(upgrades) {
        TOKEN_DEPLOYER = tokenDeployer;
        V2_FACTORY = v2Factory;
        V2_ROUTER = v2Router;
        PROTOCOL_TREASURY = treasury;
    }

    /// @notice Sets up a fresh proxy, in the transaction that creates it.
    function initialize(
        uint256 launchFee_,
        uint16 protocolFeeBps_,
        address curveRouter_,
        LaunchConfig[] calldata configs
    ) external initializer {
        if (protocolFeeBps_ > PROTOCOL_BPS_CEILING) revert ProtocolShareTooHigh(protocolFeeBps_);
        if (launchFee_ > MAX_LAUNCH_FEE) revert LaunchFeeTooHigh(launchFee_);
        launchFee = launchFee_;
        launchEnabled = true;
        protocolFeeBps = protocolFeeBps_;
        curveRouter = curveRouter_;
        for (uint256 i; i < configs.length; ++i) {
            _addLaunchConfig(configs[i]);
        }
    }

    // -------------------------------------------------------------------------
    //  Admin
    // -------------------------------------------------------------------------

    function setLaunchEnabled(bool enabled) external onlyOwner {
        launchEnabled = enabled;
    }

    function setLaunchFee(uint256 fee) external onlyOwner {
        if (fee > MAX_LAUNCH_FEE) revert LaunchFeeTooHigh(fee);
        launchFee = fee;
    }

    /// @notice Set the router FUTURE launches will trust. Live coins keep the
    ///         one they were launched with.
    function setCurveRouter(address router) external onlyOwner {
        curveRouter = router;
        emit CurveRouterChanged(router);
    }

    /// @notice Set the protocol's cut for FUTURE launches. Live coins keep the
    ///         rate they were launched with; they have no setter for it.
    function setProtocolFeeBps(uint16 bps) external onlyOwner {
        if (bps > PROTOCOL_BPS_CEILING) revert ProtocolShareTooHigh(bps);
        protocolFeeBps = bps;
        emit ProtocolFeeChanged(bps);
    }

    function addLaunchConfig(LaunchConfig calldata c) external onlyOwner returns (uint256 id) {
        return _addLaunchConfig(c);
    }

    function _addLaunchConfig(LaunchConfig calldata c) private returns (uint256 id) {
        id = _launchConfigs.length;
        _launchConfigs.push(c);
        emit LaunchConfigAdded(id, c.pairToken);
    }

    function updateLaunchConfig(uint256 id, LaunchConfig calldata c) external onlyOwner {
        if (id >= _launchConfigs.length) revert UnknownConfig();
        _launchConfigs[id] = c;
        emit LaunchConfigUpdated(id);
    }

    function launchConfigCount() external view returns (uint256) {
        return _launchConfigs.length;
    }

    function getLaunchConfig(uint256 id) external view returns (LaunchConfig memory) {
        if (id >= _launchConfigs.length) revert UnknownConfig();
        return _launchConfigs[id];
    }

    function getLaunchedToken(address token) external view returns (LaunchedToken memory) {
        return _launchedTokens[token];
    }

    function isXLaunchToken(address token) external view returns (bool) {
        return _launchedTokens[token].creator != address(0);
    }

    /**
     * @notice Who a coin's creator slice is paid to.
     *
     * @dev Read by the coin every time it splits collected tax. Falls back to
     *      the launching wallet, so a coin nobody has ever touched pays exactly
     *      who it always did.
     */
    function creatorRecipient(address token) external view returns (address) {
        address over = _creatorRecipient[token];
        if (over != address(0)) return over;
        return _launchedTokens[token].creator;
    }

    /**
     * @notice Redirect a coin's creator slice.
     *
     *         Two people may call this, for two different reasons. The CREATOR,
     *         to move their own income — a lost key, a move to a multisig, a
     *         handover. The factory's OWNER, for a community takeover: when a
     *         project is abandoned, its fee stream should be able to follow
     *         whoever picked it up rather than paying someone who left.
     *
     * @dev It can only ever move the CREATOR's slice. There is deliberately no
     *      path from here to the holders' dividends or to the burn — an admin
     *      key that could reach those would not be a takeover mechanism, it
     *      would be a backdoor into other people's money.
     */
    function setCreatorRecipient(address token, address recipient) external {
        LaunchedToken storage t = _launchedTokens[token];
        if (t.creator == address(0)) revert UnknownToken();

        bool byAdmin = msg.sender == owner();
        address current = _creatorRecipient[token];
        bool byCreator = msg.sender == (current == address(0) ? t.creator : current);
        if (!byAdmin && !byCreator) revert NotCreatorOrAdmin();

        _creatorRecipient[token] = recipient;
        emit CreatorRecipientChanged(token, recipient, byAdmin && !byCreator);
    }

    /// @notice Called by a coin's own curve, once, when it opens the pair.
    function onGraduated(address token, address pair, uint256 tokens, uint256 quote) external {
        LaunchedToken storage t = _launchedTokens[token];
        if (t.curve == address(0) || msg.sender != t.curve) revert NotTheCurve();
        t.pair = pair;
        emit Graduated(token, pair, tokens, quote);
    }

    // -------------------------------------------------------------------------
    //  Launch
    // -------------------------------------------------------------------------

    bytes32 public constant PERMIT_TYPEHASH = keccak256(
        "XLaunchDividendFactory.LaunchPermit(uint256 chainId,address factory,address token,address creator,address pairToken,uint256 configId,bytes32 paramsHash,uint256 deadline)"
    );

    /**
     * @notice What the platform's key signs to let `creator` launch `token`.
     *
     * @dev    `paramsHash` is keccak256(abi.encode(p)): the name, the ticker,
     *         the metadata link and every fee. The size of the first buy is the
     *         creator's own business and is not covered.
     */
    function permitDigest(
        address token,
        address creator,
        LaunchParams calldata p,
        uint256 configId,
        uint256 deadline
    ) public view returns (bytes32) {
        if (configId >= _launchConfigs.length) revert UnknownConfig();
        return keccak256(
            abi.encode(
                PERMIT_TYPEHASH,
                block.chainid,
                address(this),
                token,
                creator,
                _launchConfigs[configId].pairToken,
                configId,
                keccak256(abi.encode(p)),
                deadline
            )
        );
    }

    /**
     * @notice Deploy a dividend coin and put its whole supply on a curve.
     *
     *         The creator pays the launch fee and nothing else. Buyers put up
     *         the quote token, and when the curve sells out it opens the
     *         Uniswap V2 pair itself with everything it raised, burning the LP.
     *
     * @param initialBuy Optional first purchase, made through the curve on the
     *                   creator's behalf and forwarded to them. Bought at the
     *                   same price as everybody else's; there is no allocation.
     * @param permit The platform's signature on this launch.
     */
    function launchToken(
        LaunchParams calldata p,
        uint256 configId,
        bytes32 userSalt,
        uint256 initialBuy,
        uint256 minTokensOut,
        LaunchPermit calldata permit
    ) external payable nonReentrant returns (address token, address curve) {
        if (!launchEnabled) revert LaunchDisabled();
        if (configId >= _launchConfigs.length) revert UnknownConfig();

        LaunchConfig memory cfg = _launchConfigs[configId];
        if (!cfg.enabled) revert ConfigDisabled();
        if (msg.value != launchFee) {
            if (msg.value < launchFee) revert InsufficientLaunchFee();
            revert UnexpectedNativeValue();
        }

        // Deployed by the helper, initialized from here, so the coin records
        // THIS factory as its factory. Same transaction, so it is never
        // reachable uninitialized.
        token = TOKEN_DEPLOYER.deploy(keccak256(abi.encode(msg.sender, userSalt)));
        _requirePermit(permit, permitDigest(token, msg.sender, p, configId, permit.deadline));
        XLaunchTaxToken(token).initialize(
            XLaunchTaxToken.InitParams({
                name: p.name,
                symbol: p.symbol,
                metadataURI: p.metadataURI,
                creator: msg.sender,
                locker: BURN_SINK,
                pairToken: cfg.pairToken,
                reservedPair: _pairAddress(V2_FACTORY, token, cfg.pairToken),
                protocolTreasury: PROTOCOL_TREASURY,
                totalSupply: cfg.totalSupply,
                protocolBps: protocolFeeBps,
                buyTaxBps: p.buyTaxBps,
                sellTaxBps: p.sellTaxBps,
                dividendBps: p.dividendBps,
                creatorBps: p.creatorBps,
                burnBps: p.burnBps,
                minDividendBalance: p.minDividendBalance,
                swapThreshold: p.swapThreshold
            })
        );

        curve = address(
            new XLaunchCurve(
                token,
                cfg.pairToken,
                V2_FACTORY,
                PROTOCOL_TREASURY,
                cfg.virtualToken,
                cfg.virtualQuote,
                cfg.curveTokens,
                cfg.totalSupply - cfg.curveTokens,
                cfg.curveFeeBps
            )
        );

        // Told before it is funded, so the coin already knows it is in the
        // curve phase when the supply lands and cannot be moved elsewhere.
        XLaunchTaxToken(token).setCurve(curve, curveRouter);
        IERC20(token).safeTransfer(curve, cfg.totalSupply);

        _launchedTokens[token] = LaunchedToken({
            creator: msg.sender,
            curve: curve,
            pairToken: cfg.pairToken,
            distributor: address(XLaunchTaxToken(token).distributor()),
            pair: address(0),
            launchConfigId: configId
        });

        if (launchFee != 0) {
            (bool ok,) = PROTOCOL_TREASURY.call{value: launchFee}("");
            if (!ok) revert FeeSendFailed();
        }

        uint256 bought;
        if (initialBuy != 0) {
            // Measured, not assumed: the refund below is whatever came back
            // ABOVE what this contract already held, so a balance the factory
            // holds for any other reason is never swept out with it.
            uint256 heldBefore = IERC20(cfg.pairToken).balanceOf(address(this));

            IERC20(cfg.pairToken).safeTransferFrom(msg.sender, address(this), initialBuy);
            IERC20(cfg.pairToken).forceApprove(curve, initialBuy);
            /*
             * Bought FOR the creator, not bought and then forwarded.
             *
             * The curve settles the coin's tax the moment it has delivered, so
             * that the buyer is already a holder when their own trade funds the
             * dividend. Buying in the factory's name broke exactly that: the
             * factory is excluded from dividends, so at settlement the coin had
             * no holders at all, the dividend found no owner and the whole
             * holders' slice fell through the orphan path into the treasury.
             * Measured at 0.2021 wNVDAx out of every 10 the creator opened
             * with, on every launch that opened with a buy.
             *
             * Naming a recipient is safe because the curve refuses the reserved
             * pool to every caller before it asks who they are.
             */
            bought = XLaunchCurve(curve).buyFor(initialBuy, minTokensOut, msg.sender);

            /*
             * And the quote that came back with them.
             *
             * An initial buy large enough to clear the whole curve is trimmed,
             * and the curve refunds the excess to its caller — this factory,
             * which has no other way to move it. Without this the creator's own
             * money would sit here forever, and the bigger the launch the more
             * of it.
             */
            uint256 heldAfter = IERC20(cfg.pairToken).balanceOf(address(this));
            if (heldAfter > heldBefore) {
                IERC20(cfg.pairToken).safeTransfer(msg.sender, heldAfter - heldBefore);
            }
        }


        emit TokenLaunched(
            token,
            msg.sender,
            curve,
            cfg.pairToken,
            address(XLaunchTaxToken(token).distributor()),
            configId,
            initialBuy,
            bought
        );
    }

    /**
     * @dev Where Uniswap V2 will put the pair for these two tokens.
     *
     *      A pair is deployed with CREATE2 from a salt that is just the two
     *      token addresses in order, so its address is fixed the moment both
     *      tokens are known. The init-code hash is the stock Uniswap V2 one and
     *      was checked against a live pair on this chain rather than assumed —
     *      see test_TheReservedAddressIsWhereThePairActuallyLands.
     */
    function _pairAddress(address v2Factory, address a, address b)
        internal
        pure
        returns (address)
    {
        if (v2Factory == address(0)) return address(0);
        (address t0, address t1) = a < b ? (a, b) : (b, a);
        return address(
            uint160(
                uint256(
                    keccak256(
                        abi.encodePacked(
                            hex"ff",
                            v2Factory,
                            keccak256(abi.encodePacked(t0, t1)),
                            hex"96e8ac4277198ff8b6f785478aa9a39f403cb768dd02cbee326c3e7da348845f"
                        )
                    )
                )
            )
        );
    }
}
