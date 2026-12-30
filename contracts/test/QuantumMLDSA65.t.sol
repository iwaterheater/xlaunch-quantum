// SPDX-License-Identifier: MIT
pragma solidity ^0.8.26;

import {MLDSA65} from "../src/quantum/MLDSA65.sol";
import {QuantumBase} from "./QuantumBase.t.sol";

contract Checker {
    function verify(bytes calldata pk, bytes calldata sig, bytes32 digest)
        external
        view
        returns (bool)
    {
        return MLDSA65.verify(pk, sig, digest);
    }

    function verifyStored(bytes memory pk, bytes calldata sig, bytes32 digest)
        external
        view
        returns (bool)
    {
        return MLDSA65.verifyStored(pk, sig, digest);
    }
}

/// Answers whatever it was told to.
contract Answers {
    bytes private _word;
    bool private _fails;

    function set(bytes memory word, bool fails) external {
        _word = word;
        _fails = fails;
    }

    fallback(bytes calldata) external returns (bytes memory) {
        bytes memory word = _word;
        if (_fails) {
            assembly {
                revert(add(word, 0x20), mload(word))
            }
        }
        return word;
    }
}

contract QuantumMLDSA65Test is QuantumBase {
    Checker checker;
    bytes pk;
    bytes32 constant DIGEST = keccak256("a digest");

    function setUp() public {
        _installVerifier();
        checker = new Checker();
        pk = _pk(1);
    }

    function _both(bytes memory k, bytes memory s, bytes32 d) internal view returns (bool) {
        bool a = checker.verify(k, s, d);
        assertEq(a, checker.verifyStored(k, s, d), "the two entry points disagree");
        return a;
    }

    function test_goodSignature() public view {
        assertTrue(_both(pk, _sign(pk, DIGEST), DIGEST));
        assertTrue(_both(pk, _sign(pk, DIGEST, 7), DIGEST), "another good signature");
    }

    function test_asksForExactlyKeySignatureDigest() public {
        bytes memory sig = _sign(pk, DIGEST);
        vm.expectCall(PRECOMPILE, abi.encodePacked(pk, sig, DIGEST), 1);
        checker.verify(pk, sig, DIGEST);
    }

    function test_badOnes() public view {
        bytes memory sig = _sign(pk, DIGEST);
        assertFalse(_both(pk, sig, keccak256("another digest")));
        assertFalse(_both(_pk(2), sig, DIGEST), "another key");
        sig[5] ^= 0x01;
        assertFalse(_both(pk, sig, DIGEST), "a changed signature");
    }

    /// The precompile would happily read a shifted split. It must not be asked.
    function test_wrongLengthsAreRefusedUnasked() public {
        vm.expectCall(PRECOMPILE, "", 0);
        bytes memory sig = _sign(pk, DIGEST);
        uint16[4] memory pkLen = [uint16(1951), 1953, 0, 1952];
        uint16[4] memory sigLen = [uint16(3310), 3308, 3309, 0];
        for (uint256 i; i < 4; ++i) {
            bytes memory k = new bytes(pkLen[i]);
            bytes memory s = new bytes(sigLen[i]);
            for (uint256 j; j < k.length && j < pk.length; ++j) k[j] = pk[j];
            for (uint256 j; j < s.length && j < sig.length; ++j) s[j] = sig[j];
            assertFalse(_both(k, s, DIGEST));
        }
    }

    /// Same bytes in the same order, cut one byte further along: together they
    /// are exactly what a good call looks like.
    function test_aShiftedBoundaryIsRefused() public view {
        bytes memory whole = abi.encodePacked(pk, _sign(pk, DIGEST));
        bytes memory k = new bytes(1951);
        bytes memory s = new bytes(3310);
        for (uint256 i; i < 1951; ++i) k[i] = whole[i];
        for (uint256 i; i < 3310; ++i) s[i] = whole[1951 + i];
        assertFalse(_both(k, s, DIGEST));
    }

    function test_aChainWithoutThePrecompileSaysNo() public {
        vm.etch(PRECOMPILE, "");
        assertFalse(_both(pk, _sign(pk, DIGEST), DIGEST));
    }

    function test_onlyExactlyOneInExactly32BytesIsYes() public {
        vm.etch(PRECOMPILE, address(new Answers()).code);
        Answers a = Answers(PRECOMPILE);
        bytes memory sig = _sign(pk, DIGEST);

        a.set(abi.encode(uint256(1)), false);
        assertTrue(_both(pk, sig, DIGEST));

        a.set(abi.encode(uint256(0)), false);
        assertFalse(_both(pk, sig, DIGEST), "zero");
        a.set(abi.encode(uint256(2)), false);
        assertFalse(_both(pk, sig, DIGEST), "two");
        a.set(abi.encode(type(uint256).max), false);
        assertFalse(_both(pk, sig, DIGEST), "all ones");
        a.set(abi.encode(uint256(1), uint256(1)), false);
        assertFalse(_both(pk, sig, DIGEST), "64 bytes");
        a.set(hex"01", false);
        assertFalse(_both(pk, sig, DIGEST), "one byte");
        a.set("", false);
        assertFalse(_both(pk, sig, DIGEST), "nothing");
        a.set(abi.encode(uint256(1)), true);
        assertFalse(_both(pk, sig, DIGEST), "a failed call, whatever it says");
    }
}
