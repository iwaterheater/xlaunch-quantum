// SPDX-License-Identifier: MIT
pragma solidity ^0.8.26;

// =============================================================================
//   xlaunch.fun — memecoin launchpad on X Layer
//   https://xlaunch.fun   ·   https://x.com/xlaunchfun
// =============================================================================

import {ERC20} from "@openzeppelin/contracts/token/ERC20/ERC20.sol";

/**
 * @title XLaunchToken
 * @notice The coin a pool launch deploys: one full contract per coin, not a
 *         clone and not a proxy. Nobody can change its code or mint more of it.
 *
 *         NO SETTINGS TO TURN
 *
 *         The factory, the locker and the pool are the only addresses the wallet
 *         cap does not apply to. Each is written once and compared directly, so
 *         there is no list anybody could be added to.
 *
 *         THE CONSTRUCTOR TAKES NO ARGUMENTS, ON PURPOSE
 *
 *         The factory works out each coin's address with CREATE2 before
 *         deploying it, and the create page searches for a salt that gives the
 *         address a chosen ending. Both need the creation code to be the same
 *         for every coin. What differs is set by `initialize` in the same
 *         transaction as the deployment.
 *
 *         THE ANTI-SNIPE CAP
 *
 *         After the factory calls activateLimits(), the last thing it does with
 *         the coin in the launch transaction, after the creator's first buy, a
 *         wallet cap applies to every transfer until `restrictionEndBlock`. The
 *         pool, the factory and the locker are exempt, so placing liquidity is
 *         never held up by it. The factory bounds how long that window may be;
 *         see XLaunchPoolFactory._validateLaunchConfig.
 */
contract XLaunchToken is ERC20 {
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
