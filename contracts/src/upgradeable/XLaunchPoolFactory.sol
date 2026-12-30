// SPDX-License-Identifier: MIT
pragma solidity ^0.8.26;

// =============================================================================
//   xlaunch.fun — memecoin launchpad on X Layer
//   https://xlaunch.fun   ·   https://x.com/xlaunchfun
// =============================================================================

import {ReentrancyGuard} from "@openzeppelin/contracts/utils/ReentrancyGuard.sol";
import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";
import {SafeERC20} from "@openzeppelin/contracts/token/ERC20/utils/SafeERC20.sol";

import {TickMath} from "v4-core/libraries/TickMath.sol";

import {LaunchGate, LaunchPermit} from "./LaunchGate.sol";
import {XLaunchLocker} from "./XLaunchLocker.sol";
import {XLaunchToken} from "./XLaunchToken.sol";
import {XLaunchTokenDeployer} from "./XLaunchTokenDeployer.sol";
import {XLaunchUpgrades} from "./XLaunchUpgrades.sol";
import {
    IUniswapV3FactoryMinimal,
    IUniswapV3PoolMinimal,
    INonfungiblePositionManagerMinimal,
    ISwapRouter02Minimal
} from "../v3/interfaces/IUniswapV3.sol";

/**
 * @title XLaunchPoolFactory
 * @notice Launches a coin straight into a Uniswap V3 pool on X Layer.
 *
 *         launchToken() in one transaction:
 *           1. deploys the coin, whole, at an address known in advance;
 *           2. checks the platform's post-quantum signature on this launch;
 *           3. creates the pool at the configured price and puts the whole
 *              supply in it, as a position the locker holds;
 *           4. sends the flat launch fee to the treasury;
 *           5. makes the creator's first buy;
 *           6. arms the coin's anti-snipe cap.
 *
 *         Successor of the pool factory of 2026-08. Two things are new: a launch without
 *         our signature is refused, and the contract stands behind an
 *         XLaunchProxy, so its code can be replaced through XLaunchUpgrades.
 *         The coins themselves are the same and cannot be changed by anybody.
 */
