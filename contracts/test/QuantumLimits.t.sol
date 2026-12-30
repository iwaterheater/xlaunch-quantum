// SPDX-License-Identifier: MIT
pragma solidity ^0.8.26;

import {KnownSignature} from "../script/KnownSignature.sol";
import {XLaunchQuantumVault} from "../src/quantum/XLaunchQuantumVault.sol";
import {XLaunchQuantumVaultFactory} from "../src/quantum/XLaunchQuantumVaultFactory.sol";
import {QuantumBase} from "./QuantumBase.t.sol";

/// A contract that hides its own failure from whoever calls it.
contract HidesFailure {
    uint256 public done;
    uint256 public missed;

    function go() external {
        try this.work() {
            ++done;
        } catch {
            ++missed;
        }
    }

    function work() external view {
        uint256 g = gasleft();
        while (g - gasleft() < 3_000_000) {}
    }
}

/**
 * What the vault does NOT protect from. These tests hold on purpose to things
 * that go wrong, so the site and the docs have to deal with them.
 */
contract QuantumLimitsTest is QuantumBase {
    XLaunchQuantumVaultFactory factory;
    address to = makeAddr("to");

    function setUp() public {
        vm.warp(1_798_400_000);
        _installVerifier();
        factory = new XLaunchQuantumVaultFactory();
    }

    function _vault(bytes32 hash) internal returns (XLaunchQuantumVault) {
        return XLaunchQuantumVault(payable(factory.create(hash)));
    }

    /// The factory cannot tell a fingerprint from any other 32 bytes. A vault
    /// made from the wrong hash looks like the rest and never opens.
    function test_aVaultMadeFromTheWrongHashNeverOpens() public {
        bytes memory pk = _pk(5);
        XLaunchQuantumVault vault = _vault(sha256(pk));
        vm.deal(address(vault), 1 ether);
        assertTrue(factory.isVault(address(vault)));

        bytes memory sig = _sign(pk, vault.digestOf(_none(), 0, block.timestamp));
        vm.expectRevert(XLaunchQuantumVault.WrongKey.selector);
        vault.execute(_none(), block.timestamp, pk, sig);
        // and without the key there is no guardian to help
        assertEq(vault.guardian(), address(0));
    }

    function test_aVaultMadeFromAKeyOfTheWrongLengthNeverOpens() public {
        bytes memory full = _pk(5);
        bytes memory short = new bytes(1951);
        for (uint256 i; i < short.length; ++i) {
            short[i] = full[i];
        }
        XLaunchQuantumVault vault = _vault(keccak256(short));
        bytes memory sig = _sign(short, vault.digestOf(_none(), 0, block.timestamp));
        vm.expectRevert(XLaunchQuantumVault.BadSignature.selector);
        vault.execute(_none(), block.timestamp, short, sig);
    }

    /// The way to be sure before any money is sent: an empty signed batch, and
    /// it lands at the address that was promised.
    function test_anEmptyBatchProvesThatTheKeyOpensTheVault() public {
        bytes memory pk = _pk(5);
        (address at,) = factory.vaultOf(keccak256(pk));
        bytes memory sig = _sign(pk, _executeDigest(at, _none(), 0, block.timestamp));
        (address vault,) = factory.createAndExecute(_none(), block.timestamp, pk, sig);
        assertEq(vault, at);
        assertEq(XLaunchQuantumVault(payable(at)).nonce(), 1);
    }

    /// After a handover the new key's own address is a DIFFERENT vault. It does
    /// belong to that key, so nothing sent there is stuck.
    function test_theNewKeysOwnAddressIsAnotherVault() public {
        (bytes memory a, bytes memory b) = (_pk(1), _pk(2));
        XLaunchQuantumVault vault = _vault(keccak256(a));
        _handOver(vault, a, b);

        (address second, bool there) = factory.vaultOf(keccak256(b));
        assertTrue(second != address(vault));
        assertFalse(there);
        (address first,) = factory.vaultOf(keccak256(a));
        assertEq(first, address(vault), "still found by its first key");

        vm.deal(second, 1 ether);
        _take(second, b);
        assertEq(to.balance, 1 ether);
    }

    /// Why that address must never be offered for deposits: replace a leaked key
    /// and the vault is safe again, but the leaked key's own address is not.
    function test_aLeakedKeyKeepsItsOwnAddress() public {
        (bytes memory a, bytes memory leaked, bytes memory c) = (_pk(1), _pk(2), _pk(3));
        XLaunchQuantumVault vault = _vault(keccak256(a));
        _handOver(vault, a, leaked);
        _handOver(vault, leaked, c);

        vm.deal(address(vault), 5 ether);
        uint256 nonce = vault.nonce();
        XLaunchQuantumVault.Call[] memory calls = _one(to, 5 ether, "");
        bytes memory sig = _sign(leaked, vault.digestOf(calls, nonce, block.timestamp));
        vm.expectRevert(XLaunchQuantumVault.WrongKey.selector);
        vault.execute(calls, block.timestamp, leaked, sig);

        (address second,) = factory.vaultOf(keccak256(leaked));
        vm.deal(second, 1 ether);
        _take(second, leaked);
        assertEq(to.balance, 1 ether);
        assertEq(address(vault).balance, 5 ether);
    }

    /// Whoever hands a batch in picks its gas. A called contract that hides its
    /// own failure can be starved this way, and the batch still counts as run.
    function test_theSubmitterPicksTheGas() public {
        bytes memory pk = _pk(1);
        XLaunchQuantumVault vault = _vault(keccak256(pk));
        HidesFailure target = new HidesFailure();
        XLaunchQuantumVault.Call[] memory calls =
            _one(address(target), 0, abi.encodeCall(target.go, ()));
        bytes memory sig = _sign(pk, vault.digestOf(calls, 0, block.timestamp));

        uint256 before = vm.snapshotState();
        vm.prank(makeAddr("stranger"));
        vault.execute{gas: 2_900_000}(calls, block.timestamp, pk, sig);
        assertEq(vault.nonce(), 1);
        assertEq(target.done(), 0);
        assertEq(target.missed(), 1);

        vm.revertToState(before);
        vault.execute(calls, block.timestamp, pk, sig);
        assertEq(target.done(), 1);
    }

    /// A call that fails openly is safe from that: the batch is undone with it.
    function test_anOpenFailureKeepsTheBatchUnused() public {
        bytes memory pk = _pk(1);
        XLaunchQuantumVault vault = _vault(keccak256(pk));
        HidesFailure target = new HidesFailure();
        XLaunchQuantumVault.Call[] memory calls =
            _one(address(target), 0, abi.encodeCall(target.work, ()));
        bytes memory sig = _sign(pk, vault.digestOf(calls, 0, block.timestamp));
        vm.expectRevert(abi.encodeWithSelector(XLaunchQuantumVault.CallFailed.selector, 0));
        vault.execute{gas: 2_900_000}(calls, block.timestamp, pk, sig);
        assertEq(vault.nonce(), 0);
        vault.execute(calls, block.timestamp, pk, sig);
        assertEq(vault.nonce(), 1);
    }

    function _handOver(XLaunchQuantumVault vault, bytes memory from, bytes memory next) internal {
        bytes memory proof = _sign(next, vault.keyProofDigest(keccak256(next)));
        _run(vault, from, _one(address(vault), 0, abi.encodeCall(vault.rotateKey, (next, proof))));
        assertEq(vault.keyHash(), keccak256(next));
    }

    /// Everything out of a vault that has not been created yet.
    function _take(address vault, bytes memory pk) internal {
        XLaunchQuantumVault.Call[] memory calls = _one(to, vault.balance, "");
        bytes memory sig = _sign(pk, _executeDigest(vault, calls, 0, block.timestamp));
        factory.createAndExecute(calls, block.timestamp, pk, sig);
    }
}

