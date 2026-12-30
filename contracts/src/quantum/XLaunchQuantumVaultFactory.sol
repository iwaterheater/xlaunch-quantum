// SPDX-License-Identifier: MIT
pragma solidity ^0.8.26;

// =============================================================================
//   xlaunch.fun — memecoin launchpad on X Layer
//   https://xlaunch.fun   ·   https://x.com/xlaunchfun
// =============================================================================

import {Clones} from "@openzeppelin/contracts/proxy/Clones.sol";

import {XLaunchQuantumVault} from "./XLaunchQuantumVault.sol";

/**
 * @title XLaunchQuantumVaultFactory
 * @notice Makes one vault per post-quantum key, at an address that follows from
 *         the key.
 *
 *         The address is CREATE2 over the key's fingerprint, so it is known the
 *         moment the key is made, before any transaction. Coins and OKB can be
 *         sent there straight away; the vault itself only has to be created when
 *         something is to come out.
 *
 *         Creating one is open to everybody and harmless whoever does it: the
 *         fingerprint is both the address and the key the vault gets, so nobody
 *         can put a vault with a different key at that address. There is no
 *         owner and nothing to configure.
 */
contract XLaunchQuantumVaultFactory {
    /// @notice The code every vault runs. Locked, and not a vault itself.
    address public immutable VAULT;

    /// @notice Was `vault` made here? An EIP-1167 clone of `VAULT` that somebody
    ///         else deployed looks the same from outside, but it never gets a
    ///         key and is not in this list.
    mapping(address vault => bool) public isVault;

    event VaultCreated(address indexed vault, bytes32 indexed keyHash);

    /// @dev Deploys the implementation itself, so the two know each other from
    ///      the start and there is no address to pass in wrong.
    constructor() {
        VAULT = address(new XLaunchQuantumVault());
    }

    /**
     * @notice Where the vault of a key is, and whether it has been created yet.
     * @param keyHash keccak256 of the 1952-byte public key the vault was, or
     *        will be, MADE for. A vault that later moved to another key stays
     *        where it is and is still found by its first one.
     */
    function vaultOf(bytes32 keyHash) public view returns (address vault, bool deployed) {
        vault = Clones.predictDeterministicAddress(VAULT, keyHash, address(this));
        deployed = isVault[vault];
    }

    /// @notice Create the vault of a key. Does nothing if it is already there.
    function create(bytes32 keyHash) public returns (address vault) {
        bool deployed;
        (vault, deployed) = vaultOf(keyHash);
        if (deployed) return vault;

        isVault[vault] = true;
        Clones.cloneDeterministic(VAULT, keyHash);
        XLaunchQuantumVault(payable(vault)).initialize(keyHash);
        emit VaultCreated(vault, keyHash);
    }

    /**
     * @notice Create the vault if needed and run a signed batch in it, all in
     *         one transaction: a first deposit coming back out, a guardian being
     *         appointed.
     *
     * @dev    Goes by the key a vault was made for. One that has since moved to
     *         another key is called directly, with `execute`.
     */
    function createAndExecute(
        XLaunchQuantumVault.Call[] calldata calls,
        uint256 deadline,
        bytes calldata pk,
        bytes calldata sig
    ) external payable returns (address vault, bytes[] memory results) {
        vault = create(keccak256(pk));
        results = XLaunchQuantumVault(payable(vault)).execute{value: msg.value}(calls, deadline, pk, sig);
    }
}
