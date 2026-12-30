// SPDX-License-Identifier: MIT
pragma solidity ^0.8.26;

import {console2} from "forge-std/console2.sol";
import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";

import {DeployUpgradeablePools, PoolStack} from "../script/DeployUpgradeablePools.s.sol";
import {XLaunchQuantumKeys} from "../src/quantum/XLaunchQuantumKeys.sol";
import {LaunchGate, LaunchPermit, Owned} from "../src/upgradeable/LaunchGate.sol";
import {XLaunchLocker} from "../src/upgradeable/XLaunchLocker.sol";
import {XLaunchPoolFactory} from "../src/upgradeable/XLaunchPoolFactory.sol";
import {XLaunchToken} from "../src/upgradeable/XLaunchToken.sol";
import {XLaunchUpgrades} from "../src/upgradeable/XLaunchUpgrades.sol";
import {
    INonfungiblePositionManagerMinimal,
    ISwapRouter02Minimal
} from "../src/v3/interfaces/IUniswapV3.sol";
import {XLaunchV3FactoryV2} from "../src/v3factory/XLaunchV3FactoryV2.sol";
import {UpgradeableForkBase} from "./UpgradeableBase.t.sol";

interface IPositions {
    function positions(uint256 id)
        external
        view
        returns (
            uint96,
            address,
            address,
            address,
            uint24,
            int24,
            int24,
            uint128 liquidity,
            uint256,
            uint256,
            uint128,
            uint128
        );

    struct DecreaseLiquidityParams {
        uint256 tokenId;
        uint128 liquidity;
        uint256 amount0Min;
        uint256 amount1Min;
        uint256 deadline;
    }

    function decreaseLiquidity(DecreaseLiquidityParams calldata)
        external
        payable
        returns (uint256, uint256);
}

/// A version two: everything as before and one thing more.
contract PoolFactoryNext is XLaunchPoolFactory {
    uint256 public added;

    constructor(XLaunchPoolFactory old)
        XLaunchPoolFactory(old.UPGRADES(), old.TOKEN_DEPLOYER(), old.PROTOCOL_TREASURY(), old.LOCKER())
    {}

    function setAdded(uint256 v) external onlyOwner {
        added = v;
    }
}

/// What the owner COULD install. Kept as a test so the site never says the
/// liquidity is out of our reach.
contract LockerThatTakes is XLaunchLocker {
    constructor(XLaunchLocker old)
        XLaunchLocker(
            old.UPGRADES(), old.POSITION_MANAGER(), old.PROTOCOL_TREASURY(), old.FACTORY(), old.WRAPPED_NATIVE()
        )
    {}

    function take(uint256 id, address to) external onlyOwner {
        (,,,,,,, uint128 liquidity,,,,) = IPositions(address(POSITION_MANAGER)).positions(id);
        IPositions(address(POSITION_MANAGER)).decreaseLiquidity(
            IPositions.DecreaseLiquidityParams(id, liquidity, 0, 0, block.timestamp)
        );
        POSITION_MANAGER.collect(
            INonfungiblePositionManagerMinimal.CollectParams(
                id, to, type(uint128).max, type(uint128).max
            )
        );
    }
}

/// The new pool contracts on a fork of mainnet, with everything needed to launch.
abstract contract UpgradeablePoolsBase is UpgradeableForkBase, PoolStack {
    Pools s;
    uint256 deadline;

    function setUp() public {
        _start();
        s = _deployPools(address(this), owner, keys);
        deadline = vm.getBlockTimestamp() + 30 minutes;
    }

    function _upgrades() internal view override returns (XLaunchUpgrades) {
        return s.upgrades;
    }

    function _params() internal pure returns (XLaunchPoolFactory.TokenParams memory) {
        return XLaunchPoolFactory.TokenParams("Quantum Cat", "QCAT", "ipfs://cat", address(0));
    }

    function _permit(address who, bytes32 salt, XLaunchPoolFactory.TokenParams memory p, uint256 config)
        internal
        view
        returns (LaunchPermit memory)
    {
        address token = s.pools.predictTokenAddress(who, salt);
        return LaunchPermit(
            key, deadline, _sign(pk, s.pools.permitDigest(token, who, p, config, 0, deadline))
        );
    }

    function _launch(bytes32 salt, uint256 buy) internal returns (address token, uint256 id) {
        LaunchPermit memory permit = _permit(creator, salt, _params(), 0);
        vm.prank(creator);
        (token,, id) = s.pools.launchToken{value: buy}(_params(), 0, 0, salt, 0, 0, permit);
    }

    function _buy(address token, uint256 amount) internal {
        vm.roll(vm.getBlockNumber() + 400);
        deal(WOKB, trader, amount);
        ISwapRouter02Minimal router = s.pools.getDexConfig(0).swapRouter;
        vm.startPrank(trader);
        IERC20(WOKB).approve(address(router), amount);
        router.exactInputSingle(
            ISwapRouter02Minimal.ExactInputSingleParams(WOKB, token, 10000, trader, amount, 0, 0)
        );
        vm.stopPrank();
    }
}

