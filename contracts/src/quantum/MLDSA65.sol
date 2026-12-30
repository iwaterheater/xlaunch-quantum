// SPDX-License-Identifier: MIT
pragma solidity ^0.8.26;

// =============================================================================
//   xlaunch.fun — memecoin launchpad on X Layer
//   https://xlaunch.fun   ·   https://x.com/xlaunchfun
// =============================================================================

/**
 * @title MLDSA65
 * @notice Asks X Layer itself whether an ML-DSA-65 signature is good.
 *
 *         ML-DSA is the signature scheme NIST standardized in FIPS 204 for a
 *         world with quantum computers in it. An ordinary wallet signature can
 *         be forged by whoever can run Shor's algorithm against the public key;
 *         this one rests on lattice problems nobody knows how to speed up that
 *         way.
 *
 *         Verifying one in Solidity would cost millions of gas. X Layer has a
 *         precompile for it, live on mainnet since block 79,229,500 (December
 *         2026): hand it the public key, the signature and the message glued
 *         together, get one 32-byte word back, 1 for good and 0 for anything
 *         else. It charges about 9,000 gas and answers nonsense with a 0 rather
 *         than with a revert.
 *
 *         EVERYTHING THAT IS NOT A CLEAR YES IS A NO
 *
 *         A call to an address with no code succeeds and returns nothing. So on
 *         a chain without the precompile — a fork, a test network, a mistaken
 *         deployment — "the call did not fail" would read as "the signature is
 *         good" to a careless caller, and everything guarded by it would stand
 *         open. This library only says yes to exactly 32 bytes holding exactly
 *         one.
 */
library MLDSA65 {
    /// @dev "xlayer" in ASCII, then 0x0100.
    address internal constant VERIFIER = 0x786C617965720000000000000000000000000100;

    uint256 internal constant PUBLIC_KEY_LENGTH = 1952;
    uint256 internal constant SIGNATURE_LENGTH = 3309;

    /**
     * @notice Is `sig` a signature over `digest` by the holder of `pk`?
     *
     * @dev    "Pure" ML-DSA-65 with an empty context, over the 32 bytes of the
     *         digest as they are. The precompile splits its input by position,
     *         so the lengths have to be right BEFORE it is asked: a key a byte
     *         short and a signature a byte long would otherwise shift the
     *         boundary between them, and a check that reads something other than
     *         what the caller meant is not a check.
     */
    function verify(bytes calldata pk, bytes calldata sig, bytes32 digest)
        internal
        view
        returns (bool)
    {
        if (pk.length != PUBLIC_KEY_LENGTH || sig.length != SIGNATURE_LENGTH) return false;
        return _ask(abi.encodePacked(pk, sig, digest));
    }

    /// @notice The same question for a key read back from storage.
    function verifyStored(bytes memory pk, bytes calldata sig, bytes32 digest)
        internal
        view
        returns (bool)
    {
        if (pk.length != PUBLIC_KEY_LENGTH || sig.length != SIGNATURE_LENGTH) return false;
        return _ask(abi.encodePacked(pk, sig, digest));
    }

    function _ask(bytes memory input) private view returns (bool) {
        (bool ok, bytes memory word) = VERIFIER.staticcall(input);
        return ok && word.length == 32 && abi.decode(word, (uint256)) == 1;
    }
}
