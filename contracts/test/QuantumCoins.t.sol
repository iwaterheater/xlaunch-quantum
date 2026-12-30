// SPDX-License-Identifier: MIT
pragma solidity ^0.8.26;

import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";
import {StdStorage, stdStorage} from "forge-std/Test.sol";

import {XLaunchQuantumVault} from "../src/quantum/XLaunchQuantumVault.sol";
import {XLaunchQuantumVaultFactory} from "../src/quantum/XLaunchQuantumVaultFactory.sol";
import {ISwapRouter02Minimal} from "../src/v3/interfaces/IUniswapV3.sol";
import {XLaunchV3TokenV2} from "../src/v3/XLaunchV3TokenV2.sol";
import {XLaunchV3FactoryV2} from "../src/v3factory/XLaunchV3FactoryV2.sol";
import {QuantumBase} from "./QuantumBase.t.sol";

interface IDistributor {
    function REWARD() external view returns (address);
    function MIN_AUTO_PAYOUT() external view returns (uint256);
    function shareholderCount() external view returns (uint256);
    function shareholders(uint256 i) external view returns (address);
    function accounts(address) external view returns (uint256, uint256, uint256, uint256, uint256);
    function claimable(address) external view returns (uint256);
    function deposit() external returns (uint256);
    function processFixed(uint256 holders) external returns (uint256, uint256);
    function claim() external returns (uint256);
}

interface ILiveTaxCoin is IERC20 {
    function distributor() external view returns (address);
    function pair() external view returns (address);
}

interface IRouterV2Side {
    function swapExactTokensForTokens(
        uint256 amountIn,
        uint256 amountOutMin,
        address[] calldata path,
        address to
    ) external payable returns (uint256);
    function multicall(bytes[] calldata data) external payable returns (bytes[] memory);
    function unwrapWETH9(uint256 amountMinimum, address recipient) external payable;
}

interface ILiveLocker {
    function collect(uint256 tokenId) external;
    function rewardRecipient(uint256 tokenId) external view returns (address);
}

/**
 * What the coins people actually hold do inside a vault, on a fork of mainnet:
 * the live contracts, the live pools and a live holder's balance. Only the
 * signature check is stood in for, because a fork does not bring X Layer's
 * precompiles along.
 */
