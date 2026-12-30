// SPDX-License-Identifier: MIT
pragma solidity ^0.8.26;

import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";

import {DeployUpgradeableDividends, DividendStack} from "../script/DeployUpgradeableDividends.s.sol";
import {XLaunchCurve} from "../src/tax/XLaunchCurve.sol";
import {XLaunchTaxToken} from "../src/tax/XLaunchTaxToken.sol";
import {XLaunchTaxTokenDeployer} from "../src/tax/XLaunchTaxTokenDeployer.sol";
import {LaunchGate, LaunchPermit} from "../src/upgradeable/LaunchGate.sol";
import {XLaunchDividendFactory} from "../src/upgradeable/XLaunchDividendFactory.sol";
import {XLaunchUpgrades} from "../src/upgradeable/XLaunchUpgrades.sol";
import {UpgradeableForkBase} from "./UpgradeableBase.t.sol";

contract DividendFactoryNext is XLaunchDividendFactory {
    uint256 public added;

    constructor(XLaunchDividendFactory old)
        XLaunchDividendFactory(
            old.UPGRADES(), old.TOKEN_DEPLOYER(), old.V2_FACTORY(), old.V2_ROUTER(), old.PROTOCOL_TREASURY()
        )
    {}

    function setAdded(uint256 v) external onlyOwner {
        added = v;
    }
}

/// The new dividend contracts on a fork of mainnet, with everything needed to launch.
abstract contract UpgradeableDividendsBase is UpgradeableForkBase, DividendStack {
    XLaunchUpgrades upgrades;
    XLaunchDividendFactory dividends;
    XLaunchTaxTokenDeployer coins;
    uint256 deadline;
    uint256 config;

    function setUp() public {
        _start();
        upgrades = new XLaunchUpgrades(owner, keys);
        (dividends, coins) = _deployDividends(address(this), upgrades);
        deadline = vm.getBlockTimestamp() + 30 minutes;
        while (dividends.getLaunchConfig(config).pairToken != WNVDAX) ++config;
        deal(WNVDAX, creator, 100e18);
        deal(WNVDAX, trader, 100_000e18);
    }

    function _upgrades() internal view override returns (XLaunchUpgrades) {
        return upgrades;
    }

    function _params() internal pure returns (XLaunchDividendFactory.LaunchParams memory) {
        return XLaunchDividendFactory.LaunchParams(
            "Dividend Cat", "DCAT", "ipfs://cat", 300, 300, 8000, 1500, 500, 1_000e18, 100_000e18
        );
    }

    function _permit(address who, bytes32 salt, XLaunchDividendFactory.LaunchParams memory p)
        internal
        view
        returns (LaunchPermit memory)
    {
        address token = dividends.TOKEN_DEPLOYER().predict(keccak256(abi.encode(who, salt)));
        return LaunchPermit(
            key, deadline, _sign(pk, dividends.permitDigest(token, who, p, config, deadline))
        );
    }

    function _launch(bytes32 salt, uint256 buy) internal returns (address token, address curve) {
        LaunchPermit memory permit = _permit(creator, salt, _params());
        uint256 fee = dividends.launchFee();
        vm.startPrank(creator);
        IERC20(WNVDAX).approve(address(dividends), buy);
        (token, curve) =
            dividends.launchToken{value: fee}(_params(), config, salt, buy, 0, permit);
        vm.stopPrank();
    }
}