contract UpgradeablePoolsForkTest is UpgradeablePoolsBase {
    function test_everySettingIsCopied() public view {
        assertEq(s.pools.launchConfigCount(), OLD_POOL_FACTORY.launchConfigCount());
        for (uint256 i; i < s.pools.launchConfigCount(); ++i) {
            assertEq(
                abi.encode(s.pools.getLaunchConfig(i)), abi.encode(OLD_POOL_FACTORY.getLaunchConfig(i))
            );
        }
        assertEq(abi.encode(s.pools.getDexConfig(0)), abi.encode(OLD_POOL_FACTORY.getDexConfig(0)));
        assertEq(s.pools.launchFee(), OLD_POOL_FACTORY.launchFee());
        assertTrue(s.pools.launchEnabled());
        assertEq(s.locker.defaultCreatorShareBps(), OLD_POOL_FACTORY.LOCKER().defaultCreatorShareBps());
        assertEq(s.locker.PROTOCOL_TREASURY(), 0xbC945eb889639Cc4eDd83eB7F2e4cDA7E86ceAFb);
        assertEq(s.pools.PROTOCOL_TREASURY(), 0xbC945eb889639Cc4eDd83eB7F2e4cDA7E86ceAFb);
        assertEq(s.locker.FACTORY(), address(s.pools));
        assertEq(s.pools.owner(), owner);
        assertEq(s.locker.owner(), owner);
        assertEq(s.coins.INIT_CODE_HASH(), COIN_CODE_HASH);
    }

    function test_launchTradeAndFees() public {
        bytes32 salt = bytes32(uint256(1));
        address expected = s.pools.predictTokenAddress(creator, salt);
        uint256 before = gasleft();
        (address token, uint256 id) = _launch(salt, 1 ether);
        console2.log("launch gas with a first buy, new factory:", before - gasleft());
        vm.prank(creator);
        before = gasleft();
        XLaunchV3FactoryV2(address(OLD_POOL_FACTORY)).launchToken{value: 1 ether}(
            XLaunchV3FactoryV2.TokenParams("Quantum Cat", "QCAT", "ipfs://cat", address(0)), 0, 0, salt, 0, 0
        );
        console2.log("the same on the factory open today:     ", before - gasleft());
        assertEq(token, expected);
        assertTrue(s.pools.isXLaunchToken(token));
        assertGt(IERC20(token).balanceOf(creator), 0, "the first buy");
        assertEq(XLaunchToken(token).factory(), address(s.pools));
        assertEq(XLaunchToken(token).deployer(), creator);
        assertEq(s.locker.POSITION_MANAGER().ownerOf(id), address(s.locker));
        assertEq(address(s.pools).balance, 0);

        // the OKB side reaches the creator as native coin, through the proxy
        _buy(token, 10 ether);
        uint256 creatorHad = creator.balance;
        uint256 treasuryHad = s.pools.PROTOCOL_TREASURY().balance;
        s.locker.collect(id);
        uint256 creatorGot = creator.balance - creatorHad;
        uint256 fees = creatorGot + s.pools.PROTOCOL_TREASURY().balance - treasuryHad;
        assertApproxEqAbs(fees, 0.11 ether, 3, "1% of both buys");
        assertApproxEqAbs(creatorGot, fees * s.locker.defaultCreatorShareBps() / 10_000, 1);
    }

    function test_theDigestIsAsPublished() public view {
        XLaunchPoolFactory.TokenParams memory p = _params();
        assertEq(
            s.pools.permitDigest(address(5), creator, p, 1, 0, 77),
            keccak256(
                abi.encode(
                    keccak256(
                        "XLaunchPoolFactory.LaunchPermit(uint256 chainId,address factory,address token,address creator,address pairToken,uint256 configId,uint256 dexId,bytes32 nameHash,bytes32 symbolHash,bytes32 metadataURIHash,address rewardRecipient,uint256 deadline)"
                    ),
                    uint256(196),
                    address(s.pools),
                    address(5),
                    creator,
                    WNVDAX,
                    uint256(1),
                    uint256(0),
                    keccak256("Quantum Cat"),
                    keccak256("QCAT"),
                    keccak256("ipfs://cat"),
                    address(0),
                    uint256(77)
                )
            )
        );
    }

    function _refused(
        address who,
        bytes32 salt,
        XLaunchPoolFactory.TokenParams memory p,
        uint256 config,
        LaunchPermit memory permit
    ) internal {
        vm.prank(who);
        vm.expectRevert(LaunchGate.PermitRefused.selector);
        s.pools.launchToken(p, config, 0, salt, 0, 0, permit);
    }

    function test_noLaunchWithoutOurSignature() public {
        bytes32 salt = bytes32(uint256(2));
        XLaunchPoolFactory.TokenParams memory p = _params();
        LaunchPermit memory good = _permit(creator, salt, p, 0);

        _refused(creator, salt, p, 0, LaunchPermit(0, deadline, ""));
        _refused(creator, salt, p, 0, LaunchPermit(key, deadline, new bytes(3309)));
        // somebody else's key, even one that names itself honestly
        bytes memory theirs = _pk(9);
        bytes32 d = s.pools.permitDigest(
            s.pools.predictTokenAddress(creator, salt), creator, p, 0, 0, deadline
        );
        _refused(creator, salt, p, 0, LaunchPermit(keccak256(theirs), deadline, _sign(theirs, d)));
        _refused(creator, salt, p, 0, LaunchPermit(key, deadline, _sign(theirs, d)));
        // the right permit for somebody else, another address, other terms, a longer life
        _refused(trader, salt, p, 0, good);
        _refused(creator, bytes32(uint256(3)), p, 0, good);
        _refused(creator, salt, p, 1, good);
        _refused(creator, salt, p, 0, LaunchPermit(key, deadline + 1, good.sig));
        p.name = "Quantum Dog";
        _refused(creator, salt, p, 0, good);
        p = _params();
        p.symbol = "QDOG";
        _refused(creator, salt, p, 0, good);
        p = _params();
        p.metadataURI = "ipfs://dog";
        _refused(creator, salt, p, 0, good);
        p = _params();
        p.rewardRecipient = trader;
        _refused(creator, salt, p, 0, good);

        // nobody is above it: not the owner, not a whitelisted launcher
        vm.startPrank(owner);
        s.pools.setWhitelistedLauncher(owner, true);
        s.pools.setLaunchEnabled(false);
        vm.stopPrank();
        _refused(owner, salt, _params(), 0, LaunchPermit(key, deadline, new bytes(3309)));
        vm.prank(owner);
        s.pools.setLaunchEnabled(true);

        // and with everything in place it goes through, once
        vm.startPrank(creator);
        s.pools.launchToken(_params(), 0, 0, salt, 0, 0, good);
        vm.expectRevert();
        s.pools.launchToken(_params(), 0, 0, salt, 0, 0, good);
        vm.stopPrank();
    }

    function test_aPermitRunsOutAndDiesWithItsKey() public {
        bytes32 salt = bytes32(uint256(4));
        LaunchPermit memory permit = _permit(creator, salt, _params(), 0);
        uint256 snap = vm.snapshotState();

        vm.warp(deadline + 1);
        vm.prank(creator);
        vm.expectRevert(abi.encodeWithSelector(LaunchGate.PermitExpired.selector, deadline));
        s.pools.launchToken(_params(), 0, 0, salt, 0, 0, permit);

        vm.revertToState(snap);
        vm.prank(owner);
        s.keys.revokePlatformKey(0); // the key leaked
        _refused(creator, salt, _params(), 0, permit);

        // no verifier, no launches: nothing is taken on faith
        vm.revertToState(snap);
        vm.etch(PRECOMPILE, "");
        _refused(creator, salt, _params(), 0, permit);
    }

    /// The pair is part of what was signed, not just its number in the list.
    function test_aPermitDoesNotFollowAChangedPair() public {
        bytes32 salt = bytes32(uint256(5));
        LaunchPermit memory permit = _permit(creator, salt, _params(), 0);
        XLaunchPoolFactory.LaunchConfig memory c = s.pools.getLaunchConfig(0);
        c.pairToken = WNVDAX;
        vm.prank(owner);
        s.pools.updateLaunchConfig(0, c);
        _refused(creator, salt, _params(), 0, permit);
    }

    function test_aStockPairWithAFirstBuy() public {
        bytes32 salt = bytes32(uint256(6));
        LaunchPermit memory permit = _permit(creator, salt, _params(), 1);
        deal(WNVDAX, creator, 2e18);
        vm.startPrank(creator);
        IERC20(WNVDAX).approve(address(s.pools), 2e18);
        (address token,, uint256 id) =
            s.pools.launchToken(_params(), 1, 0, salt, 0, 2e18, permit);
        vm.stopPrank();
        assertGt(IERC20(token).balanceOf(creator), 0);
        s.locker.collect(id);
        assertApproxEqAbs(
            IERC20(WNVDAX).balanceOf(creator),
            0.02e18 * uint256(s.locker.defaultCreatorShareBps()) / 10_000,
            2
        );
    }

    function test_newFactoryCodeKeepsTheCoinsAndLaunchesMore() public {
        (address token, uint256 id) = _launch(bytes32(uint256(7)), 0);
        vm.prank(owner);
        s.pools.setLaunchFee(0.01 ether);
        _upgrade(address(s.pools), address(new PoolFactoryNext(s.pools)));

        PoolFactoryNext next = PoolFactoryNext(address(s.pools));
        vm.prank(owner);
        next.setAdded(5);
        assertEq(next.added(), 5);
        assertEq(next.launchFee(), 0.01 ether);
        assertTrue(next.launchEnabled());
        assertEq(next.launchConfigCount(), OLD_POOL_FACTORY.launchConfigCount());
        assertEq(next.getLaunchedToken(token).positionId, id);
        vm.expectRevert(Owned.AlreadyInitialized.selector);
        next.initialize(
            0, new XLaunchPoolFactory.DexConfig[](0), new XLaunchPoolFactory.LaunchConfig[](0)
        );

        deadline = vm.getBlockTimestamp() + 30 minutes;
        (address second,) = _launch(bytes32(uint256(8)), 0.01 ether);
        assertTrue(next.isXLaunchToken(second));
        _buy(token, 1 ether);
        s.locker.collect(id);
    }

    /// Said out loud: new locker code can take the liquidity. Never before 48
    /// hours, never without the multisig, and today's code has no way to.
    function test_theLiquidityIsOnlyAsSafeAsTheUpgrades() public {
        (address token, uint256 id) = _launch(bytes32(uint256(9)), 0);
        _buy(token, 5 ether);
        LockerThatTakes code = new LockerThatTakes(s.locker);
        LockerThatTakes hot = LockerThatTakes(payable(address(s.locker)));

        vm.prank(owner);
        vm.expectRevert(); // no such function today
        hot.take(id, owner);

        bytes memory sig =
            _sign(pk, s.upgrades.proposalDigest(address(s.locker), address(code), false, "", deadline));
        uint256 at = vm.getBlockTimestamp();
        vm.startPrank(owner);
        s.upgrades.propose(address(s.locker), address(code), "", key, deadline, sig);
        vm.warp(at + 48 hours - 1);
        vm.expectRevert(abi.encodeWithSelector(XLaunchUpgrades.TooEarly.selector, at + 48 hours));
        s.upgrades.execute(address(s.locker), "");
        vm.warp(at + 48 hours);
        s.upgrades.execute(address(s.locker), "");
        hot.take(id, owner);
        vm.stopPrank();
        assertGt(IERC20(WOKB).balanceOf(owner), 4.9 ether, "it is all there to be taken");
    }

    function test_onlyTheOwnerRunsIt() public {
        (, uint256 id) = _launch(bytes32(uint256(10)), 0);
        XLaunchPoolFactory.LaunchConfig memory c = s.pools.getLaunchConfig(0);
        vm.startPrank(trader);
        vm.expectRevert(Owned.NotOwner.selector);
        s.pools.setLaunchFee(1);
        vm.expectRevert(Owned.NotOwner.selector);
        s.pools.addLaunchConfig(c);
        vm.expectRevert(Owned.NotOwner.selector);
        s.pools.setLaunchEnabled(false);
        vm.expectRevert(Owned.NotOwner.selector);
        s.locker.setDefaultCreatorShareBps(0);
        vm.expectRevert(Owned.NotOwner.selector);
        s.locker.setRewardRecipient(id, trader);
        vm.expectRevert(XLaunchLocker.OnlyFactory.selector);
        s.locker.register(1, trader, trader, WOKB);
        vm.expectRevert(Owned.AlreadyInitialized.selector);
        s.locker.initialize(0);
        vm.stopPrank();
        // a new pair is the owner's to add, at once
        vm.startPrank(owner);
        assertEq(s.pools.addLaunchConfig(c), OLD_POOL_FACTORY.launchConfigCount());
        s.locker.setRewardRecipient(id, trader);
        assertEq(s.locker.rewardRecipient(id), trader);
    }

    /// The real Safe, one test for all: the environment is shared between tests.
    function test_theScriptRefusesWrongOwners() public {
        address safe = 0x06F516dad0bc247E35F23b08E39B92C847E5c56B;
        DeployUpgradeablePools script = new DeployUpgradeablePools();

        vm.setEnv("MULTISIG", vm.toString(WOKB));
        vm.expectRevert();
        script.run();

        vm.setEnv("MULTISIG", vm.toString(safe));
        vm.setEnv("QUANTUM_KEYS", vm.toString(address(keys)));
        vm.expectRevert("QUANTUM_KEYS belongs to somebody else than MULTISIG");
        script.run();

        vm.setEnv("QUANTUM_KEYS", vm.toString(address(new XLaunchQuantumKeys(safe))));
        vm.mockCall(safe, abi.encodeWithSignature("getThreshold()"), abi.encode(1));
        vm.expectRevert("one signature is enough for this Safe: make it at least two");
        script.run();

        vm.clearMockedCalls();
        script.run();
    }

    function test_theLaunchFeeHasACeiling() public {
        uint256 most = s.pools.MAX_LAUNCH_FEE();
        vm.startPrank(owner);
        s.pools.setLaunchFee(most);
        vm.expectRevert(abi.encodeWithSelector(XLaunchPoolFactory.LaunchFeeTooHigh.selector, most + 1));
        s.pools.setLaunchFee(most + 1);
    }

    /// Pair by pair: a launch by `creator` with a first buy, and fees to collect.
    function _launchWithFees(uint256 config, bytes32 salt) internal returns (uint256 id) {
        LaunchPermit memory permit = _permit(creator, salt, _params(), config);
        vm.startPrank(creator);
        if (config == 0) {
            (,, id) = s.pools.launchToken{value: 10 ether}(_params(), 0, 0, salt, 0, 0, permit);
        } else {
            deal(WNVDAX, creator, 2e18);
            IERC20(WNVDAX).approve(address(s.pools), 2e18);
            (,, id) = s.pools.launchToken(_params(), config, 0, salt, 0, 2e18, permit);
        }
        vm.stopPrank();
    }

    /// What a recipient does with the money cannot stop anybody else's.
    function test_aHostileRecipientStopsNothing() public {
        uint256 id = _launchWithFees(0, bytes32(uint256(20)));
        address[3] memory bad = [address(new ReturnBomb()), address(new GasBurner()), WNVDAX];
        for (uint256 i; i < bad.length; ++i) {
            uint256 snap = vm.snapshotState();
            vm.prank(owner);
            s.locker.setRewardRecipient(id, bad[i]);
            uint256 had = s.pools.PROTOCOL_TREASURY().balance;
            s.locker.collect{gas: 1_500_000}(id);
            assertApproxEqAbs(s.pools.PROTOCOL_TREASURY().balance - had, 0.1 ether, 2, "all of it");
            vm.revertToState(snap);
        }
    }

    /// Whoever calls collect() cannot starve a contract wallet of its share: at
    /// any gas it is either paid in full or nothing happens.
    function test_theCallersGasCannotCostTheCreator() public {
        uint256 id = _launchWithFees(0, bytes32(uint256(23)));
        FussyWallet wallet = new FussyWallet();
        vm.prank(owner);
        s.locker.setRewardRecipient(id, address(wallet));
        uint256 creators = 0.1 ether * uint256(s.locker.defaultCreatorShareBps()) / 10_000;
        uint256 refused;
        uint256 paid;
        for (uint256 g = 60_000; g < 900_000; g += 10_000) {
            uint256 snap = vm.snapshotState();
            try s.locker.collect{gas: g}(id) {
                ++paid;
                assertApproxEqAbs(address(wallet).balance, creators, 2, "paid, but not the creator");
            } catch {
                ++refused;
                assertEq(address(wallet).balance, 0);
            }
            vm.revertToState(snap);
        }
        assertGt(refused, 0);
        assertGt(paid, 0);
    }

    /// The stock wrapper blocks the treasury: the creator is paid all the same,
    /// and the treasury's part waits.
    function test_aRefusedTreasuryIsPaidLater() public {
        address treasury = s.pools.PROTOCOL_TREASURY();
        uint256 id = _launchWithFees(1, bytes32(uint256(21)));
        uint256 creators = 0.02e18 * uint256(s.locker.defaultCreatorShareBps()) / 10_000;
        uint256 had = IERC20(WNVDAX).balanceOf(treasury);
        uint256 snap = vm.snapshotState();

        for (uint256 i; i < 2; ++i) {
            // refused with a revert, then with a plain false
            bytes memory toTreasury = abi.encodeWithSelector(IERC20.transfer.selector, treasury);
            if (i == 0) vm.mockCallRevert(WNVDAX, toTreasury, "blocked");
            else vm.mockCall(WNVDAX, toTreasury, abi.encode(false));
            s.locker.collect(id);
            assertApproxEqAbs(IERC20(WNVDAX).balanceOf(creator), creators, 2);
            uint256 owed = s.locker.protocolOwed(WNVDAX);
            assertApproxEqAbs(owed, 0.02e18 - creators, 2);
            assertGe(IERC20(WNVDAX).balanceOf(address(s.locker)), owed);
            vm.expectRevert(XLaunchLocker.TreasuryRefused.selector);
            s.locker.payProtocol(WNVDAX);

            vm.clearMockedCalls();
            vm.prank(trader);
            s.locker.payProtocol(WNVDAX);
            assertEq(IERC20(WNVDAX).balanceOf(treasury) - had, owed);
            assertEq(s.locker.protocolOwed(WNVDAX), 0);
            vm.expectRevert(XLaunchLocker.NothingOwed.selector);
            s.locker.payProtocol(WNVDAX);
            vm.revertToState(snap);
        }
    }

    /// A pair token that moves the money and answers nothing, as USDT does on
    /// Ethereum. And a refused creator's share still goes to the treasury.
    function test_pairTokensThatAnswerDifferently() public {
        address treasury = s.pools.PROTOCOL_TREASURY();
        uint256 id = _launchWithFees(1, bytes32(uint256(22)));
        uint256 snap = vm.snapshotState();
        vm.mockCall(WNVDAX, abi.encodeWithSelector(IERC20.transfer.selector, creator), "");
        vm.mockCall(WNVDAX, abi.encodeWithSelector(IERC20.transfer.selector, treasury), "");
        s.locker.collect(id);
        assertEq(s.locker.protocolOwed(WNVDAX), 0, "no answer counts as paid");

        vm.revertToState(snap);
        vm.clearMockedCalls();
        vm.mockCallRevert(WNVDAX, abi.encodeWithSelector(IERC20.transfer.selector, creator), "no");
        uint256 had = IERC20(WNVDAX).balanceOf(treasury);
        s.locker.collect(id);
        assertApproxEqAbs(IERC20(WNVDAX).balanceOf(treasury) - had, 0.02e18, 2);
    }
}

contract ReturnBomb {
    receive() external payable {
        assembly {
            return(0, 3000000)
        }
    }
}

contract GasBurner {
    receive() external payable {
        while (true) {}
    }
}

/// Looks at the gas it is given and refuses at once when that is too little: then
/// plenty is left over for the rest of collect(), and nobody would notice.
contract FussyWallet {
    receive() external payable {
        require(gasleft() > 150_000, "too little gas");
    }
}