contract QuantumCoinsForkTest is QuantumBase {
    using stdStorage for StdStorage;

    address constant WOKB = 0xe538905cf8410324e03A5A23C1c177a474D59b2b;
    address constant ROUTER = 0x4f0C28f5926AFDA16bf2506D5D9e57Ea190f9bcA;
    address constant V3_FACTORY = 0xEa84eeCCF5c6C2A9bDf76fC29a956D9646cc230a;
    address constant V3_LOCKER = 0x16EE293B3E789c97249952fc6FE7dFe7Eb04aeB0;
    /// A V3 coin that has been trading for months.
    address constant XLAUNCH = 0xBE3e9B9718d9A82Dc557e6A34371d0e93791c0De;
    address constant XLAUNCH_POOL = 0x70540912a07ae64cd2244B27406229BCCfcfab47;
    /// A dividend coin, graduated, paying a tokenized share.
    ILiveTaxCoin constant STARMAN = ILiveTaxCoin(0x7dfD43762EB8b65851AE2261fF9feDCba6bf0196);

    XLaunchQuantumVaultFactory factory;
    XLaunchQuantumVault vault;
    bytes pk;
    address wallet = makeAddr("wallet");

    function setUp() public {
        vm.createSelectFork("https://xlayerrpc.okx.com");
        _installVerifier();
        factory = new XLaunchQuantumVaultFactory();
        pk = _pk(1);
        (address at,) = factory.vaultOf(keccak256(pk));
        vault = XLaunchQuantumVault(payable(at));
    }

    function _execute(XLaunchQuantumVault.Call[] memory calls) internal returns (bytes[] memory out) {
        uint256 deadline = vm.getBlockTimestamp();
        uint256 nonce = address(vault).code.length == 0 ? 0 : vault.nonce();
        bytes memory sig = _sign(pk, _executeDigest(address(vault), calls, nonce, deadline));
        (, out) = factory.createAndExecute(calls, deadline, pk, sig);
    }

    /// Give `to` coins from whoever holds the most among the first holders.
    function _fromALiveHolder(address to) internal returns (uint256 amount) {
        IDistributor d = IDistributor(STARMAN.distributor());
        address from;
        for (uint256 i; i < 10; ++i) {
            address h = d.shareholders(i);
            uint256 held = STARMAN.balanceOf(h);
            if (held > amount) (from, amount) = (h, held);
        }
        amount /= 2;
        vm.prank(from);
        STARMAN.transfer(to, amount);
    }

    function test_dividendCoinInAVault() public {
        IDistributor d = IDistributor(STARMAN.distributor());
        IERC20 reward = IERC20(d.REWARD());

        // Deposited before the vault exists: no tax, and it earns from here on.
        uint256 amount = _fromALiveHolder(address(vault));
        assertEq(address(vault).code.length, 0);
        assertEq(STARMAN.balanceOf(address(vault)), amount, "moving into a vault must not be taxed");
        (uint256 shares,,,,) = d.accounts(address(vault));
        assertEq(shares, amount, "not a dividend holder");

        // Creating the vault does not make the coin mistake it for a market.
        factory.create(keccak256(pk));
        uint256 more = _fromALiveHolder(address(vault));
        assertEq(STARMAN.balanceOf(address(vault)), amount + more, "taxed once it has code");
        (shares,,,,) = d.accounts(address(vault));
        assertEq(shares, amount + more, "lost its shares once it has code");

        // A dividend comes in the way the coin itself pays one.
        address pair = STARMAN.pair();
        uint256 pot = reward.balanceOf(pair) / 10;
        vm.prank(pair);
        reward.transfer(address(d), pot);
        vm.prank(address(STARMAN));
        d.deposit();
        uint256 due = d.claimable(address(vault));
        assertGt(due, 0);

        // Asked for by the key.
        _execute(_one(address(d), 0, abi.encodeCall(d.claim, ())));
        assertEq(reward.balanceOf(address(vault)), due);

        // And the next one pushed by other people's trades, with nobody doing
        // anything about the vault at all.
        vm.prank(pair);
        reward.transfer(address(d), pot);
        vm.prank(address(STARMAN));
        d.deposit();
        due = d.claimable(address(vault));
        assertGe(due, d.MIN_AUTO_PAYOUT());
        skip(1 hours + 1);
        // The rotation is moved to the vault's turn: it is the newest of a few
        // hundred holders, and the ones before it are not what this is about.
        uint256 last = d.shareholderCount() - 1;
        assertEq(d.shareholders(last), address(vault));
        stdstore.target(address(d)).sig("cursor()").checked_write(last);
        uint256 had = reward.balanceOf(address(vault));
        d.processFixed(1);
        assertEq(reward.balanceOf(address(vault)), had + due, "not paid automatically");
        assertEq(d.claimable(address(vault)), 0);

        // Coins and dividends both go home, untaxed.
        XLaunchQuantumVault.Call[] memory calls = new XLaunchQuantumVault.Call[](2);
        calls[0] = XLaunchQuantumVault.Call(
            address(STARMAN), 0, abi.encodeCall(IERC20.transfer, (wallet, amount + more))
        );
        calls[1] =
            XLaunchQuantumVault.Call(address(reward), 0, abi.encodeCall(IERC20.transfer, (wallet, due)));
        _execute(calls);
        assertEq(STARMAN.balanceOf(wallet), amount + more);
        assertEq(reward.balanceOf(wallet), due);
    }

    /// Selling without the coins ever passing through the wallet.
    function test_sellADividendCoinFromInside() public {
        IERC20 reward = IERC20(IDistributor(STARMAN.distributor()).REWARD());
        uint256 amount = _fromALiveHolder(address(vault)) / 10;
        address[] memory path = new address[](2);
        path[0] = address(STARMAN);
        path[1] = address(reward);
        XLaunchQuantumVault.Call[] memory calls = new XLaunchQuantumVault.Call[](2);
        calls[0] = XLaunchQuantumVault.Call(
            address(STARMAN), 0, abi.encodeCall(IERC20.approve, (ROUTER, amount))
        );
        calls[1] = XLaunchQuantumVault.Call(
            ROUTER,
            0,
            abi.encodeCall(
                IRouterV2Side.swapExactTokensForTokens, (amount, 1, path, address(vault))
            )
        );
        bytes[] memory out = _execute(calls);
        uint256 got = abi.decode(out[1], (uint256));
        assertGt(got, 0);
        assertEq(reward.balanceOf(address(vault)), got);
        assertEq(STARMAN.allowance(address(vault), ROUTER), 0);
    }

    /// In, out, and sold for OKB that lands in the vault.
    function test_v3CoinInAVault() public {
        IERC20 coin = IERC20(XLAUNCH);
        uint256 amount = 30_000_000e18; // 3%, above the launch-time cap that has long expired
        vm.prank(XLAUNCH_POOL);
        coin.transfer(address(vault), amount);
        assertEq(coin.balanceOf(address(vault)), amount);

        bytes[] memory steps = new bytes[](2);
        steps[0] = abi.encodeCall(
            ISwapRouter02Minimal.exactInputSingle,
            (
                ISwapRouter02Minimal.ExactInputSingleParams({
                    tokenIn: XLAUNCH,
                    tokenOut: WOKB,
                    fee: 10_000,
                    recipient: address(2), // the router keeps it for the next step
                    amountIn: 1_000_000e18,
                    amountOutMinimum: 1,
                    sqrtPriceLimitX96: 0
                })
            )
        );
        steps[1] = abi.encodeCall(IRouterV2Side.unwrapWETH9, (1, address(vault)));
        XLaunchQuantumVault.Call[] memory calls = new XLaunchQuantumVault.Call[](3);
        calls[0] = XLaunchQuantumVault.Call(
            XLAUNCH, 0, abi.encodeCall(IERC20.approve, (ROUTER, 1_000_000e18))
        );
        calls[1] = XLaunchQuantumVault.Call(ROUTER, 0, abi.encodeCall(IRouterV2Side.multicall, (steps)));
        calls[2] = XLaunchQuantumVault.Call(
            XLAUNCH, 0, abi.encodeCall(IERC20.transfer, (wallet, 1_000_000e18))
        );
        _execute(calls);
        assertGt(address(vault).balance, 0, "no OKB came back");
        assertEq(coin.balanceOf(wallet), 1_000_000e18);
        assertEq(coin.balanceOf(address(vault)), amount - 2_000_000e18);
    }

    /// The creator is the vault itself: it launches, buys first, and earns the
    /// fees. No elliptic-curve key can redirect any of it.
    function test_launchFromAVaultAndEarnTheFees() public {
        vm.deal(address(vault), 1 ether);
        XLaunchV3FactoryV2 live = XLaunchV3FactoryV2(payable(V3_FACTORY));
        XLaunchV3FactoryV2.TokenParams memory p = XLaunchV3FactoryV2.TokenParams({
            name: "Quantum",
            symbol: "QTM",
            metadataURI: "",
            rewardRecipient: address(0)
        });
        bytes[] memory out = _execute(
            _one(
                V3_FACTORY,
                0.1 ether,
                abi.encodeCall(live.launchToken, (p, 0, 0, keccak256("salt"), 1, 0))
            )
        );
        (address token,, uint256 positionId) = abi.decode(out[0], (address, address, uint256));
        assertEq(live.getLaunchedToken(token).deployer, address(vault));
        assertEq(ILiveLocker(V3_LOCKER).rewardRecipient(positionId), address(vault));
        assertGt(IERC20(token).balanceOf(address(vault)), 0, "the first buy is the vault's");
        assertTrue(XLaunchV3TokenV2(token).restrictionsActive());

        // somebody trades, somebody collects: the share arrives as plain OKB
        vm.roll(vm.getBlockNumber() + 400);
        deal(WOKB, wallet, 1 ether);
        vm.startPrank(wallet);
        IERC20(WOKB).approve(ROUTER, 1 ether);
        ISwapRouter02Minimal(ROUTER).exactInputSingle(
            ISwapRouter02Minimal.ExactInputSingleParams({
                tokenIn: WOKB,
                tokenOut: token,
                fee: 10_000,
                recipient: wallet,
                amountIn: 1 ether,
                amountOutMinimum: 1,
                sqrtPriceLimitX96: 0
            })
        );
        vm.stopPrank();
        uint256 before = address(vault).balance;
        vm.prank(wallet);
        ILiveLocker(V3_LOCKER).collect(positionId);
        assertGt(address(vault).balance, before, "the creator's share did not arrive");
    }
}