contract XLaunchPoolFactory is LaunchGate, ReentrancyGuard {
    using SafeERC20 for IERC20;

    /// @dev Deploys one whole coin per launch. Replaces the old TOKEN_IMPL:
    ///      there is no implementation to point clones at any more, because
    ///      there are no clones.
    XLaunchTokenDeployer public immutable TOKEN_DEPLOYER;
    address public immutable PROTOCOL_TREASURY;
    XLaunchLocker public immutable LOCKER;

    struct DexConfig {
        IUniswapV3FactoryMinimal dexFactory;
        INonfungiblePositionManagerMinimal positionManager;
        ISwapRouter02Minimal swapRouter;
        address weth9;
        uint24 fee;
        int24 tickSpacing;
        bool enabled;
        string name;
    }

    struct LaunchConfig {
        /// @dev Token the pool is quoted against — the DEX's wrapped native
        ///      token, or any plain ERC20. It MUST be non-rebasing: a balance
        ///      that moves on its own mis-accounts inside a V3 pool and leaks
        ///      the difference to arbitrageurs. For tokenized stocks that
        ///      means the ERC4626 wrapper (wNVDAx), never the raw xStock.
        address pairToken;
        uint256 totalSupply;
        /// @dev Initial pool tick expressed as if the launched token were
        ///      token0 (i.e. negative for a sub-1:1 starting price, e.g.
        ///      -204200 ≈ 1.37 WOKB FDV on a 1B supply). The factory flips
        ///      the sign automatically when the token sorts after pairToken.
        int24 initialTick;
        uint16 maxWalletBps;      // anti-snipe wallet cap; 0 or 10000 = none
        uint32 restrictionBlocks; // cap duration in blocks after launch
        bool enabled;
    }

    struct TokenParams {
        string name;
        string symbol;
        string metadataURI;
        /// @dev Optional address that earns the creator LP-fee share.
        ///      address(0) → msg.sender.
        address rewardRecipient;
    }

    struct LaunchedToken {
        address deployer;
        address pool;
        address pairToken;
        uint256 positionId;
        uint256 launchConfigId;
        uint256 dexId;
    }

    DexConfig[] internal _dexConfigs;
    LaunchConfig[] internal _launchConfigs;

    mapping(address token => LaunchedToken) internal _launchedTokens;

    /// @notice Flat per-launch fee (wei), paid out of msg.value to treasury.
    uint256 public launchFee;
    /// @notice The most it can be set to. A launch on its way when the fee goes
    ///         up pays it out of its first buy, so there has to be a limit.
    uint256 public constant MAX_LAUNCH_FEE = 0.1 ether;
    /// @notice Global kill-switch for new launches (whitelist bypasses it).
    bool public launchEnabled;
    mapping(address => bool) public whitelistedLaunchers;

    event LaunchEnabledUpdated(bool enabled);
    event LaunchFeeUpdated(uint256 fee);
    event WhitelistedLauncherUpdated(address indexed launcher, bool whitelisted);
    event DexConfigAdded(uint256 indexed dexId, string name);
    event DexConfigStatusUpdated(uint256 indexed dexId, bool enabled);
    event LaunchConfigAdded(uint256 indexed configId);
    event LaunchConfigUpdated(uint256 indexed configId);

    event TokenDeployed(
        address indexed token,
        address indexed deployer,
        address indexed pairToken,
        uint256 dexId,
        uint256 launchConfigId,
        string name,
        string symbol,
        string metadataURI
    );

    /// @param initialBuyAmount size of the creator's initial buy, denominated
    ///                         in `pairToken` — native wei when the pool is
    ///                         quoted against the DEX's wrapped native token,
    ///                         otherwise that ERC20's own units.
    event TokenLaunched(
        address indexed token,
        address indexed deployer,
        address indexed pool,
        address pairToken,
        uint256 dexId,
        uint256 launchConfigId,
        uint256 positionId,
        uint256 restrictionEndBlock,
        uint256 initialBuyAmount,
        uint256 initialBuyTokens
    );

    error LaunchDisabled();
    error UnknownConfig();
    error ConfigDisabled();
    error InsufficientLaunchFee();
    error LaunchFeeTooHigh(uint256 fee);
    error TickMisaligned();
    error PoolAlreadyInitializedAtWrongPrice();
    error InvalidConfig();
    /// @dev Native-paired launches take the initial buy from msg.value, so
    ///      initialBuyPairAmount must be left at 0.
    error NativePairBuyUsesValue();
    /// @dev ERC20-paired launches must send exactly the launch fee: native
    ///      cannot reach a pool that is not quoted against wrapped native, so
    ///      any surplus would be stranded in the factory.
    error UnexpectedNativeValue();
    error FeeSendFailed();

    constructor(
        XLaunchUpgrades upgrades,
        XLaunchTokenDeployer tokenDeployer_,
        address treasury_,
        XLaunchLocker locker_
    ) LaunchGate(upgrades) {
        TOKEN_DEPLOYER = tokenDeployer_;
        PROTOCOL_TREASURY = treasury_;
        LOCKER = locker_;
    }

    /// @notice Sets up a fresh proxy, in the transaction that creates it.
    function initialize(
        uint256 launchFee_,
        DexConfig[] calldata dexes,
        LaunchConfig[] calldata configs
    ) external initializer {
        if (launchFee_ > MAX_LAUNCH_FEE) revert LaunchFeeTooHigh(launchFee_);
        launchFee = launchFee_;
        launchEnabled = true;
        for (uint256 i; i < dexes.length; ++i) {
            _addDexConfig(dexes[i]);
        }
        for (uint256 i; i < configs.length; ++i) {
            _addLaunchConfig(configs[i]);
        }
    }

    // -------------------------------------------------------------------------
    // Admin
    // -------------------------------------------------------------------------

    function setLaunchEnabled(bool enabled) external onlyOwner {
        launchEnabled = enabled;
        emit LaunchEnabledUpdated(enabled);
    }

    function setLaunchFee(uint256 fee) external onlyOwner {
        if (fee > MAX_LAUNCH_FEE) revert LaunchFeeTooHigh(fee);
        launchFee = fee;
        emit LaunchFeeUpdated(fee);
    }

    function setWhitelistedLauncher(address launcher, bool whitelisted) external onlyOwner {
        whitelistedLaunchers[launcher] = whitelisted;
        emit WhitelistedLauncherUpdated(launcher, whitelisted);
    }

    function addDexConfig(DexConfig calldata d) external onlyOwner returns (uint256 dexId) {
        return _addDexConfig(d);
    }

    function _addDexConfig(DexConfig calldata d) private returns (uint256 dexId) {
        if (
            address(d.dexFactory) == address(0) || address(d.positionManager) == address(0)
                || address(d.swapRouter) == address(0) || d.weth9 == address(0)
        ) revert InvalidConfig();
        // The locker can only custody NFTs from its own position manager.
        if (address(d.positionManager) != address(LOCKER.POSITION_MANAGER())) revert InvalidConfig();
        // fee tier must exist on the DEX and match the configured spacing.
        if (d.dexFactory.feeAmountTickSpacing(d.fee) != d.tickSpacing || d.tickSpacing <= 0) {
            revert InvalidConfig();
        }
        dexId = _dexConfigs.length;
        _dexConfigs.push(d);
        emit DexConfigAdded(dexId, d.name);
    }

    function setDexStatus(uint256 dexId, bool enabled) external onlyOwner {
        if (dexId >= _dexConfigs.length) revert UnknownConfig();
        _dexConfigs[dexId].enabled = enabled;
        emit DexConfigStatusUpdated(dexId, enabled);
    }

    function addLaunchConfig(LaunchConfig calldata c) external onlyOwner returns (uint256 configId) {
        return _addLaunchConfig(c);
    }

    function _addLaunchConfig(LaunchConfig calldata c) private returns (uint256 configId) {
        _validateLaunchConfig(c);
        configId = _launchConfigs.length;
        _launchConfigs.push(c);
        emit LaunchConfigAdded(configId);
    }

    function updateLaunchConfig(uint256 configId, LaunchConfig calldata c) external onlyOwner {
        if (configId >= _launchConfigs.length) revert UnknownConfig();
        _validateLaunchConfig(c);
        _launchConfigs[configId] = c;
        emit LaunchConfigUpdated(configId);
    }

    /// @dev Longest anti-snipe window an owner may configure: 86,400 blocks,
    ///      which is a day at X Layer's one-second blocks.
    ///
    ///      The old validator bounded the caps from above and left the DURATION
    ///      unbounded entirely — an owner could have configured a window of four
    ///      billion blocks and made the wallet cap permanent for every coin
    ///      launched against that pair. Nobody did, and every live config uses
    ///      366 blocks, about six minutes. But "nobody did" is not a guarantee,
    ///      and this platform tells creators the cap lasts minutes. A ceiling
    ///      two hundred times larger than anything in use costs nothing and
    ///      turns that sentence from a promise into a property.
    uint32 public constant MAX_RESTRICTION_BLOCKS = 86_400;

    /// @dev A wallet cap must be either absent or meaningful. Anything under
    ///      1% of supply throttles ordinary trading rather than deterring a
    ///      sniper, which is the shape of a honeypot even when it is not one.
    uint16 public constant MIN_MAX_WALLET_BPS = 100;

    function _validateLaunchConfig(LaunchConfig calldata c) internal pure {
        if (c.pairToken == address(0) || c.totalSupply == 0) revert InvalidConfig();
        if (c.maxWalletBps > 10_000) revert InvalidConfig();
        if (c.maxWalletBps != 0 && c.maxWalletBps < MIN_MAX_WALLET_BPS) revert InvalidConfig();
        if (c.restrictionBlocks > MAX_RESTRICTION_BLOCKS) revert InvalidConfig();
        if (c.initialTick <= TickMath.MIN_TICK || c.initialTick >= TickMath.MAX_TICK) {
            revert InvalidConfig();
        }
    }

    // -------------------------------------------------------------------------
    // Views
    // -------------------------------------------------------------------------

    function dexConfigCount() external view returns (uint256) {
        return _dexConfigs.length;
    }

    function getDexConfig(uint256 dexId) external view returns (DexConfig memory) {
        if (dexId >= _dexConfigs.length) revert UnknownConfig();
        return _dexConfigs[dexId];
    }

    function launchConfigCount() external view returns (uint256) {
        return _launchConfigs.length;
    }

    function getLaunchConfig(uint256 configId) external view returns (LaunchConfig memory) {
        if (configId >= _launchConfigs.length) revert UnknownConfig();
        return _launchConfigs[configId];
    }

    function getLaunchedToken(address token) external view returns (LaunchedToken memory) {
        return _launchedTokens[token];
    }

    /// @notice True iff `token` was launched by this factory.
    function isXLaunchToken(address token) external view returns (bool) {
        return _launchedTokens[token].pool != address(0);
    }

    /// @param userSalt Combined with the creator for the CREATE2 salt so two
    ///                 creators passing the same value get distinct addresses.
    ///                 Frontend mines this for a 0xc0de vanity suffix; any
    ///                 value is accepted on-chain.
    function predictTokenAddress(address creator, bytes32 userSalt) public view returns (address) {
        bytes32 salt = keccak256(abi.encode(creator, userSalt));
        return TOKEN_DEPLOYER.predict(salt);
    }

    // -------------------------------------------------------------------------
    // Launch
    // -------------------------------------------------------------------------

    bytes32 public constant PERMIT_TYPEHASH = keccak256(
        "XLaunchPoolFactory.LaunchPermit(uint256 chainId,address factory,address token,address creator,address pairToken,uint256 configId,uint256 dexId,bytes32 nameHash,bytes32 symbolHash,bytes32 metadataURIHash,address rewardRecipient,uint256 deadline)"
    );

    /**
     * @notice What the platform's key signs to let `creator` launch `token`.
     *
     * @dev    The metadata link stands for everything in the file behind it: it
     *         is the file's hash, so the picture, the description and the links
     *         are covered too. The size of the first buy is the creator's own
     *         business and is not.
     */
    function permitDigest(
        address token,
        address creator,
        TokenParams calldata p,
        uint256 configId,
        uint256 dexId,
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
                dexId,
                keccak256(bytes(p.name)),
                keccak256(bytes(p.symbol)),
                keccak256(bytes(p.metadataURI)),
                p.rewardRecipient,
                deadline
            )
        );
    }

    /// @param minTokensOut         slippage floor for the initial buy.
    /// @param initialBuyPairAmount initial buy for an ERC20-paired launch,
    ///                             pulled from msg.sender. Must be 0 for a
    ///                             native-paired launch, which instead spends
    ///                             whatever msg.value exceeds the launch fee.
    /// @param permit               the platform's signature on this launch.
    function launchToken(
        TokenParams calldata p,
        uint256 configId,
        uint256 dexId,
        bytes32 userSalt,
        uint256 minTokensOut,
        uint256 initialBuyPairAmount,
        LaunchPermit calldata permit
    ) external payable nonReentrant returns (address token, address pool, uint256 positionId) {
        if (!launchEnabled && !whitelistedLaunchers[msg.sender]) revert LaunchDisabled();
        if (configId >= _launchConfigs.length || dexId >= _dexConfigs.length) revert UnknownConfig();

        LaunchConfig memory cfg = _launchConfigs[configId];
        DexConfig memory dex = _dexConfigs[dexId];
        if (!cfg.enabled || !dex.enabled) revert ConfigDisabled();
        if (msg.value < launchFee) revert InsufficientLaunchFee();

        // The initial buy is denominated in the pair token either way; only
        // where it comes from differs.
        uint256 initialBuyAmount;
        if (cfg.pairToken == dex.weth9) {
            if (initialBuyPairAmount != 0) revert NativePairBuyUsesValue();
            initialBuyAmount = msg.value - launchFee;
        } else {
            if (msg.value != launchFee) revert UnexpectedNativeValue();
            initialBuyAmount = initialBuyPairAmount;
        }

        // 1. Deploy + initialize the token (full supply minted to this factory).
        // Deployed by the helper, initialized by us — so the coin records THIS
        // factory as its factory, not the helper. Same transaction, so the coin
        // is never reachable uninitialized.
        token = TOKEN_DEPLOYER.deploy(keccak256(abi.encode(msg.sender, userSalt)));
        _requirePermit(permit, permitDigest(token, msg.sender, p, configId, dexId, permit.deadline));
        XLaunchToken(token).initialize(
            p.name,
            p.symbol,
            p.metadataURI,
            msg.sender,
            address(LOCKER),
            cfg.totalSupply,
            cfg.maxWalletBps,
            cfg.restrictionBlocks
        );

        emit TokenDeployed(
            token, msg.sender, cfg.pairToken, dexId, configId, p.name, p.symbol, p.metadataURI
        );

        // 2. Create + initialize the pool and place the full supply as
        //    single-sided liquidity, owned forever by the locker.
        positionId = _createPoolAndLock(token, cfg, dex);
        pool = _launchedPool(token, cfg.pairToken, dex);

        XLaunchToken(token).setPool(pool);

        // Fee split is snapshotted inside the locker from its admin-set
        // default — launches cannot pick their own split.
        LOCKER.register(
            positionId,
            p.rewardRecipient == address(0) ? msg.sender : p.rewardRecipient,
            token,
            cfg.pairToken
        );

        _launchedTokens[token] = LaunchedToken({
            deployer: msg.sender,
            pool: pool,
            pairToken: cfg.pairToken,
            positionId: positionId,
            launchConfigId: configId,
            dexId: dexId
        });

        // 3. Flat launch fee to the treasury.
        if (launchFee > 0) {
            (bool ok,) = PROTOCOL_TREASURY.call{value: launchFee}("");
            if (!ok) revert FeeSendFailed();
        }

        // 4. Creator's initial buy — the very first swap in the pool,
        //    executed before the anti-snipe caps activate.
        uint256 boughtTokens;
        if (initialBuyAmount > 0) {
            boughtTokens = _initialBuy(token, cfg.pairToken, dex, initialBuyAmount, minTokensOut);
        }

        // 5. Arm the anti-snipe caps for everyone after this tx.
        XLaunchToken(token).activateLimits();

        emit TokenLaunched(
            token,
            msg.sender,
            pool,
            cfg.pairToken,
            dexId,
            configId,
            positionId,
            XLaunchToken(token).restrictionEndBlock(),
            initialBuyAmount,
            boughtTokens
        );
    }

    /// @dev Swaps `amountIn` of `pairToken` into the fresh pool for the
    ///      creator. A wrapped-native pair rides the router's payable entry
    ///      point with msg.value; any other ERC20 is pulled from the creator
    ///      and passed as tokenIn with no value attached.
    function _initialBuy(
        address token,
        address pairToken,
        DexConfig memory dex,
        uint256 amountIn,
        uint256 minTokensOut
    ) internal returns (uint256 boughtTokens) {
        ISwapRouter02Minimal.ExactInputSingleParams memory params = ISwapRouter02Minimal
            .ExactInputSingleParams({
            tokenIn: pairToken,
            tokenOut: token,
            fee: dex.fee,
            recipient: msg.sender,
            amountIn: amountIn,
            amountOutMinimum: minTokensOut,
            sqrtPriceLimitX96: 0
        });

        if (pairToken == dex.weth9) {
            return dex.swapRouter.exactInputSingle{value: amountIn}(params);
        }

        IERC20(pairToken).safeTransferFrom(msg.sender, address(this), amountIn);
        IERC20(pairToken).forceApprove(address(dex.swapRouter), amountIn);
        boughtTokens = dex.swapRouter.exactInputSingle(params);

        // An exact-input V3 swap normally consumes amountIn in full, and the
        // callback only ever pulls what the pool actually took. The one way
        // it stops short is running out of liquidity: the pool would have to
        // cross the entire single-sided range minted moments ago, i.e. the
        // creator buying the whole supply. Impossible in practice, cheap to
        // handle — the leftover approval is exactly the unspent input, so
        // clear it and hand the remainder back rather than stranding it.
        uint256 unspent = IERC20(pairToken).allowance(address(this), address(dex.swapRouter));
        if (unspent > 0) {
            IERC20(pairToken).forceApprove(address(dex.swapRouter), 0);
            IERC20(pairToken).safeTransfer(msg.sender, unspent);
        }
    }

    /// @dev Creates/initializes the pool at the configured tick and mints the
    ///      full token supply as a single-sided position straight to the
    ///      locker. Split out of launchToken to stay under the stack limit.
    function _createPoolAndLock(address token, LaunchConfig memory cfg, DexConfig memory dex)
        internal
        returns (uint256 positionId)
    {
        (address token0, address token1) =
            token < cfg.pairToken ? (token, cfg.pairToken) : (cfg.pairToken, token);
        bool tokenIsToken0 = token0 == token;

        // cfg.initialTick is quoted with the launched token as token0; flip
        // when sorting puts it at token1 so the starting PRICE is identical
        // either way.
        int24 initialTick = tokenIsToken0 ? cfg.initialTick : -cfg.initialTick;
        if (initialTick % dex.tickSpacing != 0) revert TickMisaligned();

        int24 maxUsable = (TickMath.MAX_TICK / dex.tickSpacing) * dex.tickSpacing;
        // Single-sided range: all liquidity is the launched token, sitting
        // between the starting price and the far end of the curve, so every
        // buy walks the price up from `initialTick`.
        (int24 tickLower, int24 tickUpper) =
            tokenIsToken0 ? (initialTick, maxUsable) : (-maxUsable, initialTick);

        dex.positionManager.createAndInitializePoolIfNecessary(
            token0, token1, dex.fee, TickMath.getSqrtPriceAtTick(initialTick)
        );

        // If someone pre-created the pool (the token address is predictable
        // from the salt) at a different price, refuse to launch into it —
        // the creator can relaunch with a fresh salt.
        address pool = dex.dexFactory.getPool(token0, token1, dex.fee);
        (, int24 poolTick,,,,,) = IUniswapV3PoolMinimal(pool).slot0();
        if (poolTick != initialTick) revert PoolAlreadyInitializedAtWrongPrice();

        IERC20(token).forceApprove(address(dex.positionManager), cfg.totalSupply);

        (uint256 amount0Desired, uint256 amount1Desired) =
            tokenIsToken0 ? (cfg.totalSupply, uint256(0)) : (uint256(0), cfg.totalSupply);

        // amountMins are 0: the pool price was just pinned to `initialTick`
        // above, so the only variance is sub-wei rounding dust, which stays
        // in the factory (economically nil — ~1e-20 of supply).
        (positionId,,,) = dex.positionManager.mint(
            INonfungiblePositionManagerMinimal.MintParams({
                token0: token0,
                token1: token1,
                fee: dex.fee,
                tickLower: tickLower,
                tickUpper: tickUpper,
                amount0Desired: amount0Desired,
                amount1Desired: amount1Desired,
                amount0Min: 0,
                amount1Min: 0,
                recipient: address(LOCKER),
                deadline: block.timestamp
            })
        );
    }

    function _launchedPool(address token, address pairToken, DexConfig memory dex)
        internal
        view
        returns (address)
    {
        (address token0, address token1) =
            token < pairToken ? (token, pairToken) : (pairToken, token);
        return dex.dexFactory.getPool(token0, token1, dex.fee);
    }
}
