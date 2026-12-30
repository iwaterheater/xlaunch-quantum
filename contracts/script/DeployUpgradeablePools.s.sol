// SPDX-License-Identifier: MIT
pragma solidity ^0.8.26;

import {Script, console2} from "forge-std/Script.sol";
import {CommonBase} from "forge-std/Base.sol";

import {XLaunchQuantumKeys} from "../src/quantum/XLaunchQuantumKeys.sol";
import {XLaunchLocker} from "../src/upgradeable/XLaunchLocker.sol";
import {XLaunchPoolFactory} from "../src/upgradeable/XLaunchPoolFactory.sol";
import {XLaunchProxy} from "../src/upgradeable/XLaunchProxy.sol";
import {XLaunchTokenDeployer} from "../src/upgradeable/XLaunchTokenDeployer.sol";
import {XLaunchUpgrades} from "../src/upgradeable/XLaunchUpgrades.sol";

// NOTHING FROM src/tax MAY BE IMPORTED HERE, not even through another file. The
// dividend coin is compiled for size (foundry.toml), and so is everything that
// shares a file graph with it: the plain coin would come out with other code
// than COIN_CODE_HASH, and the site would work out wrong addresses for it.
// The dividend factory therefore has a script of its own.

/// @dev The deployment itself, apart from the script so the tests run on
///      exactly what gets deployed.
abstract contract PoolStack is CommonBase {
    /// The factory open today. Its settings are copied from the chain.
    XLaunchPoolFactory constant OLD_POOL_FACTORY =
        XLaunchPoolFactory(0xEa84eeCCF5c6C2A9bDf76fC29a956D9646cc230a);
    /// Where the platform's income goes, for good unless the code is replaced.
    /// Not the old factories' wallet. DeployUpgradeableDividends.s.sol has the
    /// same line: change both.
    address constant TREASURY = 0xbC945eb889639Cc4eDd83eB7F2e4cDA7E86ceAFb;

    /// Hash of XLaunchToken's creation code. The site works out coins' addresses
    /// with it: the same number is in v2/src/config/contracts.ts. Any change to
    /// the coin's file, its comments included, changes it.
    bytes32 constant COIN_CODE_HASH =
        0x76f6967562ff6a013a0f00073343b83554529d63bd9f1fb300eef1145337bd29;

    struct Pools {
        XLaunchQuantumKeys keys;
        XLaunchUpgrades upgrades;
        XLaunchLocker locker;
        XLaunchPoolFactory pools;
        XLaunchTokenDeployer coins;
    }

    /**
     * @param deployer Who the contracts are created by. The factory, the locker
     *                 and the coin deployer name each other, so the factory's
     *                 address is worked out from its nonce beforehand and
     *                 checked afterwards.
     * @param owner    The multisig. It owns everything from the first block.
     */
    function _deployPools(address deployer, address owner, XLaunchQuantumKeys keys)
        internal
        returns (Pools memory s)
    {
        address poolsAt = vm.computeCreateAddress(deployer, vm.getNonce(deployer) + 5);
        XLaunchPoolFactory.DexConfig[] memory dexes = _dexes();

        s.keys = keys;
        s.upgrades = new XLaunchUpgrades(owner, keys); // nonce
        s.coins = new XLaunchTokenDeployer(poolsAt); // + 1
        require(
            s.coins.INIT_CODE_HASH() == COIN_CODE_HASH,
            "the coin compiled to other code than the one the site expects"
        );
        XLaunchLocker lockerCode = new XLaunchLocker( // + 2
            s.upgrades, dexes[0].positionManager, TREASURY, poolsAt, dexes[0].weth9
        );
        XLaunchProxy lockerProxy = new XLaunchProxy( // + 3
            address(lockerCode),
            address(s.upgrades),
            abi.encodeCall(
                XLaunchLocker.initialize, (OLD_POOL_FACTORY.LOCKER().defaultCreatorShareBps())
            )
        );
        s.locker = XLaunchLocker(payable(address(lockerProxy)));
        XLaunchPoolFactory poolsCode =
            new XLaunchPoolFactory(s.upgrades, s.coins, TREASURY, s.locker); // + 4
        s.pools = XLaunchPoolFactory(
            address(
                new XLaunchProxy( // + 5
                    address(poolsCode),
                    address(s.upgrades),
                    abi.encodeCall(
                        XLaunchPoolFactory.initialize,
                        (OLD_POOL_FACTORY.launchFee(), dexes, _poolConfigs())
                    )
                )
            )
        );
        require(address(s.pools) == poolsAt, "another transaction got in between: run again");
    }

    function _dexes() private view returns (XLaunchPoolFactory.DexConfig[] memory out) {
        out = new XLaunchPoolFactory.DexConfig[](OLD_POOL_FACTORY.dexConfigCount());
        for (uint256 i; i < out.length; ++i) {
            out[i] = OLD_POOL_FACTORY.getDexConfig(i);
        }
    }

    function _poolConfigs() private view returns (XLaunchPoolFactory.LaunchConfig[] memory out) {
        out = new XLaunchPoolFactory.LaunchConfig[](OLD_POOL_FACTORY.launchConfigCount());
        for (uint256 i; i < out.length; ++i) {
            out[i] = OLD_POOL_FACTORY.getLaunchConfig(i);
        }
    }
}

