// SPDX-License-Identifier: MIT
pragma solidity ^0.8.26;

// =============================================================================
//   xlaunch.fun — memecoin launchpad on X Layer
//   https://xlaunch.fun   ·   https://x.com/xlaunchfun
// =============================================================================

import {ERC20} from "@openzeppelin/contracts/token/ERC20/ERC20.sol";

/**
 * @title XLaunchV3TokenV2
 * @notice The coin a launch deploys. One full contract per coin — not a clone.
 *
 *         Three deliberate differences from the first implementation. Each one
 *         removes something an automated reader could reasonably misread; none
 *         of them changes what a holder can do with the coin.
 *
 *         1. DEPLOYED WHOLE, NOT CLONED.
 *            The first version was a 45-byte EIP-1167 proxy. That proxy is not
 *            upgradeable — its target sits in code, which cannot change — but
 *            every scanner that sees a DELEGATECALL reports an "upgradeability
 *            proxy" with an admin who can rewrite the token, and the coin wears
 *            a risk badge it has not earned. It also leaves each coin with no
 *            source of its own to verify. Deploying the whole contract costs
 *            about 1.4M more gas, which on this chain is a quarter of a cent,
 *            and ends both problems by construction rather than by argument.
 *
 *         2. NO maxTx.
 *            Every launch config this platform has ever used sets maxTxBps to
 *            zero, so the branch has never executed. Code that is never reached
 *            can still be read, and it was — an audit flagged the arbitrary
 *            parameter behind it. Deleting the field deletes the finding.
 *
 *         3. EXEMPTIONS ARE THREE ADDRESSES, NOT A MAPPING.
 *            The old contract wrote a `mapping(address => bool)` once during
 *            initialization and never again. "Never again" is not visible in a
 *            mapping — only that one exists, and that mappings can be written.
 *            Three write-once addresses compared directly say the same thing in
 *            a form that cannot be misread.
 *
 *         The constructor takes NO arguments, on purpose. The factory predicts
 *         each coin's address with CREATE2 before deploying it, and the create
 *         page mines a salt so the address ends in c0de. Both depend on the
 *         init-code hash being the same for every coin; constructor arguments
 *         would make it differ per coin and turn salt mining into hashing seven
 *         kilobytes per attempt in the browser. State is set by `initialize`
 *         instead, in the same transaction as the deployment.
 *
 *         Anti-snipe works as before: after the factory calls activateLimits()
 *         — the last token touch of the launch tx, after the creator's initial
 *         buy — a wallet cap applies to every transfer until
 *         `restrictionEndBlock`. The pool, the factory and the locker are
 *         exempt so liquidity placement and fee collection can never be bricked
 *         by the cap. The factory bounds how long that window may be; see
 *         XLaunchV3FactoryV2._validateLaunchConfig.
 */
contract XLaunchV3TokenV2 is ERC20 {
    /// @dev Written once by `initialize`, never again. There is no setter for
    ///      any of the three, which is the whole point of them not being a
    ///      mapping.
    address public factory;
    address public locker;
    address public deployer;

    /// @dev The Uniswap V3 pool this coin launched into. Write-once, and set
    ///      after the coin exists because the pool does not exist before it.
    address public liquidityPool;

    string private _tokenName;
    string private _tokenSymbol;
    string public metadataURI;

    uint256 public launchBlock;
    uint256 public restrictionEndBlock;
    /// @dev 0 = no cap. Set once; there is no setter.
    uint256 public maxWalletAmount;

    /// @dev False during the launch tx (pool seeding + creator initial buy),
    ///      flipped on by the factory as the launch tx's last token touch.
    bool public limitsActivated;

    error NotFactory();
    error AlreadyInitialized();
    error MaxWalletExceeded();

    constructor() ERC20("", "") {}

    /**
     * @notice Called by the deploying factory in the same transaction as the
     *         deployment. There is no window in which anyone else could reach
     *         it: the coin's address is not known to anybody until the deploy
     *         returns, and the factory initializes it in the next instruction.
     * @param maxWalletBps Wallet cap in basis points of supply. 0 or 10000
     *        means no cap. The factory bounds this before it gets here.
     */
    function initialize(
        string calldata name_,
        string calldata symbol_,
        string calldata metadataURI_,
        address deployer_,
        address locker_,
        uint256 totalSupply_,
        uint16 maxWalletBps,
        uint32 restrictionBlocks
    ) external {
        if (factory != address(0)) revert AlreadyInitialized();
        factory = msg.sender;
        locker = locker_;
        deployer = deployer_;

        _tokenName = name_;
        _tokenSymbol = symbol_;
        metadataURI = metadataURI_;

        launchBlock = block.number;
        restrictionEndBlock = block.number + restrictionBlocks;
        if (maxWalletBps != 0 && maxWalletBps < 10_000) {
            maxWalletAmount = (totalSupply_ * maxWalletBps) / 10_000;
        }

        // The whole supply, to the factory, which places it in the pool inside
        // the same transaction. It is never held by a person.
        _mint(msg.sender, totalSupply_);
    }

    /// @notice Called once by the factory, immediately after the pool exists.
    function setPool(address pool_) external {
        if (msg.sender != factory) revert NotFactory();
        if (liquidityPool != address(0)) revert AlreadyInitialized();
        liquidityPool = pool_;
    }

    /// @notice Called by the factory at the end of the launch tx, after the
    ///         creator's initial buy, so every later trade in the window —
    ///         including same-block snipers — is capped.
    function activateLimits() external {
        if (msg.sender != factory) revert NotFactory();
        limitsActivated = true;
    }

    /// @notice True while the anti-snipe cap is being enforced. Becomes false
    ///         at `restrictionEndBlock` and can never become true again, since
    ///         block numbers only increase.
    function restrictionsActive() public view returns (bool) {
        return limitsActivated && block.number < restrictionEndBlock;
    }

    function name() public view override returns (string memory) {
        return _tokenName;
    }

    function symbol() public view override returns (string memory) {
        return _tokenSymbol;
    }

    /// @dev Three write-once addresses compared directly. No mapping, nothing
    ///      to grant, nobody to grant it.
    function _exempt(address who) internal view returns (bool) {
        return who == factory || who == locker || who == liquidityPool;
    }

    function _update(address from, address to, uint256 value) internal override {
        if (restrictionsActive() && maxWalletAmount != 0 && to != address(0) && !_exempt(to)) {
            if (balanceOf(to) + value > maxWalletAmount) revert MaxWalletExceeded();
        }
        super._update(from, to, value);
    }
}
