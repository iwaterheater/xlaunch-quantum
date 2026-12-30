// SPDX-License-Identifier: MIT
pragma solidity ^0.8.26;

import {Ownable} from "@openzeppelin/contracts/access/Ownable.sol";

import {QuantumKeyStore, XLaunchQuantumKeys} from "../src/quantum/XLaunchQuantumKeys.sol";
import {QuantumBase} from "./QuantumBase.t.sol";

contract QuantumKeysTest is QuantumBase {
    XLaunchQuantumKeys keys;

    address owner = makeAddr("owner");
    address stranger = makeAddr("stranger");
    address wallet = makeAddr("wallet");
    address wallet2 = makeAddr("wallet2");

    bytes a;
    bytes b;
    bytes c;
    bytes32 fa;
    bytes32 fb;
    bytes32 fc;

    uint256 deadline;

    function setUp() public {
        vm.warp(1_798_400_000);
        vm.roll(80_000_000);
        _installVerifier();
        keys = new XLaunchQuantumKeys(owner);
        a = _pk(11);
        b = _pk(12);
        c = _pk(13);
        fa = keccak256(a);
        fb = keccak256(b);
        fc = keccak256(c);
        deadline = block.timestamp + 1 hours;
    }

    // ----------------------------------------------------------- digests, as
    // the site has to build them: from the text, not by asking the contract

    function _platform(uint256 index, bytes32 f) internal view returns (bytes32) {
        return keccak256(
            abi.encode(
                keccak256(
                    "XLaunchQuantumKeys.PlatformKey(uint256 chainId,address registry,uint256 index,bytes32 fingerprint)"
                ),
                block.chainid,
                address(keys),
                index,
                f
            )
        );
    }

    function _bindD(address w, bytes32 f, uint256 nonce, uint256 until)
        internal
        view
        returns (bytes32)
    {
        return keccak256(
            abi.encode(
                keccak256(
                    "XLaunchQuantumKeys.Bind(uint256 chainId,address registry,address wallet,bytes32 fingerprint,uint256 nonce,uint256 deadline)"
                ),
                block.chainid,
                address(keys),
                w,
                f,
                nonce,
                until
            )
        );
    }

    function _rotateD(address w, bytes32 oldF, bytes32 newF, uint256 nonce, uint256 until)
        internal
        view
        returns (bytes32)
    {
        return keccak256(
            abi.encode(
                keccak256(
                    "XLaunchQuantumKeys.Rotate(uint256 chainId,address registry,address wallet,bytes32 oldFingerprint,bytes32 newFingerprint,uint256 nonce,uint256 deadline)"
                ),
                block.chainid,
                address(keys),
                w,
                oldF,
                newF,
                nonce,
                until
            )
        );
    }

    function _keepD(address w, bytes32 f, uint256 nonce, uint256 until)
        internal
        view
        returns (bytes32)
    {
        return keccak256(
            abi.encode(
                keccak256(
                    "XLaunchQuantumKeys.Keep(uint256 chainId,address registry,address wallet,bytes32 fingerprint,uint256 nonce,uint256 deadline)"
                ),
                block.chainid,
                address(keys),
                w,
                f,
                nonce,
                until
            )
        );
    }

    function test_theDigestsAreAsPublished() public view {
        assertEq(keys.platformKeyDigest(3, fa), _platform(3, fa));
        assertEq(keys.bindDigest(wallet, fa, 5, 77), _bindD(wallet, fa, 5, 77));
        assertEq(keys.rotateDigest(wallet, fa, fb, 5, 77), _rotateD(wallet, fa, fb, 5, 77));
        assertEq(keys.keepDigest(wallet, fa, 5, 77), _keepD(wallet, fa, 5, 77));
    }

    // ================================================================ platform

    function _publish(bytes memory pk) internal returns (uint256 index) {
        index = keys.platformKeyCount();
        bytes memory sig = _sign(pk, _platform(index, keccak256(pk)));
        vm.prank(owner);
        assertEq(keys.publishPlatformKey(pk, sig, 0, ""), index);
    }

    function _handOver(bytes memory from, bytes memory pk) internal returns (uint256 index) {
        index = keys.platformKeyCount();
        bytes32 d = _platform(index, keccak256(pk));
        uint256 voucher = keys.platformKeyByFingerprint(keccak256(from)).index;
        vm.prank(owner);
        keys.publishPlatformKey(pk, _sign(pk, d), voucher, _sign(from, d));
    }

    function test_publishAndReadBack() public {
        vm.expectRevert(abi.encodeWithSelector(XLaunchQuantumKeys.NoPlatformKey.selector, block.number));
        keys.platformKeyAt(block.number);
        assertEq(keys.platformKeyCount(), 0);

        bytes memory sig = _sign(a, _platform(0, fa));
        vm.expectEmit(true, true, false, false, address(keys));
        emit XLaunchQuantumKeys.PlatformKeyPublished(0, fa, block.number, false, address(0));
        vm.prank(owner);
        keys.publishPlatformKey(a, sig, 0, "");

        XLaunchQuantumKeys.PlatformKeyInfo memory k = keys.platformKey(0);
        assertEq(k.index, 0);
        assertEq(k.fingerprint, fa);
        assertEq(k.fromBlock, block.number);
        assertEq(k.revokedBlock, 0);
        assertFalse(k.handover);
        assertEq(k.publicKey.length, 1952);
        assertEq(keccak256(k.publicKey), fa, "the full key comes back byte for byte");
        assertEq(keys.platformKeyCount(), 1);
        assertEq(keccak256(keys.platformKeyByFingerprint(fa).publicKey), fa);

        vm.expectRevert(XLaunchQuantumKeys.UnknownPlatformKey.selector);
        keys.platformKey(1);
        vm.expectRevert(XLaunchQuantumKeys.UnknownPlatformKey.selector);
        keys.platformKeyByFingerprint(fb);
    }

    function test_whichKeyCountedWhen() public {
        _publish(a);
        vm.roll(80_000_100);
        _handOver(a, b);
        vm.roll(80_000_200);

        vm.expectRevert(abi.encodeWithSelector(XLaunchQuantumKeys.NoPlatformKey.selector, 79_999_999));
        keys.platformKeyAt(79_999_999);
        assertEq(keys.platformKeyAt(80_000_000).fingerprint, fa);
        assertEq(keys.platformKeyAt(80_000_099).fingerprint, fa);
        assertEq(keys.platformKeyAt(80_000_100).fingerprint, fb);
        assertEq(keys.platformKeyAt(90_000_000).fingerprint, fb);
        assertTrue(keys.platformKey(1).handover);

        // the newer key leaks: from now on the older one is the one again
        vm.prank(owner);
        keys.revokePlatformKey(1);
        assertEq(keys.platformKeyAt(80_000_199).fingerprint, fb, "history does not move");
        assertEq(keys.platformKeyAt(80_000_200).fingerprint, fa);
        vm.prank(owner);
        keys.revokePlatformKey(0);
        vm.expectRevert(abi.encodeWithSelector(XLaunchQuantumKeys.NoPlatformKey.selector, 80_000_200));
        keys.platformKeyAt(80_000_200);
        assertEq(keys.platformKeyAt(80_000_050).fingerprint, fa);
    }

    /// The check a launch goes through on the verification page.
    function test_isPlatformSignature() public {
        _publish(a);
        bytes32 permit = keccak256("a launch permit");
        bytes memory good = _sign(a, permit);
        vm.roll(80_000_100);
        _handOver(a, b);
        vm.roll(80_000_200);
        vm.prank(owner);
        keys.revokePlatformKey(0);
        vm.roll(80_000_300);

        assertTrue(keys.isPlatformSignature(fa, 80_000_000, permit, good));
        assertTrue(keys.isPlatformSignature(fa, 80_000_150, permit, good), "both count for a while");
        assertTrue(keys.isPlatformSignature(fb, 80_000_150, permit, _sign(b, permit)));
        assertTrue(keys.isPlatformSignature(fa, 80_000_199, permit, good));

        assertFalse(keys.isPlatformSignature(fa, 80_000_200, permit, good), "revoked by then");
        assertFalse(keys.isPlatformSignature(fa, 79_999_999, permit, good), "not published yet");
        assertFalse(keys.isPlatformSignature(fb, 80_000_099, permit, _sign(b, permit)));
        assertFalse(keys.isPlatformSignature(fa, 80_000_150, keccak256("other terms"), good));
        assertFalse(keys.isPlatformSignature(fb, 80_000_150, permit, good), "signed by the other key");
        assertFalse(keys.isPlatformSignature(fc, 80_000_150, permit, _sign(c, permit)), "a stranger's");
        assertFalse(keys.isPlatformSignature(fa, 80_000_150, permit, hex"01"));
        good[0] ^= 0x01;
        assertFalse(keys.isPlatformSignature(fa, 80_000_150, permit, good));
    }

    function test_onlyTheOwnerPublishesAndRevokes() public {
        bytes memory sig = _sign(a, _platform(0, fa));
        vm.prank(stranger);
        vm.expectRevert(abi.encodeWithSelector(Ownable.OwnableUnauthorizedAccount.selector, stranger));
        keys.publishPlatformKey(a, sig, 0, "");
        _publish(a);
        vm.prank(stranger);
        vm.expectRevert(abi.encodeWithSelector(Ownable.OwnableUnauthorizedAccount.selector, stranger));
        keys.revokePlatformKey(0);

        vm.startPrank(owner);
        vm.expectRevert(XLaunchQuantumKeys.UnknownPlatformKey.selector);
        keys.revokePlatformKey(1);
        vm.expectEmit(address(keys));
        emit XLaunchQuantumKeys.PlatformKeyRevoked(0, fa, block.number);
        keys.revokePlatformKey(0);
        vm.expectRevert(XLaunchQuantumKeys.AlreadyRevoked.selector);
        keys.revokePlatformKey(0);
        vm.stopPrank();
    }

    function test_theNewKeyMustProveItself() public {
        vm.startPrank(owner);
        // signed by somebody else's key
        bytes memory sig = _sign(b, _platform(0, fa));
        vm.expectRevert(XLaunchQuantumKeys.BadSignature.selector);
        keys.publishPlatformKey(a, sig, 0, "");
        // for another place in the list
        sig = _sign(a, _platform(1, fa));
        vm.expectRevert(XLaunchQuantumKeys.BadSignature.selector);
        keys.publishPlatformKey(a, sig, 0, "");
        // a key of the wrong length
        vm.expectRevert(XLaunchQuantumKeys.BadSignature.selector);
        keys.publishPlatformKey(hex"aabb", new bytes(3309), 0, "");
        // for another registry
        XLaunchQuantumKeys other = new XLaunchQuantumKeys(owner);
        sig = _sign(a, other.platformKeyDigest(0, fa));
        vm.expectRevert(XLaunchQuantumKeys.BadSignature.selector);
        keys.publishPlatformKey(a, sig, 0, "");
        // for another chain
        sig = _sign(a, _platform(0, fa));
        vm.chainId(1952);
        vm.expectRevert(XLaunchQuantumKeys.BadSignature.selector);
        keys.publishPlatformKey(a, sig, 0, "");
    }

    function test_aKeyIsPublishedOnce() public {
        _publish(a);
        bytes memory sig = _sign(a, _platform(1, fa));
        vm.startPrank(owner);
        vm.expectRevert(abi.encodeWithSelector(XLaunchQuantumKeys.KeyAlreadyPublished.selector, 0));
        keys.publishPlatformKey(a, sig, 0, "");
        // a revoked key does not get a second life either
        keys.revokePlatformKey(0);
        vm.expectRevert(abi.encodeWithSelector(XLaunchQuantumKeys.KeyAlreadyPublished.selector, 0));
        keys.publishPlatformKey(a, sig, 0, "");
    }

    /// The owner is an ordinary wallet. If it is broken the thief can publish a
    /// key — but not one the previous key vouches for, and the list says so.
    function test_aThiefWithTheOwnersWalletIsVisible() public {
        _publish(a);
        bytes32 d = _platform(1, fc);
        bytes memory own = _sign(c, d);
        vm.startPrank(owner);
        vm.expectRevert(XLaunchQuantumKeys.BadSignature.selector);
        keys.publishPlatformKey(c, own, 0, _sign(c, d)); // vouching for oneself
        vm.expectRevert(XLaunchQuantumKeys.NothingToHandOver.selector);
        keys.publishPlatformKey(c, own, 1, _sign(c, d));
        vm.expectRevert(XLaunchQuantumKeys.BadSignature.selector);
        keys.publishPlatformKey(c, own, 0, new bytes(3309));
        vm.expectRevert(XLaunchQuantumKeys.BadSignature.selector);
        keys.publishPlatformKey(c, own, 0, hex"01");
        keys.publishPlatformKey(c, own, 0, "");
        vm.stopPrank();
        assertFalse(keys.platformKey(1).handover);
        // it is of no use for a week, and the key before it goes on counting
        uint256 from = block.number + keys.UNVOUCHED_WAIT_BLOCKS();
        assertEq(keys.platformKey(1).fromBlock, from);
        uint256 time = vm.getBlockTimestamp();
        assertEq(keys.platformKey(1).fromTime, time + 7 days);
        bytes32 permit = keccak256("a launch permit");
        assertFalse(keys.isPlatformSignature(fc, block.number, permit, _sign(c, permit)));
        // a chain four times faster does not shorten the week
        assertEq(keys.platformKeyAt(from).fingerprint, fa);
        vm.warp(time + 7 days - 1);
        assertFalse(keys.isPlatformSignature(fc, from, permit, _sign(c, permit)));
        vm.warp(time + 7 days);
        assertEq(keys.platformKeyAt(from - 1).fingerprint, fa);
        assertEq(keys.platformKeyAt(from).fingerprint, fc);
        assertTrue(keys.isPlatformSignature(fc, from, permit, _sign(c, permit)));
        vm.warp(time);
        // nor can it speed up another one by vouching for it
        d = _platform(2, fb);
        vm.prank(owner);
        vm.expectRevert(XLaunchQuantumKeys.NothingToHandOver.selector);
        keys.publishPlatformKey(b, _sign(b, d), 1, _sign(c, d));
    }

    function test_whoCanHandOver() public {
        bytes32 d = _platform(0, fa);
        bytes memory sig = _sign(a, d);
        vm.prank(owner);
        vm.expectRevert(XLaunchQuantumKeys.NothingToHandOver.selector);
        keys.publishPlatformKey(a, sig, 0, sig); // the first key has nobody before it

        _publish(a);
        _handOver(a, b);
        d = _platform(2, fc);
        bytes memory own = _sign(c, d);
        bytes memory byA = _sign(a, d);
        bytes memory byB = _sign(b, d);
        vm.startPrank(owner);
        // under the wrong number, or one that is not there
        vm.expectRevert(XLaunchQuantumKeys.BadSignature.selector);
        keys.publishPlatformKey(c, own, 1, byA);
        vm.expectRevert(XLaunchQuantumKeys.NothingToHandOver.selector);
        keys.publishPlatformKey(c, own, 2, byA);
        // a revoked key cannot vouch: it was revoked because somebody else may have it
        keys.revokePlatformKey(1);
        vm.expectRevert(XLaunchQuantumKeys.NothingToHandOver.selector);
        keys.publishPlatformKey(c, own, 1, byB);
        // the working key can, though a spare came after it and went
        keys.publishPlatformKey(c, own, 0, byA);
        vm.stopPrank();
        assertTrue(keys.platformKey(2).handover);
        assertEq(keys.platformKeyAt(block.number).fingerprint, fc, "at once");
    }

    function test_theKeyStoreIsInert() public {
        bytes memory weird = _pk(20);
        weird[0] = 0xef; // no contract may start with this byte
        address store = address(new QuantumKeyStore(weird));
        assertEq(store.code, abi.encodePacked(hex"00", weird));
        (bool ok, bytes memory out) = store.call(hex"12345678");
        assertTrue(ok);
        assertEq(out.length, 0);

        uint256 index = _publish(weird);
        assertEq(keccak256(keys.platformKey(index).publicKey), keccak256(weird));
    }

    // =================================================================== owner

    function test_ownershipTakesTwoSteps() public {
        vm.prank(stranger);
        vm.expectRevert(abi.encodeWithSelector(Ownable.OwnableUnauthorizedAccount.selector, stranger));
        keys.transferOwnership(stranger);

        vm.prank(owner);
        keys.transferOwnership(wallet);
        assertEq(keys.owner(), owner, "nothing happens before the new one accepts");
        assertEq(keys.pendingOwner(), wallet);
        vm.prank(stranger);
        vm.expectRevert(abi.encodeWithSelector(Ownable.OwnableUnauthorizedAccount.selector, stranger));
        keys.acceptOwnership();

        // changed their mind
        vm.prank(owner);
        keys.transferOwnership(address(0));
        vm.prank(wallet);
        vm.expectRevert(abi.encodeWithSelector(Ownable.OwnableUnauthorizedAccount.selector, wallet));
        keys.acceptOwnership();

        vm.prank(owner);
        keys.transferOwnership(wallet);
        vm.prank(wallet);
        keys.acceptOwnership();
        assertEq(keys.owner(), wallet);
        assertEq(keys.pendingOwner(), address(0));
        vm.prank(wallet);
        vm.expectRevert(abi.encodeWithSelector(Ownable.OwnableUnauthorizedAccount.selector, wallet));
        keys.acceptOwnership();
    }

    function test_theOwnerCannotWalkAway() public {
        vm.prank(owner);
        vm.expectRevert(XLaunchQuantumKeys.OwnerRequired.selector);
        keys.renounceOwnership();
        vm.prank(stranger);
        vm.expectRevert(abi.encodeWithSelector(Ownable.OwnableUnauthorizedAccount.selector, stranger));
        keys.renounceOwnership();
        vm.expectRevert(abi.encodeWithSelector(Ownable.OwnableInvalidOwner.selector, address(0)));
        new XLaunchQuantumKeys(address(0));
    }

    // ================================================================= wallets

    function _bind(address w, bytes memory pk) internal {
        bytes memory sig = _sign(pk, _bindD(w, keccak256(pk), keys.nonces(w), deadline));
        vm.prank(w);
        keys.bind(pk, deadline, sig);
    }

    function _cancel(address by, address w, bytes memory pk) internal {
        bytes memory sig = _sign(pk, _keepD(w, keccak256(pk), keys.nonces(w), deadline));
        vm.prank(by);
        keys.cancelRelease(w, pk, deadline, sig);
    }

    function test_bind() public {
        assertEq(keys.keyOf(wallet), 0);
        assertEq(keys.bindingOf(wallet).boundAt, 0);
        bytes memory sig = _sign(a, _bindD(wallet, fa, 0, deadline));
        vm.expectEmit(address(keys));
        emit XLaunchQuantumKeys.Bound(wallet, fa, false);
        vm.prank(wallet);
        keys.bind(a, deadline, sig);

        XLaunchQuantumKeys.Binding memory x = keys.bindingOf(wallet);
        assertEq(x.fingerprint, fa);
        assertEq(x.boundAt, block.timestamp);
        assertEq(x.boundBlock, block.number);
        assertEq(x.endsAt, 0);
        assertFalse(x.handover);
        assertEq(keys.keyOf(wallet), fa);
        assertEq(keys.nonces(wallet), 1);
        assertEq(keys.historyOf(wallet).length, 1);

        // one person, several wallets
        _bind(wallet2, a);
        assertEq(keys.keyOf(wallet2), fa);
    }

    function test_bindNeedsBothSides() public {
        bytes memory sig = _sign(a, _bindD(wallet, fa, 0, deadline));
        // the signature is for `wallet`; another one cannot take the key with it
        vm.prank(stranger);
        vm.expectRevert(XLaunchQuantumKeys.BadSignature.selector);
        keys.bind(a, deadline, sig);
        // a wallet cannot name a key it has no signature from
        vm.startPrank(wallet);
        vm.expectRevert(XLaunchQuantumKeys.BadSignature.selector);
        keys.bind(b, deadline, sig);
        vm.expectRevert(XLaunchQuantumKeys.BadSignature.selector);
        keys.bind(a, deadline, new bytes(3309));
        vm.expectRevert(XLaunchQuantumKeys.BadSignature.selector);
        keys.bind(a, deadline + 1, sig);
        vm.stopPrank();
        assertEq(keys.nonces(wallet), 0, "a refused signature uses nothing up");

        vm.warp(deadline + 1);
        vm.prank(wallet);
        vm.expectRevert(abi.encodeWithSelector(XLaunchQuantumKeys.Expired.selector, deadline));
        keys.bind(a, deadline, sig);
        vm.warp(deadline);
        vm.chainId(1952);
        vm.prank(wallet);
        vm.expectRevert(XLaunchQuantumKeys.BadSignature.selector);
        keys.bind(a, deadline, sig);
        vm.chainId(31337);
        vm.prank(wallet);
        keys.bind(a, deadline, sig);
    }

    /// The reason the list exists.
    function test_aStolenWalletCannotSwapTheKey() public {
        _bind(wallet, a);
        bytes memory theirs = _sign(c, _bindD(wallet, fc, 1, deadline));
        vm.startPrank(wallet); // the thief, with the wallet's key
        vm.expectRevert(abi.encodeWithSelector(XLaunchQuantumKeys.AlreadyBound.selector, fa));
        keys.bind(c, deadline, theirs);

        bytes32 d = _rotateD(wallet, fa, fc, 1, deadline);
        vm.expectRevert(XLaunchQuantumKeys.BadSignature.selector);
        keys.rotate(a, _sign(c, d), c, _sign(c, d), deadline);
        d = _rotateD(wallet, fc, fb, 1, deadline);
        vm.expectRevert(XLaunchQuantumKeys.WrongKey.selector);
        keys.rotate(c, _sign(c, d), b, _sign(b, d), deadline);

        // letting go of the key is the only thing left, and it is slow
        keys.startRelease();
        vm.expectRevert(abi.encodeWithSelector(XLaunchQuantumKeys.AlreadyBound.selector, fa));
        keys.bind(c, deadline, theirs);
        vm.stopPrank();
        assertEq(keys.keyOf(wallet), fa, "still the owner's while the release waits");

        // the real owner says no, from whatever wallet they have left
        _cancel(stranger, wallet, a);
        skip(400 days);
        assertEq(keys.keyOf(wallet), fa);
        assertEq(keys.bindingOf(wallet).endsAt, 0);
    }

    function test_rotate() public {
        _bind(wallet, a);
        uint256 before = vm.getBlockTimestamp();
        skip(100 days);
        deadline = vm.getBlockTimestamp() + 1 hours;
        bytes32 d = _rotateD(wallet, fa, fb, 1, deadline);
        vm.expectEmit(address(keys));
        emit XLaunchQuantumKeys.Bound(wallet, fb, true);
        vm.prank(wallet);
        keys.rotate(a, _sign(a, d), b, _sign(b, d), deadline);

        assertEq(keys.keyOf(wallet), fb);
        XLaunchQuantumKeys.Binding[] memory h = keys.historyOf(wallet);
        assertEq(h.length, 2);
        assertEq(h[0].fingerprint, fa);
        assertEq(h[0].boundAt, before, "the first date stays readable");
        assertEq(h[0].endsAt, before + 100 days);
        assertTrue(h[1].handover);
        assertEq(h[1].boundAt, before + 100 days);
        assertEq(keys.nonces(wallet), 2);
    }

    function test_rotateNeedsAllThree() public {
        bytes32 d = _rotateD(wallet, fa, fb, 0, deadline);
        bytes memory sa = _sign(a, d);
        bytes memory sb = _sign(b, d);
        vm.prank(wallet);
        vm.expectRevert(XLaunchQuantumKeys.NotBound.selector);
        keys.rotate(a, sa, b, sb, deadline);

        _bind(wallet, a);
        d = _rotateD(wallet, fa, fb, 1, deadline);
        sa = _sign(a, d);
        sb = _sign(b, d);
        bytes memory junk = new bytes(3309);
        vm.startPrank(wallet);
        vm.expectRevert(XLaunchQuantumKeys.BadSignature.selector);
        keys.rotate(a, junk, b, sb, deadline);
        vm.expectRevert(XLaunchQuantumKeys.BadSignature.selector);
        keys.rotate(a, sa, b, junk, deadline);
        vm.expectRevert(XLaunchQuantumKeys.BadSignature.selector);
        keys.rotate(a, sb, b, sa, deadline);
        vm.expectRevert(XLaunchQuantumKeys.SameKey.selector);
        keys.rotate(a, sa, a, sa, deadline);
        vm.expectRevert(abi.encodeWithSelector(XLaunchQuantumKeys.Expired.selector, 1));
        keys.rotate(a, sa, b, sb, 1);
        vm.stopPrank();
        // the two keys without the wallet
        vm.prank(stranger);
        vm.expectRevert(XLaunchQuantumKeys.NotBound.selector);
        keys.rotate(a, sa, b, sb, deadline);
        _bind(wallet2, a);
        vm.prank(wallet2);
        vm.expectRevert(XLaunchQuantumKeys.BadSignature.selector);
        keys.rotate(a, sa, b, sb, deadline);

        vm.prank(wallet);
        keys.rotate(a, sa, b, sb, deadline);
        assertEq(keys.keyOf(wallet), fb);
    }

    /// Back and forth between the same two keys: an old signature must not
    /// bring an old key back.
    function test_signaturesWorkOnce() public {
        _bind(wallet, a);
        bytes32 d = _rotateD(wallet, fa, fb, 1, deadline);
        bytes memory sa = _sign(a, d);
        bytes memory sb = _sign(b, d);
        vm.prank(wallet);
        keys.rotate(a, sa, b, sb, deadline);
        d = _rotateD(wallet, fb, fa, 2, deadline);
        vm.prank(wallet);
        keys.rotate(b, _sign(b, d), a, _sign(a, d), deadline);
        assertEq(keys.keyOf(wallet), fa);
        vm.prank(wallet);
        vm.expectRevert(XLaunchQuantumKeys.BadSignature.selector);
        keys.rotate(a, sa, b, sb, deadline);
    }

    function test_releaseOfALostKey() public {
        _bind(wallet, a);
        vm.prank(stranger);
        vm.expectRevert(XLaunchQuantumKeys.NotBound.selector);
        keys.startRelease();

        uint64 endsAt = uint64(vm.getBlockTimestamp() + 30 days);
        vm.expectEmit(address(keys));
        emit XLaunchQuantumKeys.ReleaseStarted(wallet, fa, endsAt);
        vm.prank(wallet);
        keys.startRelease();
        vm.prank(wallet);
        vm.expectRevert(abi.encodeWithSelector(XLaunchQuantumKeys.ReleaseWaiting.selector, endsAt));
        keys.startRelease();

        vm.warp(endsAt - 1);
        assertEq(keys.keyOf(wallet), fa);
        assertEq(keys.bindingOf(wallet).endsAt, endsAt, "everybody can see it coming");
        vm.warp(endsAt);
        assertEq(keys.keyOf(wallet), 0);
        vm.prank(wallet);
        vm.expectRevert(XLaunchQuantumKeys.NotBound.selector);
        keys.startRelease();

        deadline = vm.getBlockTimestamp() + 1 hours;
        // too late for the key to object
        bytes memory sig = _sign(a, _keepD(wallet, fa, 1, deadline));
        vm.expectRevert(XLaunchQuantumKeys.NotBound.selector);
        keys.cancelRelease(wallet, a, deadline, sig);

        _bind(wallet, b);
        XLaunchQuantumKeys.Binding[] memory h = keys.historyOf(wallet);
        assertEq(h.length, 2);
        assertEq(h[0].fingerprint, fa);
        assertEq(h[0].endsAt, endsAt);
        assertFalse(h[1].handover, "the old key never agreed, and it shows");
    }

    function test_whoCanCancelARelease() public {
        _bind(wallet, a);
        bytes memory sig = _sign(a, _keepD(wallet, fa, 1, deadline));
        vm.expectRevert(XLaunchQuantumKeys.NoReleaseWaiting.selector);
        keys.cancelRelease(wallet, a, deadline, sig);
        vm.expectRevert(XLaunchQuantumKeys.NotBound.selector);
        keys.cancelRelease(stranger, a, deadline, sig);

        vm.prank(wallet);
        keys.startRelease();
        bytes memory other = _sign(c, _keepD(wallet, fc, 1, deadline));
        vm.expectRevert(XLaunchQuantumKeys.WrongKey.selector);
        keys.cancelRelease(wallet, c, deadline, other);
        vm.expectRevert(XLaunchQuantumKeys.BadSignature.selector);
        keys.cancelRelease(wallet, a, deadline, other);
        // a signature for something else is not an objection
        other = _sign(a, _bindD(wallet, fa, 1, deadline));
        vm.expectRevert(XLaunchQuantumKeys.BadSignature.selector);
        keys.cancelRelease(wallet, a, deadline, other);
        vm.expectRevert(abi.encodeWithSelector(XLaunchQuantumKeys.Expired.selector, 1));
        keys.cancelRelease(wallet, a, 1, sig);

        vm.expectEmit(address(keys));
        emit XLaunchQuantumKeys.ReleaseCancelled(wallet, fa);
        keys.cancelRelease(wallet, a, deadline, sig);

        // one objection answers one release
        vm.prank(wallet);
        keys.startRelease();
        vm.expectRevert(XLaunchQuantumKeys.BadSignature.selector);
        keys.cancelRelease(wallet, a, deadline, sig);
    }

    function test_rotatingSettlesAWaitingRelease() public {
        _bind(wallet, a);
        vm.prank(wallet);
        keys.startRelease();
        bytes32 d = _rotateD(wallet, fa, fb, 1, deadline);
        vm.prank(wallet);
        keys.rotate(a, _sign(a, d), b, _sign(b, d), deadline);
        skip(60 days);
        assertEq(keys.keyOf(wallet), fb, "the new key must not inherit the old one's release");
        assertEq(keys.bindingOf(wallet).endsAt, 0);
    }

    /// No precompile, no bindings: nothing is accepted on faith.
    function test_nothingIsAcceptedWithoutThePrecompile() public {
        vm.etch(PRECOMPILE, "");
        bytes memory sig = _sign(a, _bindD(wallet, fa, 0, deadline));
        vm.prank(wallet);
        vm.expectRevert(XLaunchQuantumKeys.BadSignature.selector);
        keys.bind(a, deadline, sig);
        sig = _sign(a, _platform(0, fa));
        vm.prank(owner);
        vm.expectRevert(XLaunchQuantumKeys.BadSignature.selector);
        keys.publishPlatformKey(a, sig, 0, "");
    }
}
