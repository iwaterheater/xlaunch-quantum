// SPDX-License-Identifier: MIT
pragma solidity ^0.8.26;

import {Script, console2} from "forge-std/Script.sol";

import {XLaunchQuantumVault} from "../src/quantum/XLaunchQuantumVault.sol";
import {XLaunchQuantumVaultFactory} from "../src/quantum/XLaunchQuantumVaultFactory.sol";
import {KnownSignature} from "./KnownSignature.sol";

/// @title Post-quantum vaults.
///
/// @notice One transaction: XLaunchQuantumVaultFactory, which deploys the vault
///         implementation in its own constructor. No owner, nothing to
///         configure, and nothing that already exists is touched.
///
///         NOT the key registry. That one is live since 27 December 2026 at
///         0xe35171C92d11871FE791535FEB7e3A9e4ddCfc36, and the launch factories
///         hold its address for good. A second one would be an empty list: a
///         site pointed at it would call every signature of ours a stranger's.
///
/// @dev    Vaults only make sense on X Layer, where ML-DSA-65 is a precompile.
///         Anywhere else every signature check answers "no", which would make a
///         vault a place coins never leave. So before anything is sent the
///         script shows the live precompile a real signature, which it has to
///         accept, and the same one with a single bit changed, which it has to
///         refuse. The questions go over RPC: Foundry's own EVM does not have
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
///         The address in a dry run is only a forecast: it hangs on the
///         sender's next transaction number. Every vault address follows from
///         it, so give none out before the broadcast has gone through.
contract DeployQuantum is Script {
    uint256 constant X_LAYER = 196;

    function run() external returns (XLaunchQuantumVaultFactory factory) {
        require(block.chainid == X_LAYER, "X Layer mainnet (196) only: ML-DSA-65 is a precompile there");

        bytes memory sig = KnownSignature.signature();
        require(_accepts(sig), "the ML-DSA-65 precompile does not accept a good signature on this RPC");
        sig[100] ^= 0x01;
        require(!_accepts(sig), "the ML-DSA-65 precompile accepts a bad signature on this RPC");

        (, address deployer,) = vm.readCallers();
        console2.log("deployer :", deployer);

        vm.startBroadcast();
        factory = new XLaunchQuantumVaultFactory();
        vm.stopBroadcast();

        XLaunchQuantumVault vault = XLaunchQuantumVault(payable(factory.VAULT()));
        require(address(vault).code.length > 0, "no vault implementation");
        require(vault.FACTORY() == address(factory), "the implementation belongs to another factory");
        require(vault.keyHash() == bytes32(type(uint256).max), "the implementation is not locked");

        console2.log("XLaunchQuantumVaultFactory:", address(factory));
        console2.log("  vault implementation    :", address(vault));
        console2.log("--- after the broadcast: QUANTUM.vaultFactory in v2/src/config/contracts.ts ---");
        console2.log("--- QUANTUM.keys stays as it is ---");
    }

    function _accepts(bytes memory sig) private returns (bool) {
        bytes memory input =
            abi.encodePacked(KnownSignature.publicKey(), sig, KnownSignature.DIGEST);
        bytes memory word = vm.rpc(
            "eth_call",
            string.concat(
                '[{"to":"0x786c617965720000000000000000000000000100","data":"',
                vm.toString(input),
                '"},"latest"]'
            )
        );
        // Nothing at that address answers with nothing, which is not a yes.
        return word.length == 32 && abi.decode(word, (uint256)) == 1;
    }
}
