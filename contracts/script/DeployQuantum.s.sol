// SPDX-License-Identifier: MIT
pragma solidity ^0.8.26;

import {Script, console2} from "forge-std/Script.sol";

import {XLaunchQuantumKeys} from "../src/quantum/XLaunchQuantumKeys.sol";
import {XLaunchQuantumVaultFactory} from "../src/quantum/XLaunchQuantumVaultFactory.sol";

/// @title Post-quantum vaults and key registry.
///
/// @notice Two transactions:
///
///           1. XLaunchQuantumVaultFactory — deploys the vault implementation
///              in its own constructor. No owner, nothing to configure.
///           2. XLaunchQuantumKeys — the public list of keys. Its owner may
///              publish and revoke the PLATFORM's signing keys and nothing else.
///
///         Independent of the launch factories: no coin, pool or locker is
///         touched, and nothing here needs their address.
///
/// @dev    Both only make sense on X Layer, where ML-DSA-65 is a precompile.
///         Anywhere else every signature check answers "no", which would make a
///         vault a place coins never leave — so the script refuses other chains
///         and asks the live precompile for an answer before it sends anything.
///         That question has to go over RPC: Foundry's own EVM does not have
///         X Layer's precompiles, so asking from inside the script would get
///         silence even on the right chain.
///
///         Dry run (no key, spends nothing):
///           forge script script/DeployQuantum.s.sol --rpc-url xlayer --sender <addr>
///         Broadcast — YOU sign, never share the key with anyone. From the
///         encrypted keystore deploy.sh sets up (safest, asks for its password):
///           forge script script/DeployQuantum.s.sol --rpc-url xlayer \
///             --account xlaunch-deployer --sender <addr> --broadcast
///         or typed in when Foundry asks, and written nowhere:
///           forge script script/DeployQuantum.s.sol --rpc-url xlayer \
///             --interactives 1 --sender <addr> --broadcast
///         or from the environment, like the other deploy scripts:
///           forge script script/DeployQuantum.s.sol --rpc-url xlayer \
///             --private-key $DEPLOYER_PRIVATE_KEY --broadcast
///
///         QUANTUM_OWNER sets who owns the key registry; the deployer otherwise.
///
///         Afterwards the owner publishes the platform's first signing key. Its
///         signature covers the registry's address, so it can only be made now:
///           publishPlatformKey(pk, sig, 0, 0x)
///           sig = ML-DSA-65 over platformKeyDigest(0, keccak256(pk))
contract DeployQuantum is Script {
    uint256 constant X_LAYER = 196;

    function run() external {
        require(block.chainid == X_LAYER, "X Layer mainnet (196) only: ML-DSA-65 is a precompile there");
        // Empty input: the precompile answers the 32-byte word 0. An address
        // with nothing at it answers with nothing.
        bytes memory word = vm.rpc(
            "eth_call",
            '[{"to":"0x786c617965720000000000000000000000000100","data":"0x"},"latest"]'
        );
        require(word.length == 32, "the ML-DSA-65 precompile does not answer on this RPC");

        (, address deployer,) = vm.readCallers();
        address owner = vm.envOr("QUANTUM_OWNER", deployer);
        console2.log("deployer :", deployer);
        console2.log("owner    :", owner);

        vm.startBroadcast();
        XLaunchQuantumVaultFactory factory = new XLaunchQuantumVaultFactory();
        XLaunchQuantumKeys keys = new XLaunchQuantumKeys(owner);
        vm.stopBroadcast();

        require(keys.owner() == owner, "owner not set");
        console2.log("XLaunchQuantumVaultFactory:", address(factory));
        console2.log("  vault implementation    :", factory.VAULT());
        console2.log("XLaunchQuantumKeys        :", address(keys));
        console2.log("--- put the factory and the keys in v2/src/config/contracts.ts ---");
    }
}
