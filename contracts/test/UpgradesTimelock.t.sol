// SPDX-License-Identifier: MIT
pragma solidity ^0.8.26;

import {XLaunchQuantumKeys} from "../src/quantum/XLaunchQuantumKeys.sol";
import {Owned} from "../src/upgradeable/LaunchGate.sol";
import {IXLaunchProxy, XLaunchProxy} from "../src/upgradeable/XLaunchProxy.sol";
import {XLaunchUpgrades} from "../src/upgradeable/XLaunchUpgrades.sol";
import {QuantumBase} from "./QuantumBase.t.sol";

contract BoxV1 is Owned {
    uint256 public value;

    error Nope();

    constructor(XLaunchUpgrades u) Owned(u) {}

    function initialize(uint256 v) external initializer {
        value = v;
    }

    function set(uint256 v) external onlyOwner {
        value = v;
    }

    function version() external pure virtual returns (uint256) {
        return 1;
    }

    function fail() external pure {
        revert Nope();
    }

    /// Shares its selector with the proxy's own function.
    function changeAdmin(address) external pure returns (uint256) {
        return 7;
    }
}

contract BoxV2 is BoxV1 {
    uint256 public added;

    constructor(XLaunchUpgrades u) BoxV1(u) {}

    function version() external pure override returns (uint256) {
        return 2;
    }

    function migrate(uint256 v) external {
        if (msg.sender != address(UPGRADES)) revert NotOwner();
        added = v;
    }
}

contract ShortWait {
    uint256 public immutable WAIT;

    constructor(uint256 wait) {
        WAIT = wait;
    }
}