contract UpgradeableDividendsForkTest is UpgradeableDividendsBase {
    function test_everySettingIsCopied() public view {
        assertEq(dividends.launchConfigCount(), OLD_DIVIDEND_FACTORY.launchConfigCount());
        for (uint256 i; i < dividends.launchConfigCount(); ++i) {
            assertEq(
                abi.encode(dividends.getLaunchConfig(i)),
                abi.encode(OLD_DIVIDEND_FACTORY.getLaunchConfig(i))
            );
        }
        assertEq(dividends.launchFee(), OLD_DIVIDEND_FACTORY.launchFee());
        assertEq(dividends.protocolFeeBps(), OLD_DIVIDEND_FACTORY.protocolFeeBps());
        assertEq(dividends.curveRouter(), OLD_DIVIDEND_FACTORY.curveRouter());
        assertEq(dividends.PROTOCOL_TREASURY(), 0xbC945eb889639Cc4eDd83eB7F2e4cDA7E86ceAFb);
        assertTrue(dividends.launchEnabled());
        assertEq(dividends.owner(), owner);
        assertEq(
            coins.INIT_CODE_HASH(), OLD_DIVIDEND_FACTORY.TOKEN_DEPLOYER().INIT_CODE_HASH()
        );
    }

    /// A coin launched before a change of code graduates after it.
    function test_launchUpgradeGraduate() public {
        (address token, address curve) = _launch(bytes32(uint256(1)), 1e18);
        assertGt(IERC20(token).balanceOf(creator), 0, "the first buy");
        assertEq(XLaunchTaxToken(token).factory(), address(dividends));

        _upgrade(address(dividends), address(new DividendFactoryNext(dividends)));
        vm.prank(owner);
        DividendFactoryNext(address(dividends)).setAdded(5);
        assertEq(dividends.getLaunchedToken(token).curve, curve);
        assertEq(dividends.launchConfigCount(), OLD_DIVIDEND_FACTORY.launchConfigCount());

        vm.startPrank(trader);
        IERC20(WNVDAX).approve(curve, type(uint256).max);
        XLaunchCurve(curve).buy(50_000e18, 0);
        vm.stopPrank();
        if (!XLaunchCurve(curve).graduated()) XLaunchCurve(curve).graduate();
        assertTrue(XLaunchCurve(curve).graduated());
        assertTrue(dividends.getLaunchedToken(token).pair != address(0), "reported to the proxy");

        // the creator can still point their share elsewhere, and so can the owner
        vm.prank(creator);
        dividends.setCreatorRecipient(token, trader);
        assertEq(dividends.creatorRecipient(token), trader);
        vm.prank(owner);
        dividends.setCreatorRecipient(token, creator);
        assertEq(dividends.creatorRecipient(token), creator);

        deadline = vm.getBlockTimestamp() + 30 minutes;
        _launch(bytes32(uint256(2)), 0);
    }

    function test_theDigestIsAsPublished() public view {
        XLaunchDividendFactory.LaunchParams memory p = _params();
        assertEq(
            dividends.permitDigest(address(5), creator, p, config, 77),
            keccak256(
                abi.encode(
                    keccak256(
                        "XLaunchDividendFactory.LaunchPermit(uint256 chainId,address factory,address token,address creator,address pairToken,uint256 configId,bytes32 paramsHash,uint256 deadline)"
                    ),
                    uint256(196),
                    address(dividends),
                    address(5),
                    creator,
                    WNVDAX,
                    config,
                    keccak256(abi.encode(p)),
                    uint256(77)
                )
            )
        );
    }

    function _refused(address who, bytes32 salt, XLaunchDividendFactory.LaunchParams memory p, LaunchPermit memory permit)
        internal
    {
        vm.prank(who);
        vm.expectRevert(LaunchGate.PermitRefused.selector);
        dividends.launchToken(p, config, salt, 0, 0, permit);
    }

    function test_noLaunchWithoutOurSignature() public {
        bytes32 salt = bytes32(uint256(3));
        XLaunchDividendFactory.LaunchParams memory p = _params();
        LaunchPermit memory good = _permit(creator, salt, p);
        _refused(creator, salt, p, LaunchPermit(0, deadline, ""));
        _refused(creator, salt, p, LaunchPermit(key, deadline, new bytes(3309)));
        _refused(trader, salt, p, good);
        _refused(creator, bytes32(uint256(4)), p, good);
        p.name = "Dividend Dog";
        _refused(creator, salt, p, good);
        p = _params();
        p.buyTaxBps = 500;
        _refused(creator, salt, p, good);
        p = _params();
        (p.dividendBps, p.creatorBps) = (0, 9500); // the split people were shown
        _refused(creator, salt, p, good);

        vm.warp(deadline + 1);
        vm.prank(creator);
        vm.expectRevert(abi.encodeWithSelector(LaunchGate.PermitExpired.selector, deadline));
        dividends.launchToken(_params(), config, salt, 0, 0, good);

        vm.warp(deadline);
        vm.startPrank(creator);
        dividends.launchToken(_params(), config, salt, 0, 0, good);
        vm.expectRevert();
        dividends.launchToken(_params(), config, salt, 0, 0, good);
    }

    function test_theScriptRefusesAnotherContractsAddress() public {
        DeployUpgradeableDividends script = new DeployUpgradeableDividends();
        address[3] memory wrong = [address(dividends), address(keys), address(coins)];
        for (uint256 i; i < wrong.length; ++i) {
            vm.setEnv("UPGRADES", vm.toString(wrong[i]));
            vm.expectRevert();
            script.run();
        }
        vm.setEnv("UPGRADES", vm.toString(address(upgrades)));
        script.run();
    }

    function test_theLaunchFeeHasACeiling() public {
        uint256 most = dividends.MAX_LAUNCH_FEE();
        vm.startPrank(owner);
        dividends.setLaunchFee(most);
        vm.expectRevert(
            abi.encodeWithSelector(XLaunchDividendFactory.LaunchFeeTooHigh.selector, most + 1)
        );
        dividends.setLaunchFee(most + 1);
    }
}
