// SPDX-License-Identifier: MIT
pragma solidity ^0.8.26;

import {Script, console2} from "forge-std/Script.sol";
import {CommonBase} from "forge-std/Base.sol";

import {XLaunchTaxTokenDeployer} from "../src/tax/XLaunchTaxTokenDeployer.sol";
import {XLaunchDividendFactory} from "../src/upgradeable/XLaunchDividendFactory.sol";
import {XLaunchProxy} from "../src/upgradeable/XLaunchProxy.sol";
import {XLaunchUpgrades} from "../src/upgradeable/XLaunchUpgrades.sol";

/// @dev The deployment itself, apart from the script so the tests run on
///      exactly what gets deployed.
abstract contract DividendStack is CommonBase {
    /// The factory open today. Its settings are copied from the chain.
    XLaunchDividendFactory constant OLD_DIVIDEND_FACTORY =
        XLaunchDividendFactory(0x7Ad1301917e17e2A64B7A6c5b2D7D0f7F7c2f5A6);
    /// Where the platform's income goes: the same wallet as in
    /// DeployUpgradeablePools.s.sol. Not the old factories' one.
    address constant TREASURY = 0xbC945eb889639Cc4eDd83eB7F2e4cDA7E86ceAFb;

    /// @param deployer Who the contracts are created by: the factory and the
    ///                 coin deployer name each other, see PoolStack.
    function _deployDividends(address deployer, XLaunchUpgrades upgrades)
        internal
        returns (XLaunchDividendFactory dividends, XLaunchTaxTokenDeployer coins)
    {
        address dividendsAt = vm.computeCreateAddress(deployer, vm.getNonce(deployer) + 2);
        coins = new XLaunchTaxTokenDeployer(dividendsAt); // nonce
        require(
            coins.INIT_CODE_HASH() == OLD_DIVIDEND_FACTORY.TOKEN_DEPLOYER().INIT_CODE_HASH(),
            "the coin compiled to other code than the one on chain"
        );
        XLaunchDividendFactory code = new XLaunchDividendFactory( // + 1
            upgrades,
            coins,
            OLD_DIVIDEND_FACTORY.V2_FACTORY(),
            OLD_DIVIDEND_FACTORY.V2_ROUTER(),
            TREASURY
        );
        dividends = XLaunchDividendFactory(
            address(
                new XLaunchProxy( // + 2
                    address(code),
                    address(upgrades),
                    abi.encodeCall(
                        XLaunchDividendFactory.initialize,
                        (
                            OLD_DIVIDEND_FACTORY.launchFee(),
                            OLD_DIVIDEND_FACTORY.protocolFeeBps(),
                            OLD_DIVIDEND_FACTORY.curveRouter(),
                            _dividendConfigs()
                        )
                    )
                )
            )
        );
        require(address(dividends) == dividendsAt, "another transaction got in between: run again");
    }

    function _dividendConfigs()
        private
        view
        returns (XLaunchDividendFactory.LaunchConfig[] memory out)
    {
        out = new XLaunchDividendFactory.LaunchConfig[](OLD_DIVIDEND_FACTORY.launchConfigCount());
        for (uint256 i; i < out.length; ++i) {
            out[i] = OLD_DIVIDEND_FACTORY.getLaunchConfig(i);
        }
    }
}

/// @title The upgradeable dividend factory, behind the same multisig.
///
/// @notice Run DeployUpgradeablePools.s.sol first: it prints UPGRADES, the
///         contract that owns both factories.
///
///         Dry run, spends nothing:
///           UPGRADES=0x... forge script script/DeployUpgradeableDividends.s.sol \
///             --rpc-url xlayer --sender <addr>
///         For real, YOU sign and Foundry asks for the key:
///           UPGRADES=0x... forge script script/DeployUpgradeableDividends.s.sol \
///             --rpc-url xlayer --interactives 1 --sender <addr> --broadcast --slow
contract DeployUpgradeableDividends is Script, DividendStack {
    function run() external {
        require(block.chainid == 196, "X Layer mainnet (196) only");
        XLaunchUpgrades upgrades = XLaunchUpgrades(vm.envAddress("UPGRADES"));
        require(address(upgrades).code.length != 0, "UPGRADES has no code");
        // The first script prints several addresses. With another one here all would look
        // right, and the factory's code could never be replaced the ordinary way.
        try upgrades.WAIT() returns (uint256 wait) {
            require(wait == 48 hours, "UPGRADES waits for something else than 48 hours");
        } catch {
            revert("UPGRADES is not the address of XLaunchUpgrades");
        }
        (, address deployer,) = vm.readCallers();

        vm.startBroadcast();
        (XLaunchDividendFactory dividends, XLaunchTaxTokenDeployer coins) =
            _deployDividends(deployer, upgrades);
        vm.stopBroadcast();

        console2.log("multisig (owner)      ", dividends.owner());
        console2.log("treasury              ", dividends.PROTOCOL_TREASURY());
        console2.log("XLaunchDividendFactory", address(dividends));
        console2.log("dividend coin deployer", address(coins));
        console2.log("pairs                 ", dividends.launchConfigCount());
    }
}