interface ISafe {
    function getThreshold() external view returns (uint256);
    function getOwners() external view returns (address[] memory);
}

/// @title The upgradeable pool factory and its locker, behind the multisig.
///
/// @notice Needs MULTISIG: the address of the Safe that will own everything. It
///         has to exist already. Every setting (pairs, starting prices, fees)
///         is copied from the factory open today; look at the starting prices
///         first, they age as OKB and the stocks move. The platform's income
///         goes to TREASURY, above.
///
///         Dry run, spends nothing:
///           MULTISIG=0x... forge script script/DeployUpgradeablePools.s.sol \
///             --rpc-url xlayer --sender <addr>
///         For real, YOU sign and Foundry asks for the key:
///           MULTISIG=0x... forge script script/DeployUpgradeablePools.s.sol \
///             --rpc-url xlayer --interactives 1 --sender <addr> --broadcast --slow
///
///         QUANTUM_KEYS: the key list, if it is deployed already; a new one,
///         owned by the multisig, otherwise.
///
///         DeployUpgradeableDividends.s.sol comes next. No coin can launch until
///         the multisig has published the platform's key in the key list.
///         Publish a spare one right after it, signed by the first, and keep it
///         offline: a key nobody vouched for waits a week.
contract DeployUpgradeablePools is Script, PoolStack {
    function run() external {
        require(block.chainid == 196, "X Layer mainnet (196) only");
        address multisig = vm.envAddress("MULTISIG");
        require(multisig.code.length != 0, "MULTISIG has no code: deploy the Safe first");
        // Any contract has code. Only a Safe answers these two.
        try ISafe(multisig).getThreshold() returns (uint256 needed) {
            require(needed >= 2, "one signature is enough for this Safe: make it at least two");
            require(ISafe(multisig).getOwners().length > needed, "one lost key would lock this Safe");
        } catch {
            revert("MULTISIG is not a Safe");
        }
        address listed = vm.envOr("QUANTUM_KEYS", address(0));
        // Whoever owns the list can stop launches and choose the key upgrades are signed with.
        require(
            listed == address(0) || XLaunchQuantumKeys(listed).owner() == multisig,
            "QUANTUM_KEYS belongs to somebody else than MULTISIG"
        );
        (, address deployer,) = vm.readCallers();

        vm.startBroadcast();
        XLaunchQuantumKeys keys = listed == address(0)
            ? new XLaunchQuantumKeys(multisig)
            : XLaunchQuantumKeys(listed);
        Pools memory s = _deployPools(deployer, multisig, keys);
        vm.stopBroadcast();

        console2.log("multisig (owner)      ", multisig);
        console2.log("treasury              ", s.pools.PROTOCOL_TREASURY());
        console2.log("XLaunchQuantumKeys    ", address(s.keys));
        console2.log("XLaunchUpgrades       ", address(s.upgrades));
        console2.log("XLaunchLocker         ", address(s.locker));
        console2.log("XLaunchPoolFactory    ", address(s.pools));
        console2.log("pool coin deployer    ", address(s.coins));
        console2.log("pairs                 ", s.pools.launchConfigCount());
        console2.log("Next: UPGRADES=<XLaunchUpgrades> DeployUpgradeableDividends.s.sol");
    }
}
