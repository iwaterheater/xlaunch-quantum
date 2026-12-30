// SPDX-License-Identifier: MIT
pragma solidity ^0.8.26;

// =============================================================================
//   xlaunch.fun — memecoin launchpad on X Layer
//   https://xlaunch.fun   ·   https://x.com/xlaunchfun
// =============================================================================

import {XLaunchQuantumKeys} from "../quantum/XLaunchQuantumKeys.sol";
import {XLaunchUpgrades} from "./XLaunchUpgrades.sol";

/// @notice The platform's leave to launch one coin.
struct LaunchPermit {
    /// Fingerprint of the platform key that signed.
    bytes32 key;
    /// Last second it is good for.
    uint256 deadline;
    /// ML-DSA-65 signature over the factory's `permitDigest`.
    bytes sig;
}

/**
 * @title Owned
 * @notice Code that stands behind an XLaunchProxy and obeys the owner of
 *         XLaunchUpgrades.
 *
 * @dev    Everything here that is not a setting is an immutable, so it lives in
 *         the code and changes with it. The settings live in the proxy: a later
 *         version must keep the order of the variables and may only add to the
 *         end, or into the gap.
 */
abstract contract Owned {
    XLaunchUpgrades public immutable UPGRADES;

    bool private _initialized;
    uint256[49] private __gap;

    error NotOwner();
    error AlreadyInitialized();

    modifier onlyOwner() {
        if (msg.sender != UPGRADES.owner()) revert NotOwner();
        _;
    }

    /// @dev Once per proxy, in the transaction that creates it.
    modifier initializer() {
        if (_initialized) revert AlreadyInitialized();
        _initialized = true;
        _;
    }

    constructor(XLaunchUpgrades upgrades) {
        UPGRADES = upgrades;
        // The code itself is nobody's to set up: only proxies are.
        _initialized = true;
    }

    function owner() public view returns (address) {
        return UPGRADES.owner();
    }
}

/**
 * @title LaunchGate
 * @notice No launch without the platform's post-quantum signature.
 *
 *         The signature covers the coin's own address among other things. That
 *         address follows from the creator and their salt and can be deployed to
 *         once, so a permit is spent by the launch it was given for, and is of
 *         no use to anybody else or for anything else.
 *
 *         There is no switch that turns this off.
 */
abstract contract LaunchGate is Owned {
    /// @notice The public list of the platform's post-quantum keys.
    XLaunchQuantumKeys public immutable KEYS;

    error PermitExpired(uint256 deadline);
    error PermitRefused();

    constructor(XLaunchUpgrades upgrades) Owned(upgrades) {
        KEYS = upgrades.KEYS();
    }

    function _requirePermit(LaunchPermit calldata permit, bytes32 digest) internal view {
        if (block.timestamp > permit.deadline) revert PermitExpired(permit.deadline);
        if (!KEYS.isPlatformSignature(permit.key, block.number, digest, permit.sig)) {
            revert PermitRefused();
        }
    }
}
