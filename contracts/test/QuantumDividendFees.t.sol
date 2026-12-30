// SPDX-License-Identifier: MIT
pragma solidity ^0.8.26;

import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";

import {XLaunchQuantumVault} from "../src/quantum/XLaunchQuantumVault.sol";
import {XLaunchQuantumVaultFactory} from "../src/quantum/XLaunchQuantumVaultFactory.sol";
import {XLaunchCurve} from "../src/tax/XLaunchCurve.sol";
import {XLaunchDividendFactory} from "../src/upgradeable/XLaunchDividendFactory.sol";
import {UpgradeableDividendsBase} from "./UpgradeableDividends.t.sol";

/// Dividend coins: no recipient at launch, so the wallet has to name the vault
/// in a transaction of its own.
///
/// Apart from QuantumFees.t.sol on purpose: whatever is compiled together with
/// the dividend coin is compiled for size, and the ordinary coin would come out
/// as other code than the one that is live.
contract QuantumDividendFeesForkTest is UpgradeableDividendsBase {
    function test_aDividendCoinPaysTheVaultOnceItIsNamed() public {
        XLaunchQuantumVaultFactory vaults = new XLaunchQuantumVaultFactory();
        bytes memory vaultKey = _pk(778);
        (address vault,) = vaults.vaultOf(keccak256(vaultKey));
        (address token, address curve) = _launch(bytes32(uint256(11)), 0);
        vm.prank(trader);
        IERC20(WNVDAX).approve(curve, type(uint256).max);

        // Until then the creator's part goes to the wallet.
        assertEq(dividends.creatorRecipient(token), creator);
        uint256 wallet = IERC20(WNVDAX).balanceOf(creator);
        _buy(curve);
        assertGt(IERC20(WNVDAX).balanceOf(creator), wallet);

        vm.prank(creator);
        dividends.setCreatorRecipient(token, vault);
        wallet = IERC20(WNVDAX).balanceOf(creator);
        _buy(curve);
        uint256 first = IERC20(WNVDAX).balanceOf(vault);
        assertGt(first, 0, "before the vault exists");
        vaults.create(keccak256(vaultKey));
        _buy(curve);
        assertGt(IERC20(WNVDAX).balanceOf(vault), first, "after");
        assertEq(IERC20(WNVDAX).balanceOf(creator), wallet, "nothing more to the wallet");

        // From here on the wallet has no say, and the key does.
        vm.prank(creator);
        vm.expectRevert(XLaunchDividendFactory.NotCreatorOrAdmin.selector);
        dividends.setCreatorRecipient(token, creator);
        _run(
            XLaunchQuantumVault(payable(vault)),
            vaultKey,
            _one(address(dividends), 0, abi.encodeCall(dividends.setCreatorRecipient, (token, trader)))
        );
        assertEq(dividends.creatorRecipient(token), trader);
    }

    function _buy(address curve) internal {
        vm.prank(trader);
        XLaunchCurve(curve).buy(1e18, 0);
    }
}