/// Who can replace code, with what, and when.
contract UpgradesTimelockTest is QuantumBase {
    bytes32 constant ADMIN_SLOT = 0xb53127684a568b3173ae13b9f8a6016e243e63b6e8ee1178d6a717850b5d6103;
    bytes32 constant CODE_SLOT = 0x360894a13ba1a3210667c828492db98dca3e2076cc3735a920a3ca505d382bbc;

    XLaunchQuantumKeys keys;
    XLaunchUpgrades upgrades;
    BoxV1 box;
    BoxV2 next;

    address owner = makeAddr("multisig");
    address stranger = makeAddr("stranger");
    bytes pk;
    bytes32 key;
    uint256 t0 = 1_798_400_000;
    uint256 until = type(uint256).max;

    function setUp() public {
        vm.warp(t0);
        vm.roll(80_000_000);
        _installVerifier();
        keys = new XLaunchQuantumKeys(owner);
        pk = _pk(1);
        key = _publish(pk, "");
        upgrades = new XLaunchUpgrades(owner, keys);
        box = BoxV1(
            payable(
                address(
                    new XLaunchProxy(
                        address(new BoxV1(upgrades)),
                        address(upgrades),
                        abi.encodeCall(BoxV1.initialize, (41))
                    )
                )
            )
        );
        next = new BoxV2(upgrades);
    }

    function _publish(bytes memory k, bytes memory from) internal returns (bytes32 f) {
        f = keccak256(k);
        bytes32 d = keys.platformKeyDigest(keys.platformKeyCount(), f);
        vm.prank(owner);
        keys.publishPlatformKey(k, _sign(k, d), 0, from.length == 0 ? bytes("") : _sign(from, d));
    }

    function _propose(address target, bytes memory data) internal {
        bytes memory sig = _sign(pk, upgrades.proposalDigest(address(box), target, false, data, until));
        vm.prank(owner);
        upgrades.propose(address(box), target, data, key, until, sig);
    }

    function _slot(bytes32 slot) internal view returns (address) {
        return address(uint160(uint256(vm.load(address(box), slot))));
    }

    // ---------------------------------------------------------------- the way it goes

    function test_anUpgradeKeepsEverythingAndWaitsTwoDays() public {
        vm.prank(owner);
        box.set(42);
        bytes memory data = abi.encodeCall(BoxV2.migrate, (9));
        _propose(address(next), data);

        XLaunchUpgrades.Proposal memory p = upgrades.proposalOf(address(box));
        assertEq(p.target, address(next));
        assertTrue(p.signed);
        assertEq(p.readyAt, t0 + 48 hours);
        assertEq(p.expiresAt, t0 + 48 hours + 7 days);

        vm.startPrank(owner);
        vm.warp(t0 + 48 hours - 1);
        vm.expectRevert(abi.encodeWithSelector(XLaunchUpgrades.TooEarly.selector, t0 + 48 hours));
        upgrades.execute(address(box), data);
        assertEq(box.version(), 1);

        vm.warp(t0 + 48 hours);
        upgrades.execute(address(box), data);
        assertEq(box.version(), 2);
        assertEq(box.value(), 42, "the settings stay");
        assertEq(BoxV2(address(box)).added(), 9);
        assertEq(_slot(CODE_SLOT), address(next));

        // spent
        vm.expectRevert(XLaunchUpgrades.NothingProposed.selector);
        upgrades.execute(address(box), data);
        vm.stopPrank();
    }

    function test_theDigestIsAsPublished() public view {
        bytes memory data = hex"1234";
        assertEq(
            upgrades.proposalDigest(address(box), address(next), false, data, until),
            keccak256(
                abi.encode(
                    keccak256(
                        "XLaunchUpgrades.Proposal(uint256 chainId,address upgrades,uint256 nonce,address proxy,address target,bool admin,bytes32 codeHash,bytes32 dataHash,uint256 deadline)"
                    ),
                    block.chainid,
                    address(upgrades),
                    uint256(0),
                    address(box),
                    address(next),
                    false,
                    address(next).codehash,
                    keccak256(data),
                    until
                )
            )
        );
    }

    function test_withoutTheSignatureItTakesTwoWeeks() public {
        vm.prank(owner);
        upgrades.propose(address(box), address(next), "", 0, until, "");
        assertFalse(upgrades.proposalOf(address(box)).signed);
        vm.startPrank(owner);
        vm.warp(t0 + 14 days - 1);
        vm.expectRevert(abi.encodeWithSelector(XLaunchUpgrades.TooEarly.selector, t0 + 14 days));
        upgrades.execute(address(box), "");
        vm.warp(t0 + 14 days);
        upgrades.execute(address(box), "");
        assertEq(box.version(), 2);
    }

    function test_itLapses() public {
        _propose(address(next), "");
        vm.startPrank(owner);
        vm.warp(t0 + 48 hours + 7 days + 1);
        vm.expectRevert(
            abi.encodeWithSelector(XLaunchUpgrades.Lapsed.selector, t0 + 48 hours + 7 days)
        );
        upgrades.execute(address(box), "");
    }

    function test_itCanBeCancelledOrReplaced() public {
        _propose(address(next), "");
        vm.prank(owner);
        upgrades.cancel(address(box));
        vm.warp(t0 + 3 days);
        vm.startPrank(owner);
        vm.expectRevert(XLaunchUpgrades.NothingProposed.selector);
        upgrades.execute(address(box), "");
        vm.expectRevert(XLaunchUpgrades.NothingProposed.selector);
        upgrades.cancel(address(box));
        vm.stopPrank();

        _propose(address(next), "");
        vm.warp(t0 + 4 days);
        BoxV2 other = new BoxV2(upgrades);
        _propose(address(other), "");
        assertEq(upgrades.proposalOf(address(box)).readyAt, t0 + 6 days, "the wait starts anew");
        vm.warp(t0 + 5 days);
        vm.prank(owner);
        vm.expectRevert(abi.encodeWithSelector(XLaunchUpgrades.TooEarly.selector, t0 + 6 days));
        upgrades.execute(address(box), "");
    }

    // ------------------------------------------------------------- who it does not go for

    function test_strangersCannotDoAnything() public {
        bytes memory sig = _sign(pk, upgrades.proposalDigest(address(box), address(next), false, "", until));
        vm.startPrank(stranger);
        vm.expectRevert(XLaunchUpgrades.NotOwner.selector);
        upgrades.propose(address(box), address(next), "", key, until, sig);
        vm.expectRevert(XLaunchUpgrades.NotOwner.selector);
        upgrades.proposeAdmin(address(box), address(next), key, until, sig);
        vm.expectRevert(XLaunchUpgrades.NotOwner.selector);
        upgrades.execute(address(box), "");
        vm.expectRevert(XLaunchUpgrades.NotOwner.selector);
        upgrades.cancel(address(box));
        vm.expectRevert(XLaunchUpgrades.NotOwner.selector);
        upgrades.transferOwnership(stranger);
        vm.expectRevert(XLaunchUpgrades.NotPendingOwner.selector);
        upgrades.acceptOwnership();
        vm.expectRevert(Owned.NotOwner.selector);
        box.set(1);
        vm.expectRevert();
        IXLaunchProxy(address(box)).upgradeToAndCall(address(next), "");
        vm.stopPrank();

        // nor can the owner go around the wait
        vm.prank(owner);
        vm.expectRevert();
        IXLaunchProxy(address(box)).upgradeToAndCall(address(next), "");
        assertEq(box.version(), 1);
    }

    function test_theSignatureIsForThisProposalOnly() public {
        bytes memory sig = _sign(pk, upgrades.proposalDigest(address(box), address(next), false, "", until));
        BoxV2 other = new BoxV2(upgrades);
        vm.startPrank(owner);
        vm.expectRevert(XLaunchUpgrades.BadSignature.selector); // other code
        upgrades.propose(address(box), address(other), "", key, until, sig);
        vm.expectRevert(XLaunchUpgrades.BadSignature.selector); // another call after it
        upgrades.propose(address(box), address(next), hex"01", key, until, sig);
        vm.expectRevert(XLaunchUpgrades.BadSignature.selector); // another kind of change
        upgrades.proposeAdmin(address(box), address(upgrades), key, until, sig);
        vm.expectRevert(XLaunchUpgrades.BadSignature.selector); // a longer life
        upgrades.propose(address(box), address(next), "", key, until - 1, sig);
        vm.expectRevert(XLaunchUpgrades.BadSignature.selector); // another contract
        upgrades.propose(address(other), address(next), "", key, until, sig);
        vm.expectRevert(XLaunchUpgrades.BadSignature.selector); // garbage is not "unsigned"
        upgrades.propose(address(box), address(next), "", key, until, hex"01");
        upgrades.propose(address(box), address(next), "", key, until, sig);
        vm.expectRevert(XLaunchUpgrades.BadSignature.selector); // the same one twice
        upgrades.propose(address(box), address(next), "", key, until, sig);
    }

    function test_onlyWhatWasProposedRuns() public {
        _propose(address(next), hex"");
        vm.warp(t0 + 48 hours);
        vm.startPrank(owner);
        vm.expectRevert(XLaunchUpgrades.NotWhatWasProposed.selector);
        upgrades.execute(address(box), abi.encodeCall(BoxV2.migrate, (9)));
        vm.etch(address(next), address(box).code); // the code there is no longer the same
        vm.expectRevert(XLaunchUpgrades.NotWhatWasProposed.selector);
        upgrades.execute(address(box), "");
    }

    /// Somebody took the multisig but not the platform's quantum key.
    function test_aStolenMultisigGetsNoShortCut() public {
        bytes memory theirs = _pk(66);
        bytes32 f = _publish(theirs, ""); // no key before it vouches for it
        bytes memory sig = _sign(theirs, upgrades.proposalDigest(address(box), address(next), false, "", until));
        vm.prank(owner);
        vm.expectRevert(XLaunchUpgrades.BadSignature.selector);
        upgrades.propose(address(box), address(next), "", f, until, sig);

        // it cannot vouch for a second key either, to skip the wait
        bytes memory second = _pk(67);
        bytes32 d = keys.platformKeyDigest(2, keccak256(second));
        vm.prank(owner);
        vm.expectRevert(XLaunchQuantumKeys.NothingToHandOver.selector);
        keys.publishPlatformKey(second, _sign(second, d), 1, _sign(theirs, d));

        // a week of blocks is not enough, it has to be a week by the clock too
        vm.roll(block.number + keys.UNVOUCHED_WAIT_BLOCKS());
        vm.prank(owner);
        vm.expectRevert(XLaunchUpgrades.BadSignature.selector);
        upgrades.propose(address(box), address(next), "", f, until, sig);
        vm.warp(t0 + 7 days);
        vm.prank(owner);
        upgrades.propose(address(box), address(next), "", f, until, sig);
        assertEq(upgrades.proposalOf(address(box)).readyAt, t0 + 9 days);
    }

    function test_aSignatureRunsOut() public {
        until = t0 + 1 days;
        bytes memory sig = _sign(pk, upgrades.proposalDigest(address(box), address(next), false, "", until));
        vm.startPrank(owner);
        vm.warp(until + 1);
        vm.expectRevert(abi.encodeWithSelector(XLaunchUpgrades.SignatureExpired.selector, until));
        upgrades.propose(address(box), address(next), "", key, until, sig);
        vm.warp(until);
        upgrades.propose(address(box), address(next), "", key, until, sig);
        // the deadline is about signatures: without one it is not looked at
        upgrades.propose(address(box), address(next), "", 0, 0, "");
        assertFalse(upgrades.proposalOf(address(box)).signed);
    }

    /// With a bare multisig as the admin there would be no wait any more.
    function test_theNewAdminHasToWaitAsWell() public {
        address[4] memory wrong = [
            0x06F516dad0bc247E35F23b08E39B92C847E5c56B, // stands in for a Safe
            address(next),
            address(new ShortWait(48 hours - 1)),
            address(keys)
        ];
        vm.etch(wrong[0], hex"00"); // answers everything with nothing, like a Safe's fallback
        vm.startPrank(owner);
        for (uint256 i; i < wrong.length; ++i) {
            vm.expectRevert(
                abi.encodeWithSelector(XLaunchUpgrades.NotAnUpgradesContract.selector, wrong[i])
            );
            upgrades.proposeAdmin(address(box), wrong[i], 0, until, "");
        }
        upgrades.proposeAdmin(address(box), address(new ShortWait(48 hours)), 0, until, "");
    }

    function test_aRevokedKeyProposesNothing() public {
        bytes memory sig = _sign(pk, upgrades.proposalDigest(address(box), address(next), false, "", until));
        vm.startPrank(owner);
        keys.revokePlatformKey(0);
        vm.expectRevert(XLaunchUpgrades.BadSignature.selector);
        upgrades.propose(address(box), address(next), "", key, until, sig);
    }

    function test_onlyContractsAreProposed() public {
        vm.startPrank(owner);
        vm.expectRevert(abi.encodeWithSelector(XLaunchUpgrades.NoCode.selector, stranger));
        upgrades.propose(address(box), stranger, "", 0, until, "");
        vm.expectRevert(abi.encodeWithSelector(XLaunchUpgrades.NoCode.selector, stranger));
        upgrades.propose(stranger, address(next), "", 0, until, "");
        vm.expectRevert(abi.encodeWithSelector(XLaunchUpgrades.NoCode.selector, stranger));
        upgrades.proposeAdmin(address(box), stranger, 0, until, "");
    }

    // ------------------------------------------------------------------ the rest

    function test_theWayOutToAnotherAdmin() public {
        XLaunchUpgrades later = new XLaunchUpgrades(owner, keys);
        bytes memory sig = _sign(pk, upgrades.proposalDigest(address(box), address(later), true, "", until));
        vm.startPrank(owner);
        upgrades.proposeAdmin(address(box), address(later), key, until, sig);
        vm.warp(t0 + 48 hours);
        upgrades.execute(address(box), "");
        assertEq(_slot(ADMIN_SLOT), address(later));
        assertEq(box.version(), 1, "same code");

        upgrades.propose(address(box), address(next), "", 0, until, "");
        vm.warp(t0 + 17 days);
        vm.expectRevert(); // the old admin has no say any more
        upgrades.execute(address(box), "");
        later.propose(address(box), address(next), "", 0, until, "");
        vm.warp(t0 + 32 days);
        later.execute(address(box), "");
        assertEq(box.version(), 2);
    }

    function test_handingOverMovesEverythingAtOnce() public {
        address heir = makeAddr("heir");
        vm.prank(owner);
        upgrades.transferOwnership(heir);
        assertEq(box.owner(), owner, "not before it is accepted");
        vm.prank(heir);
        upgrades.acceptOwnership();
        assertEq(box.owner(), heir);
        vm.prank(heir);
        box.set(5);
        vm.prank(owner);
        vm.expectRevert(Owned.NotOwner.selector);
        box.set(6);
        assertEq(box.value(), 5);
    }

    function test_aProxyIsSetUpOnceAndTheCodeNever() public {
        vm.expectRevert(Owned.AlreadyInitialized.selector);
        box.initialize(1);
        vm.expectRevert(Owned.AlreadyInitialized.selector);
        next.initialize(1);
    }

    function test_theProxyIsTransparent() public {
        vm.expectRevert(BoxV1.Nope.selector);
        box.fail();
        assertEq(box.changeAdmin(stranger), 7, "a shared selector reaches the code behind");
        assertEq(_slot(ADMIN_SLOT), address(upgrades));

        vm.deal(stranger, 1 ether);
        vm.prank(stranger);
        (bool ok,) = address(box).call{value: 1}("");
        assertFalse(ok, "a wallet's stray coins are sent back");

        vm.expectRevert(abi.encodeWithSelector(XLaunchProxy.NoCode.selector, stranger));
        new XLaunchProxy(stranger, address(upgrades), "");
        vm.expectRevert(XLaunchProxy.NoAdmin.selector);
        new XLaunchProxy(address(next), stranger, "");
    }

    function test_aFailedSetupStopsTheUpgrade() public {
        bytes memory data = abi.encodeCall(BoxV1.fail, ());
        _propose(address(next), data);
        vm.warp(t0 + 48 hours);
        vm.prank(owner);
        vm.expectRevert(BoxV1.Nope.selector);
        upgrades.execute(address(box), data);
        assertEq(box.version(), 1);
    }
}
