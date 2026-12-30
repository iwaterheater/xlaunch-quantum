// SPDX-License-Identifier: MIT
pragma solidity ^0.8.26;

import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";

import {XLaunchQuantumVault} from "../src/quantum/XLaunchQuantumVault.sol";
import {XLaunchQuantumVaultFactory} from "../src/quantum/XLaunchQuantumVaultFactory.sol";
import {Owned, LaunchPermit} from "../src/upgradeable/LaunchGate.sol";
import {XLaunchPoolFactory} from "../src/upgradeable/XLaunchPoolFactory.sol";
import {ISwapRouter02Minimal} from "../src/v3/interfaces/IUniswapV3.sol";
import {UpgradeablePoolsBase} from "./UpgradeablePools.t.sol";

/**
 * Quantum Launch: a coin launched with a vault as the recipient of the creator's
 * fees, named by its address before the vault exists. On a fork of mainnet, with
 * the contracts launches go through.
 */
contract QuantumFeesForkTest is UpgradeablePoolsBase {
    XLaunchQuantumVaultFactory vaults;
    bytes vaultKey = _pk(777);
    address vault;

    /// Pair 0 is OKB, pair 1 a tokenized share.
    function _launchForVault(uint256 config) internal returns (address token, uint256 id) {
        vaults = new XLaunchQuantumVaultFactory();
        (vault,) = vaults.vaultOf(keccak256(vaultKey));
        XLaunchPoolFactory.TokenParams memory p = _params();
        p.rewardRecipient = vault;
        bytes32 salt = keccak256("vault");
        LaunchPermit memory permit = _permit(creator, salt, p, config);
        vm.prank(creator);
        (token,, id) = s.pools.launchToken(p, config, 0, salt, 0, 0, permit);
        assertEq(s.locker.rewardRecipient(id), vault);
    }

    function _trade(address pair, address token, uint256 amount) internal {
        vm.roll(vm.getBlockNumber() + 400);
        deal(pair, trader, amount);
        ISwapRouter02Minimal router = s.pools.getDexConfig(0).swapRouter;
        vm.startPrank(trader);
        IERC20(pair).approve(address(router), amount);
        router.exactInputSingle(
            ISwapRouter02Minimal.ExactInputSingleParams(pair, token, 10000, trader, amount, 0, 0)
        );
        vm.stopPrank();
    }

    /// The creator's part of the 1% fee.
    function _share(uint256 traded) internal view returns (uint256) {
        return traded / 100 * uint256(s.locker.defaultCreatorShareBps()) / 10_000;
    }

    /// Anybody may collect, with any gas. Either the vault gets its whole share
    /// or nothing happens: it must never slip to the platform.
    function _collectWithAnyGas(uint256 id, address asset, uint256 want) internal {
        uint256 had = _held(asset);
        uint256 paid;
        uint256 refused;
        for (uint256 g = 60_000; g < 900_000; g += 7_000) {
            uint256 snap = vm.snapshotState();
            vm.cool(vault);
            vm.cool(vaults.VAULT());
            try s.locker.collect{gas: g}(id) {
                ++paid;
                assertApproxEqAbs(_held(asset) - had, want, 2, "the share went elsewhere");
            } catch {
                ++refused;
                assertEq(_held(asset), had);
            }
            vm.revertToState(snap);
        }
        assertGt(paid, 0, "never paid");
        assertGt(refused, 0, "the sweep starts too high");
    }

    function _held(address asset) internal view returns (uint256) {
        return asset == address(0) ? vault.balance : IERC20(asset).balanceOf(vault);
    }

    function test_okbFeesGoToAVaultThatDoesNotExistYet() public {
        (address token, uint256 id) = _launchForVault(0);
        _trade(WOKB, token, 1 ether);
        assertEq(vault.code.length, 0);
        _collectWithAnyGas(id, address(0), _share(1 ether));
        uint256 before = creator.balance;
        s.locker.collect(id);
        assertApproxEqAbs(vault.balance, _share(1 ether), 2);
        assertEq(creator.balance, before, "nothing to the wallet");

        // the first withdrawal creates the vault
        address to = makeAddr("to");
        uint256 all = vault.balance;
        XLaunchQuantumVault.Call[] memory calls = _one(to, all, "");
        uint256 until = vm.getBlockTimestamp();
        bytes memory sig = _sign(vaultKey, _executeDigest(vault, calls, 0, until));
        vaults.createAndExecute(calls, until, vaultKey, sig);
        assertEq(to.balance, all);
    }

    function test_okbFeesGoToAVaultThatExists() public {
        (address token, uint256 id) = _launchForVault(0);
        vaults.create(keccak256(vaultKey));
        _trade(WOKB, token, 1 ether);
        _collectWithAnyGas(id, address(0), _share(1 ether));
        s.locker.collect(id);
        assertApproxEqAbs(vault.balance, _share(1 ether), 2);
    }

    function test_shareFeesGoToTheVault() public {
        (address token, uint256 id) = _launchForVault(1);
        assertEq(s.pools.getLaunchConfig(1).pairToken, WNVDAX);
        _trade(WNVDAX, token, 2e18);
        uint256 want = _share(2e18);
        _collectWithAnyGas(id, WNVDAX, want);
        vaults.create(keccak256(vaultKey));
        _collectWithAnyGas(id, WNVDAX, want);
        s.locker.collect(id);

        address to = makeAddr("to");
        uint256 all = IERC20(WNVDAX).balanceOf(vault);
        assertApproxEqAbs(all, want, 2);
        _run(
            XLaunchQuantumVault(payable(vault)),
            vaultKey,
            _one(WNVDAX, 0, abi.encodeCall(IERC20.transfer, (to, all)))
        );
        assertEq(IERC20(WNVDAX).balanceOf(to), all);
    }

    /// A stolen creator wallet can take neither the fees nor their direction.
    function test_theCreatorsWalletHasNoSay() public {
        (address token, uint256 id) = _launchForVault(0);
        _trade(WOKB, token, 1 ether);
        vm.expectRevert(Owned.NotOwner.selector);
        vm.prank(creator);
        s.locker.setRewardRecipient(id, creator);
        vm.prank(creator);
        s.locker.collect(id);
        assertApproxEqAbs(vault.balance, _share(1 ether), 2);
    }

    /// What the site has to say openly: the platform's multisig can still
    /// redirect fees nobody has collected yet. What the vault holds is beyond it.
    function test_theMultisigCanOnlyRedirectWhatIsNotCollected() public {
        (address token, uint256 id) = _launchForVault(0);
        _trade(WOKB, token, 1 ether);
        s.locker.collect(id);
        uint256 kept = vault.balance;

        _trade(WOKB, token, 1 ether);
        address other = makeAddr("other");
        vm.prank(owner);
        s.locker.setRewardRecipient(id, other);
        s.locker.collect(id);
        assertApproxEqAbs(other.balance, _share(1 ether), 2);
        assertEq(vault.balance, kept);
    }
}
