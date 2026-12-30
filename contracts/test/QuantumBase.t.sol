// SPDX-License-Identifier: MIT
pragma solidity ^0.8.26;

import {Test} from "forge-std/Test.sol";

import {XLaunchQuantumVault} from "../src/quantum/XLaunchQuantumVault.sol";
import {XLaunchQuantumVaultFactory} from "../src/quantum/XLaunchQuantumVaultFactory.sol";

/**
 * Stands in for X Layer's ML-DSA-65 precompile, which Foundry's EVM does not
 * have. Same shape as the real one: splits the input by position, never
 * reverts, answers one 32-byte word.
 *
 * "Signed" means the signature starts with keccak256(pk || message). The other
 * 3,277 bytes are free, so — like the real scheme — one key has many good
 * signatures over the same message.
 *
 * It says nothing about the cryptography. That is checked against the real
 * precompile on mainnet, outside this suite.
 */
contract MockVerifier {
    fallback(bytes calldata input) external returns (bytes memory) {
        if (input.length < 5261) return abi.encode(uint256(0));
        bytes calldata pk = input[:1952];
        bytes calldata sig = input[1952:5261];
        bytes calldata message = input[5261:];
        bool good = bytes32(sig[:32]) == keccak256(abi.encodePacked(pk, message));
        return abi.encode(good ? uint256(1) : uint256(0));
    }
}

abstract contract QuantumBase is Test {
    address constant PRECOMPILE = 0x786C617965720000000000000000000000000100;

    function _installVerifier() internal {
        vm.etch(PRECOMPILE, address(new MockVerifier()).code);
        vm.label(PRECOMPILE, "ML-DSA-65");
    }

    /// A 1952-byte "public key" that depends on `seed`.
    function _pk(uint256 seed) internal pure returns (bytes memory pk) {
        pk = new bytes(1952);
        for (uint256 i; i < 61; ++i) {
            bytes32 w = keccak256(abi.encode("pk", seed, i));
            assembly {
                mstore(add(add(pk, 0x20), mul(i, 0x20)), w)
            }
        }
    }

    function _sign(bytes memory pk, bytes32 digest) internal pure returns (bytes memory) {
        return _sign(pk, digest, 0);
    }

    /// Different `salt`, different signature, equally good.
    function _sign(bytes memory pk, bytes32 digest, uint256 salt)
        internal
        pure
        returns (bytes memory sig)
    {
        sig = new bytes(3309);
        bytes32 head = keccak256(abi.encodePacked(pk, digest));
        assembly {
            mstore(add(sig, 0x20), head)
            mstore(add(sig, 0x40), salt)
        }
    }

    function _one(address to, uint256 value, bytes memory data)
        internal
        pure
        returns (XLaunchQuantumVault.Call[] memory calls)
    {
        calls = new XLaunchQuantumVault.Call[](1);
        calls[0] = XLaunchQuantumVault.Call(to, value, data);
    }

    function _none() internal pure returns (XLaunchQuantumVault.Call[] memory) {
        return new XLaunchQuantumVault.Call[](0);
    }

    /// Sign and run a batch in `vault` with the key `pk`, now.
    function _run(XLaunchQuantumVault vault, bytes memory pk, XLaunchQuantumVault.Call[] memory calls)
        internal
        returns (bytes[] memory)
    {
        // Through the cheatcode, not block.timestamp: the optimizer takes the
        // clock for constant within a transaction, and a test moves it.
        uint256 deadline = vm.getBlockTimestamp();
        bytes memory sig = _sign(pk, vault.digestOf(calls, vault.nonce(), deadline));
        return vault.execute(calls, deadline, pk, sig);
    }

    /// The digest as the site has to build it: from the text of the contract,
    /// not by asking the contract.
    function _executeDigest(
        address vault,
        XLaunchQuantumVault.Call[] memory calls,
        uint256 nonce,
        uint256 deadline
    ) internal view returns (bytes32) {
        return keccak256(
            abi.encode(
                keccak256(
                    "XLaunchQuantumVault.Execute(uint256 chainId,address vault,uint256 nonce,uint256 deadline,bytes32 callsHash)"
                ),
                block.chainid,
                vault,
                nonce,
                deadline,
                keccak256(abi.encode(calls))
            )
        );
    }

    function _proofDigest(address vault, bytes32 current, bytes32 next)
        internal
        view
        returns (bytes32)
    {
        return keccak256(
            abi.encode(
                keccak256(
                    "XLaunchQuantumVault.KeyProof(uint256 chainId,address vault,bytes32 currentKeyHash,bytes32 newKeyHash)"
                ),
                block.chainid,
                vault,
                current,
                next
            )
        );
    }
}