/**
 * The real precompile on mainnet, asked over RPC, because Foundry's EVM does not
 * have it and every other suite uses a stand-in.
 */
contract QuantumPrecompileForkTest is QuantumBase {
    bytes pk = KnownSignature.publicKey();
    bytes32 digest = KnownSignature.DIGEST;

    function setUp() public {
        vm.createSelectFork("https://xlayerrpc.okx.com");
    }

    function _ask(bytes memory input) internal returns (uint256) {
        bytes memory word = vm.rpc(
            "eth_call",
            string.concat(
                '[{"to":"', vm.toString(PRECOMPILE), '","data":"', vm.toString(input), '"},"latest"]'
            )
        );
        assertEq(word.length, 32, "not one word");
        return abi.decode(word, (uint256));
    }

    function test_theRealOneSaysYesOnlyToTheRealSignature() public {
        bytes memory sig = KnownSignature.signature();
        assertEq(pk.length, 1952);
        assertEq(sig.length, 3309);
        assertEq(_ask(abi.encodePacked(pk, sig, digest)), 1, "a good signature");
        assertEq(_ask(abi.encodePacked(pk, sig, keccak256("other"))), 0, "other words");
        assertEq(_ask(abi.encodePacked(_pk(1), sig, digest)), 0, "another key");
        assertEq(_ask(abi.encodePacked(pk, _sign(pk, digest), digest)), 0, "the stand-in's kind");
        sig[0] ^= 0x01;
        assertEq(_ask(abi.encodePacked(pk, sig, digest)), 0, "first byte");
        sig[0] ^= 0x01;
        sig[3308] ^= 0x01;
        assertEq(_ask(abi.encodePacked(pk, sig, digest)), 0, "last byte");
    }
}
