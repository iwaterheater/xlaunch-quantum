// SPDX-License-Identifier: MIT
pragma solidity ^0.8.26;

import {XLaunchQuantumKeys} from "../src/quantum/XLaunchQuantumKeys.sol";
import {XLaunchUpgrades} from "../src/upgradeable/XLaunchUpgrades.sol";
import {QuantumBase} from "./QuantumBase.t.sol";

abstract contract UpgradeableForkBase is QuantumBase {
    address constant WOKB = 0xe538905cf8410324e03A5A23C1c177a474D59b2b;
    address constant WNVDAX = 0xa8ddb5Cd96b5222AFe198316E9A57CAA642850D5;

    XLaunchQuantumKeys keys;
    address owner = makeAddr("multisig");
    address creator = makeAddr("creator");
    address trader = makeAddr("trader");
    bytes pk;
    bytes32 key;

    function _upgrades() internal view virtual returns (XLaunchUpgrades);

    function _start() internal {
        vm.createSelectFork("https://xlayerrpc.okx.com");
        _installVerifier();
        keys = new XLaunchQuantumKeys(owner);
        pk = _pk(1);
        key = keccak256(pk);
        bytes memory sig = _sign(pk, keys.platformKeyDigest(0, key));
        vm.prank(owner);
        keys.publishPlatformKey(pk, sig, 0, "");
        vm.deal(creator, 100 ether);
        vm.deal(trader, 100 ether);
    }

    function _upgrade(address proxy, address code) internal {
        uint256 until = vm.getBlockTimestamp() + 1 days;
        bytes memory sig = _sign(pk, _upgrades().proposalDigest(proxy, code, false, "", until));
        vm.prank(owner);
        _upgrades().propose(proxy, code, "", key, until, sig);
        vm.warp(vm.getBlockTimestamp() + 48 hours);
        vm.prank(owner);
        _upgrades().execute(proxy, "");
    }
}
