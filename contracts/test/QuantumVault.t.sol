// SPDX-License-Identifier: MIT
pragma solidity ^0.8.26;

import {ERC20} from "@openzeppelin/contracts/token/ERC20/ERC20.sol";
import {ReentrancyGuard} from "@openzeppelin/contracts/utils/ReentrancyGuard.sol";
import {Clones} from "@openzeppelin/contracts/proxy/Clones.sol";

import {XLaunchQuantumVault} from "../src/quantum/XLaunchQuantumVault.sol";
import {XLaunchQuantumVaultFactory} from "../src/quantum/XLaunchQuantumVaultFactory.sol";
import {XLaunchV3TokenV2} from "../src/v3/XLaunchV3TokenV2.sol";
import {QuantumBase} from "./QuantumBase.t.sol";

contract Coin is ERC20 {
    constructor() ERC20("Coin", "COIN") {
        _mint(msg.sender, 1_000_000e18);
    }
}

/// Wrapped OKB as deployed: pays out with `transfer`, so 2,300 gas.
contract OldWeth {
    mapping(address => uint256) public balanceOf;

    receive() external payable {
        balanceOf[msg.sender] += msg.value;
    }

    function deposit() external payable {
        balanceOf[msg.sender] += msg.value;
    }

    function withdraw(uint256 wad) external {
        balanceOf[msg.sender] -= wad;
        payable(msg.sender).transfer(wad);
    }
}

contract Nft {
    mapping(uint256 => address) public ownerOf;

    function mint(address to, uint256 id) external {
        ownerOf[id] = to;
    }

    function safeTransferFrom(address from, address to, uint256 id) external {
        require(ownerOf[id] == from && msg.sender == from, "not yours");
        ownerOf[id] = to;
        if (to.code.length != 0) {
            (bool ok, bytes memory out) = to.call(
                abi.encodeWithSignature(
                    "onERC721Received(address,address,uint256,bytes)", msg.sender, from, id, ""
                )
            );
            require(ok && abi.decode(out, (bytes4)) == 0x150b7a02, "refused");
        }
    }
}

contract Target {
    error Nope(uint256 why);

    uint256 public hits;
    uint256 public got;

    function hit(uint256 x) external payable returns (uint256) {
        hits += x;
        got += msg.value;
        return hits;
    }

    function fail(uint256 why) external pure {
        revert Nope(why);
    }

    function failSilently() external pure {
        assembly {
            revert(0, 0)
        }
    }

    receive() external payable {
        got += msg.value;
    }
}

/// Calls back into whatever it was loaded with, in the middle of a batch.
contract Reenterer {
    address public to;
    bytes public payload;

    function load(address to_, bytes calldata payload_) external {
        to = to_;
        payload = payload_;
    }

    function poke() external payable {
        (bool ok, bytes memory out) = to.call(payload);
        if (!ok) {
            assembly {
                revert(add(out, 0x20), mload(out))
            }
        }
    }
}

contract QuantumVaultTest is QuantumBase {
    XLaunchQuantumVaultFactory factory;
    XLaunchQuantumVault vault;
    Coin coin;
    Target target;

    bytes pk;
    bytes pk2;
    bytes32 key;
    bytes32 key2;

    address user = makeAddr("the owner's ordinary wallet");
    address stranger = makeAddr("stranger");
    address guardian = makeAddr("guardian");

    function setUp() public {
        vm.warp(1_798_400_000);
        _installVerifier();
        factory = new XLaunchQuantumVaultFactory();
        pk = _pk(1);
        pk2 = _pk(2);
        key = keccak256(pk);
        key2 = keccak256(pk2);
        vault = XLaunchQuantumVault(payable(factory.create(key)));
        coin = new Coin();
        target = new Target();
        coin.transfer(address(vault), 1000e18);
        vm.deal(address(vault), 10 ether);
        vm.deal(user, 5 ether);
    }

    function _batch(address a, uint256 av, bytes memory ad, address b, uint256 bv, bytes memory bd)
        internal
        pure
        returns (XLaunchQuantumVault.Call[] memory calls)
    {
        calls = new XLaunchQuantumVault.Call[](2);
        calls[0] = XLaunchQuantumVault.Call(a, av, ad);
        calls[1] = XLaunchQuantumVault.Call(b, bv, bd);
    }

    /// A new key's proof for the vault as it is now. Always made BEFORE an
    /// expectRevert, which would otherwise catch the read inside it.
    function _proof(bytes memory newPk) internal view returns (bytes memory) {
        return _sign(newPk, vault.keyProofDigest(keccak256(newPk)));
    }

    function _setGuardian(address who, uint64 wait) internal {
        _run(vault, pk, _one(address(vault), 0, abi.encodeCall(vault.setGuardian, (who, wait))));
    }

    // ---------------------------------------------------------------- factory

    function test_theAddressIsKnownBeforehand() public {
        (address at, bool there) = factory.vaultOf(key2);
        assertFalse(there);
        assertEq(at.code.length, 0);
        vm.expectEmit(address(factory));
        emit XLaunchQuantumVaultFactory.VaultCreated(at, key2);
        vm.prank(stranger);
        assertEq(factory.create(key2), at);
        (address again, bool now_) = factory.vaultOf(key2);
        assertEq(again, at);
        assertTrue(now_);
        assertTrue(factory.isVault(at));
        assertEq(XLaunchQuantumVault(payable(at)).keyHash(), key2, "a stranger can only pay for it");
        assertEq(XLaunchQuantumVault(payable(at)).nonce(), 0);
        assertEq(XLaunchQuantumVault(payable(at)).guardian(), address(0));
    }

    function test_creatingTwiceChangesNothing() public {
        _run(vault, pk, _none());
        vm.recordLogs();
        assertEq(factory.create(key), address(vault));
        assertEq(vm.getRecordedLogs().length, 0);
        assertEq(vault.nonce(), 1, "the vault was reset");
    }

    function testFuzz_eachKeyHasItsOwnAddress(bytes32 a, bytes32 b) public view {
        vm.assume(a != b);
        (address x,) = factory.vaultOf(a);
        (address y,) = factory.vaultOf(b);
        assertTrue(x != y);
    }

    function test_noVaultForAnEmptyKey() public {
        vm.expectRevert(XLaunchQuantumVault.ZeroKey.selector);
        factory.create(bytes32(0));
    }

    function test_nobodyElseCanInitialize() public {
        vm.expectRevert(XLaunchQuantumVault.OnlyFactory.selector);
        vault.initialize(key2);
        vm.prank(address(factory));
        vm.expectRevert(XLaunchQuantumVault.AlreadyInitialized.selector);
        vault.initialize(key2);
    }

    function test_theImplementationIsLocked() public {
        XLaunchQuantumVault impl = XLaunchQuantumVault(payable(factory.VAULT()));
        assertFalse(factory.isVault(address(impl)));
        assertEq(impl.FACTORY(), address(factory));
        vm.prank(address(factory));
        vm.expectRevert(XLaunchQuantumVault.AlreadyInitialized.selector);
        impl.initialize(key);
        bytes memory sig = _sign(pk, impl.digestOf(_none(), 0, block.timestamp));
        vm.expectRevert(XLaunchQuantumVault.WrongKey.selector);
        impl.execute(_none(), block.timestamp, pk, sig);
    }

    /// Anybody can point a clone at the same code. It never becomes a vault.
    function test_aLookalikeCloneNeverGetsAKey() public {
        address fake = Clones.clone(factory.VAULT());
        assertFalse(factory.isVault(fake));
        vm.expectRevert(XLaunchQuantumVault.OnlyFactory.selector);
        XLaunchQuantumVault(payable(fake)).initialize(key);
        bytes memory sig =
            _sign(pk, XLaunchQuantumVault(payable(fake)).digestOf(_none(), 0, block.timestamp));
        vm.expectRevert(XLaunchQuantumVault.WrongKey.selector);
        XLaunchQuantumVault(payable(fake)).execute(_none(), block.timestamp, pk, sig);
    }

    // --------------------------------------------------------------- deposits

    function test_depositsMadeBeforeTheVaultExists() public {
        (address at,) = factory.vaultOf(key2);
        coin.transfer(at, 5e18);
        Nft nft = new Nft();
        nft.mint(user, 1);
        vm.startPrank(user);
        payable(at).transfer(1 ether);
        nft.safeTransferFrom(user, at, 1);
        vm.stopPrank();

        XLaunchQuantumVault.Call[] memory calls = new XLaunchQuantumVault.Call[](3);
        calls[0] = XLaunchQuantumVault.Call(address(coin), 0, abi.encodeCall(coin.transfer, (user, 5e18)));
        calls[1] = XLaunchQuantumVault.Call(user, 1 ether, "");
        calls[2] = XLaunchQuantumVault.Call(
            address(nft), 0, abi.encodeCall(nft.safeTransferFrom, (at, user, 1))
        );
        bytes memory sig = _sign(pk2, _executeDigest(at, calls, 0, block.timestamp));
        uint256 before = user.balance;
        vm.prank(stranger);
        (address made, bytes[] memory results) =
            factory.createAndExecute(calls, block.timestamp, pk2, sig);
        assertEq(made, at);
        assertEq(results.length, 3);
        assertEq(coin.balanceOf(user), 5e18);
        assertEq(user.balance, before + 1 ether);
        assertEq(nft.ownerOf(1), user);
    }

    function test_takesNftsAndMultiTokens() public {
        Nft nft = new Nft();
        nft.mint(user, 7);
        vm.prank(user);
        nft.safeTransferFrom(user, address(vault), 7);
        assertEq(nft.ownerOf(7), address(vault));
        assertEq(vault.onERC1155Received(user, user, 1, 1, ""), bytes4(0xf23a6e61));
        assertEq(
            vault.onERC1155BatchReceived(user, user, new uint256[](1), new uint256[](1), ""),
            bytes4(0xbc197c81)
        );
        assertTrue(vault.supportsInterface(0x01ffc9a7));
        assertTrue(vault.supportsInterface(0x150b7a02));
        assertTrue(vault.supportsInterface(0x4e2312e0));
        assertFalse(vault.supportsInterface(0xffffffff));
    }

    /// Wrapped OKB sends with 2,300 gas. Inside a batch that is enough.
    function test_unwrapsOkbInsideABatch() public {
        OldWeth weth = new OldWeth();
        _run(
            vault,
            pk,
            _batch(
                address(weth),
                2 ether,
                abi.encodeCall(weth.deposit, ()),
                address(weth),
                0,
                abi.encodeCall(weth.withdraw, (2 ether))
            )
        );
        assertEq(address(vault).balance, 10 ether);
        assertEq(weth.balanceOf(address(vault)), 0);
    }

    /// The same 2,300 gas from a contract that is not being called by the vault
    /// is not: finding the implementation costs 2,600 on its own. A wallet, an
    /// exchange that estimates gas, or a contract that uses `call` all get
    /// through. Written down here because it is a limit of the clones.
    function test_aBareStipendFromOutsideIsTooLittle() public {
        vm.deal(address(this), 1 ether);
        vm.cool(factory.VAULT());
        vm.cool(address(vault));
        (bool ok,) = address(vault).call{value: 1, gas: 0}("");
        assertFalse(ok, "2300 gas should not be enough cold");
        (ok,) = address(vault).call{value: 1}("");
        assertTrue(ok);
    }

    // ---------------------------------------------------------------- execute

    function test_theKeyMovesEverything() public {
        XLaunchQuantumVault.Call[] memory calls = _batch(
            address(coin), 0, abi.encodeCall(coin.transfer, (user, 400e18)), user, 3 ether, ""
        );
        bytes32 digest = _executeDigest(address(vault), calls, 0, block.timestamp);
        assertEq(vault.digestOf(calls, 0, block.timestamp), digest, "the published definition is off");
        bytes memory sig = _sign(pk, digest);

        vm.expectEmit(address(vault));
        emit XLaunchQuantumVault.Executed(0, user, digest, 2);
        vm.prank(user);
        bytes[] memory results = vault.execute(calls, block.timestamp, pk, sig);

        assertEq(results.length, 2);
        assertTrue(abi.decode(results[0], (bool)));
        assertEq(coin.balanceOf(user), 400e18);
        assertEq(user.balance, 8 ether);
        assertEq(vault.nonce(), 1);
    }

    /// The point of the whole thing: the wallet that pays the gas has no say.
    function test_aStolenWalletGetsNothing() public {
        XLaunchQuantumVault.Call[] memory calls =
            _one(address(coin), 0, abi.encodeCall(coin.transfer, (stranger, 1000e18)));
        bytes32 digest = vault.digestOf(calls, 0, block.timestamp);
        vm.startPrank(user);
        // the thief has a post-quantum key of their own
        bytes memory theirs = _sign(pk2, digest);
        vm.expectRevert(XLaunchQuantumVault.WrongKey.selector);
        vault.execute(calls, block.timestamp, pk2, theirs);
        // and passes the real public key off with it
        vm.expectRevert(XLaunchQuantumVault.BadSignature.selector);
        vault.execute(calls, block.timestamp, pk, theirs);
        vm.expectRevert(XLaunchQuantumVault.BadSignature.selector);
        vault.execute(calls, block.timestamp, pk, new bytes(3309));
        vm.expectRevert(XLaunchQuantumVault.BadSignature.selector);
        vault.execute(calls, block.timestamp, pk, "");
        // or goes for the inside directly
        bytes memory proof = _proof(pk2);
        vm.expectRevert(XLaunchQuantumVault.OnlySelf.selector);
        vault.rotateKey(pk2, proof);
        vm.expectRevert(XLaunchQuantumVault.OnlySelf.selector);
        vault.setGuardian(user, 7 days);
        vm.expectRevert(XLaunchQuantumVault.OnlyGuardian.selector);
        vault.startRecovery(key2);
        vm.stopPrank();
        assertEq(coin.balanceOf(address(vault)), 1000e18);
    }

    function test_eachBatchRunsOnce() public {
        XLaunchQuantumVault.Call[] memory calls = _one(user, 1 ether, "");
        bytes32 digest = vault.digestOf(calls, 0, block.timestamp + 1 days);
        bytes memory sig = _sign(pk, digest);
        vault.execute(calls, block.timestamp + 1 days, pk, sig);
        vm.expectRevert(XLaunchQuantumVault.BadSignature.selector);
        vault.execute(calls, block.timestamp + 1 days, pk, sig);
        // a second good signature over the same words is not a second batch
        bytes memory other = _sign(pk, digest, 99);
        assertTrue(keccak256(other) != keccak256(sig));
        vm.expectRevert(XLaunchQuantumVault.BadSignature.selector);
        vault.execute(calls, block.timestamp + 1 days, pk, other);
        assertEq(address(vault).balance, 9 ether);
    }

    function test_notOnAnotherChain() public {
        XLaunchQuantumVault.Call[] memory calls = _one(user, 1 ether, "");
        bytes memory sig = _sign(pk, vault.digestOf(calls, 0, block.timestamp));
        vm.chainId(1952);
        vm.expectRevert(XLaunchQuantumVault.BadSignature.selector);
        vault.execute(calls, block.timestamp, pk, sig);
    }

    /// Two vaults can end up under one key, after a rotation. A batch for one
    /// must not run in the other.
    function test_notInAnotherVaultOfTheSameKey() public {
        XLaunchQuantumVault other = XLaunchQuantumVault(payable(factory.create(key2)));
        vm.deal(address(other), 10 ether);
        _run(
            other,
            pk2,
            _one(
                address(other),
                0,
                abi.encodeCall(
                    other.rotateKey, (pk, _sign(pk, _proofDigest(address(other), key2, key)))
                )
            )
        );
        assertEq(other.keyHash(), vault.keyHash());
        _run(vault, pk, _none()); // level the batch numbers
        assertEq(other.nonce(), vault.nonce());

        XLaunchQuantumVault.Call[] memory calls = _one(user, 1 ether, "");
        bytes memory sig = _sign(pk, vault.digestOf(calls, 1, block.timestamp));
        vm.expectRevert(XLaunchQuantumVault.BadSignature.selector);
        other.execute(calls, block.timestamp, pk, sig);
        vault.execute(calls, block.timestamp, pk, sig);
    }

    function test_deadline() public {
        uint256 deadline = vm.getBlockTimestamp() + 10 minutes;
        bytes memory sig = _sign(pk, vault.digestOf(_none(), 0, deadline));
        vm.warp(deadline + 1);
        vm.expectRevert(abi.encodeWithSelector(XLaunchQuantumVault.Expired.selector, deadline));
        vault.execute(_none(), deadline, pk, sig);
        // a later deadline is not what was signed
        vm.expectRevert(XLaunchQuantumVault.BadSignature.selector);
        vault.execute(_none(), deadline + 1, pk, sig);
        vm.warp(deadline);
        vault.execute(_none(), deadline, pk, sig);
    }

    function testFuzz_nothingCanBeChangedAfterSigning(
        address to,
        uint256 value,
        bytes calldata data,
        uint256 nonce,
        uint256 deadline
    ) public view {
        XLaunchQuantumVault.Call[] memory calls = _one(address(coin), 1, hex"aabb");
        bytes32 signed = vault.digestOf(calls, 5, 1000);
        XLaunchQuantumVault.Call[] memory changed = _one(to, value, data);
        bytes32 d = vault.digestOf(changed, nonce, deadline);
        assertEq(d, _executeDigest(address(vault), changed, nonce, deadline));
        bool same = to == address(coin) && value == 1 && keccak256(data) == keccak256(hex"aabb")
            && nonce == 5 && deadline == 1000;
        assertEq(d == signed, same);
    }

    function test_orderAndCountAreSigned() public {
        XLaunchQuantumVault.Call[] memory calls = _batch(user, 1, "", stranger, 2, "");
        bytes memory sig = _sign(pk, vault.digestOf(calls, 0, block.timestamp));
        XLaunchQuantumVault.Call[] memory swapped = _batch(stranger, 2, "", user, 1, "");
        vm.expectRevert(XLaunchQuantumVault.BadSignature.selector);
        vault.execute(swapped, block.timestamp, pk, sig);
        vm.expectRevert(XLaunchQuantumVault.BadSignature.selector);
        vault.execute(_one(user, 1, ""), block.timestamp, pk, sig);
    }

    function test_allOrNothing() public {
        XLaunchQuantumVault.Call[] memory calls = _batch(
            user, 1 ether, "", address(target), 0, abi.encodeCall(target.fail, (42))
        );
        bytes memory sig = _sign(pk, vault.digestOf(calls, 0, block.timestamp + 1 days));
        vm.expectRevert(abi.encodeWithSelector(Target.Nope.selector, 42));
        vault.execute(calls, block.timestamp + 1 days, pk, sig);
        assertEq(vault.nonce(), 0, "a failed batch is not spent");
        assertEq(user.balance, 5 ether);

        calls = _batch(user, 1 ether, "", address(target), 0, abi.encodeCall(target.failSilently, ()));
        sig = _sign(pk, vault.digestOf(calls, 0, block.timestamp));
        vm.expectRevert(abi.encodeWithSelector(XLaunchQuantumVault.CallFailed.selector, 1));
        vault.execute(calls, block.timestamp, pk, sig);
    }

    /// A batch that failed is on chain for everybody to read, and not used up.
    function test_aFailedBatchCanBeTriedAgainUntilItIsReplaced() public {
        uint256 deadline = vm.getBlockTimestamp() + 1 days;
        XLaunchQuantumVault.Call[] memory calls = _one(user, 11 ether, "");
        bytes memory sig = _sign(pk, vault.digestOf(calls, 0, deadline));
        vm.expectRevert(abi.encodeWithSelector(XLaunchQuantumVault.CallFailed.selector, 0));
        vault.execute(calls, deadline, pk, sig);
        uint256 snapshot = vm.snapshotState();

        // later there is enough, and somebody else hands the same batch in
        vm.deal(address(vault), 11 ether);
        vm.prank(stranger);
        vault.execute(calls, deadline, pk, sig);
        assertEq(user.balance, 16 ether, "it still only does what was signed");

        // unless the owner has taken it back by running another one
        vm.revertToState(snapshot);
        _run(vault, pk, _none());
        vm.deal(address(vault), 11 ether);
        vm.prank(stranger);
        vm.expectRevert(XLaunchQuantumVault.BadSignature.selector);
        vault.execute(calls, deadline, pk, sig);
    }

    function test_okbSentAlong() public {
        vm.prank(user);
        XLaunchQuantumVault.Call[] memory calls =
            _one(address(target), 2 ether, abi.encodeCall(target.hit, (3)));
        bytes memory sig = _sign(pk, vault.digestOf(calls, 0, block.timestamp));
        vm.prank(user);
        bytes[] memory results = vault.execute{value: 3 ether}(calls, block.timestamp, pk, sig);
        assertEq(abi.decode(results[0], (uint256)), 3);
        assertEq(target.got(), 2 ether);
        assertEq(address(vault).balance, 11 ether, "what is left stays in the vault");
    }

    /// Through the factory too: nothing may be left behind in it, because
    /// nothing could ever get it out.
    function test_okbSentAlongThroughTheFactory() public {
        (address at,) = factory.vaultOf(key2);
        XLaunchQuantumVault.Call[] memory calls = _one(address(target), 2 ether, "");
        uint256 deadline = vm.getBlockTimestamp();
        bytes memory sig = _sign(pk2, _executeDigest(at, calls, 0, deadline));
        vm.prank(user);
        factory.createAndExecute{value: 3 ether}(calls, deadline, pk2, sig);
        assertEq(target.got(), 2 ether);
        assertEq(at.balance, 1 ether);
        assertEq(address(factory).balance, 0);
        // and there is no other way in for it
        vm.prank(user);
        (bool ok,) = address(factory).call{value: 1}("");
        assertFalse(ok);
    }

    function test_cannotSpendWhatItDoesNotHave() public {
        XLaunchQuantumVault.Call[] memory calls = _one(user, 11 ether, "");
        bytes memory sig = _sign(pk, vault.digestOf(calls, 0, block.timestamp));
        vm.expectRevert(abi.encodeWithSelector(XLaunchQuantumVault.CallFailed.selector, 0));
        vault.execute(calls, block.timestamp, pk, sig);
    }

    /// Two batches signed ahead: the first calls a contract that holds the
    /// second. It has to wait its turn.
    function test_theNextBatchCannotRunInsideThisOne() public {
        Reenterer evil = new Reenterer();
        XLaunchQuantumVault.Call[] memory second = _one(stranger, 5 ether, "");
        bytes memory sig2 = _sign(pk, vault.digestOf(second, 1, block.timestamp));
        evil.load(address(vault), abi.encodeCall(vault.execute, (second, block.timestamp, pk, sig2)));

        XLaunchQuantumVault.Call[] memory first =
            _one(address(evil), 0, abi.encodeCall(evil.poke, ()));
        bytes memory sig1 = _sign(pk, vault.digestOf(first, 0, block.timestamp));
        vm.expectRevert(ReentrancyGuard.ReentrancyGuardReentrantCall.selector);
        vault.execute(first, block.timestamp, pk, sig1);

        // through the factory is no way around it
        evil.load(
            address(factory), abi.encodeCall(factory.createAndExecute, (second, block.timestamp, pk, sig2))
        );
        vm.expectRevert(ReentrancyGuard.ReentrancyGuardReentrantCall.selector);
        vault.execute(first, block.timestamp, pk, sig1);

        // in order they are fine
        _run(vault, pk, _none());
        vault.execute(second, block.timestamp, pk, sig2);
        assertEq(stranger.balance, 5 ether);
    }

    /// A vault may use the factory like anybody else, for some other key.
    function test_aVaultCanCreateAVault() public {
        _run(vault, pk, _one(address(factory), 0, abi.encodeCall(factory.create, (key2))));
        (, bool there) = factory.vaultOf(key2);
        assertTrue(there);
    }

    function test_unknownCallsAreRefused() public {
        (bool ok,) = address(vault).call(hex"deadbeef");
        assertFalse(ok);
        (ok,) = address(vault).staticcall(abi.encodeWithSignature("token0()"));
        assertFalse(ok, "a dividend coin would take it for a pool");
    }

    // ---------------------------------------------------------------- the key

    function test_rotateKey() public {
        bytes32 proof = vault.keyProofDigest(key2);
        assertEq(proof, _proofDigest(address(vault), key, key2), "the published definition is off");
        XLaunchQuantumVault.Call[] memory calls =
            _one(address(vault), 0, abi.encodeCall(vault.rotateKey, (pk2, _sign(pk2, proof))));
        bytes memory sig = _sign(pk, vault.digestOf(calls, 0, block.timestamp));
        vm.expectEmit(address(vault));
        emit XLaunchQuantumVault.KeyChanged(key, key2, false);
        vault.execute(calls, block.timestamp, pk, sig);

        assertEq(vault.keyHash(), key2);
        assertEq(vault.nonce(), 1);
        sig = _sign(pk, vault.digestOf(_none(), 1, block.timestamp));
        vm.expectRevert(XLaunchQuantumVault.WrongKey.selector);
        vault.execute(_none(), block.timestamp, pk, sig);
        _run(vault, pk2, _one(user, 1 ether, ""));

        // still found by the first key; the new one has a different vault of its own
        (address at,) = factory.vaultOf(key);
        assertEq(at, address(vault));
        (address fresh, bool there) = factory.vaultOf(key2);
        assertTrue(fresh != address(vault));
        assertFalse(there);
        sig = _sign(pk2, vault.digestOf(_none(), 2, block.timestamp));
        vm.expectRevert(XLaunchQuantumVault.BadSignature.selector);
        factory.createAndExecute(_none(), block.timestamp, pk2, sig);
    }

    function test_theOldKeyCannotGoOnInTheSameBatch() public {
        // rotating first and moving coins second is one signed batch: fine
        XLaunchQuantumVault.Call[] memory calls = _batch(
            address(vault),
            0,
            abi.encodeCall(vault.rotateKey, (pk2, _sign(pk2, vault.keyProofDigest(key2)))),
            user,
            1 ether,
            ""
        );
        _run(vault, pk, calls);
        assertEq(user.balance, 6 ether);
        assertEq(vault.keyHash(), key2);
    }

    function test_aKeyNobodyHoldsCannotTakeOver() public {
        // signed by the current key instead of the new one
        XLaunchQuantumVault.Call[] memory calls = _one(
            address(vault),
            0,
            abi.encodeCall(vault.rotateKey, (pk2, _sign(pk, vault.keyProofDigest(key2))))
        );
        bytes memory sig = _sign(pk, vault.digestOf(calls, 0, block.timestamp));
        vm.expectRevert(XLaunchQuantumVault.BadSignature.selector);
        vault.execute(calls, block.timestamp, pk, sig);

        // a key of the wrong length
        calls = _one(address(vault), 0, abi.encodeCall(vault.rotateKey, (hex"01", new bytes(3309))));
        sig = _sign(pk, vault.digestOf(calls, 0, block.timestamp));
        vm.expectRevert(XLaunchQuantumVault.BadSignature.selector);
        vault.execute(calls, block.timestamp, pk, sig);

        // the key it already has
        calls = _one(
            address(vault), 0, abi.encodeCall(vault.rotateKey, (pk, _sign(pk, vault.keyProofDigest(key))))
        );
        sig = _sign(pk, vault.digestOf(calls, 0, block.timestamp));
        vm.expectRevert(XLaunchQuantumVault.SameKey.selector);
        vault.execute(calls, block.timestamp, pk, sig);
        assertEq(vault.keyHash(), key);
    }

    function test_aProofIsForOneHandover() public {
        // made for another vault
        XLaunchQuantumVault other = XLaunchQuantumVault(payable(factory.create(keccak256(_pk(3)))));
        XLaunchQuantumVault.Call[] memory calls = _one(
            address(vault),
            0,
            abi.encodeCall(vault.rotateKey, (pk2, _sign(pk2, other.keyProofDigest(key2))))
        );
        bytes memory sig = _sign(pk, vault.digestOf(calls, 0, block.timestamp));
        vm.expectRevert(XLaunchQuantumVault.BadSignature.selector);
        vault.execute(calls, block.timestamp, pk, sig);

        // made to replace a different key
        bytes memory pk3 = _pk(3);
        bytes memory fromFirst = _sign(pk2, vault.keyProofDigest(key2));
        _run(
            vault,
            pk,
            _one(
                address(vault),
                0,
                abi.encodeCall(vault.rotateKey, (pk3, _sign(pk3, vault.keyProofDigest(keccak256(pk3)))))
            )
        );
        calls = _one(address(vault), 0, abi.encodeCall(vault.rotateKey, (pk2, fromFirst)));
        sig = _sign(pk3, vault.digestOf(calls, 1, block.timestamp));
        vm.expectRevert(XLaunchQuantumVault.BadSignature.selector);
        vault.execute(calls, block.timestamp, pk3, sig);
    }

    // --------------------------------------------------------------- guardian

    function test_guardianLimits() public {
        _setGuardian(guardian, 7 days);
        assertEq(vault.guardian(), guardian);
        assertEq(vault.delay(), 7 days);
        _setGuardian(guardian, 365 days);
        assertEq(vault.delay(), 365 days);

        uint64[4] memory bad = [uint64(0), 7 days - 1, 365 days + 1, type(uint64).max];
        for (uint256 i; i < 4; ++i) {
            XLaunchQuantumVault.Call[] memory calls =
                _one(address(vault), 0, abi.encodeCall(vault.setGuardian, (guardian, bad[i])));
            bytes memory sig = _sign(pk, vault.digestOf(calls, vault.nonce(), block.timestamp));
            vm.expectRevert(abi.encodeWithSelector(XLaunchQuantumVault.BadDelay.selector, bad[i]));
            vault.execute(calls, block.timestamp, pk, sig);
        }
        XLaunchQuantumVault.Call[] memory self =
            _one(address(vault), 0, abi.encodeCall(vault.setGuardian, (address(vault), 7 days)));
        bytes memory s = _sign(pk, vault.digestOf(self, vault.nonce(), block.timestamp));
        vm.expectRevert(XLaunchQuantumVault.BadGuardian.selector);
        vault.execute(self, block.timestamp, pk, s);

        _setGuardian(address(0), 30 days);
        assertEq(vault.guardian(), address(0));
        assertEq(vault.delay(), 0);
    }

    function test_withoutAGuardianThereIsNoRecovery() public {
        vm.prank(address(0));
        vm.expectRevert(XLaunchQuantumVault.OnlyGuardian.selector);
        vault.startRecovery(key2);
        bytes memory proof = _proof(pk2);
        vm.expectRevert(XLaunchQuantumVault.NoRecovery.selector);
        vault.finishRecovery(pk2, proof);
    }

    function test_recoverALostKey() public {
        _setGuardian(guardian, 14 days);
        uint64 readyAt = uint64(vm.getBlockTimestamp() + 14 days);
        vm.prank(guardian);
        vm.expectEmit(address(vault));
        emit XLaunchQuantumVault.RecoveryStarted(key2, readyAt);
        vault.startRecovery(key2);
        assertEq(vault.nextKeyHash(), key2);
        assertEq(vault.nextKeyAt(), readyAt);

        bytes memory proof = _sign(pk2, vault.keyProofDigest(key2));
        vm.warp(readyAt - 1);
        vm.expectRevert(abi.encodeWithSelector(XLaunchQuantumVault.RecoveryNotReady.selector, readyAt));
        vault.finishRecovery(pk2, proof);

        vm.warp(readyAt);
        // the guardian cannot slip in a different key at the end
        bytes memory pk3 = _pk(3);
        bytes memory proof3 = _proof(pk3);
        vm.prank(guardian);
        vm.expectRevert(XLaunchQuantumVault.WrongKey.selector);
        vault.finishRecovery(pk3, proof3);
        vm.expectRevert(XLaunchQuantumVault.BadSignature.selector);
        vault.finishRecovery(pk2, new bytes(3309));

        vm.expectEmit(address(vault));
        emit XLaunchQuantumVault.KeyChanged(key, key2, true);
        vm.prank(stranger); // the new key's signature is all it takes
        vault.finishRecovery(pk2, proof);
        assertEq(vault.keyHash(), key2);
        assertEq(vault.nextKeyAt(), 0);
        assertEq(vault.guardian(), guardian, "the guardian stays");

        vm.expectRevert(XLaunchQuantumVault.NoRecovery.selector);
        vault.finishRecovery(pk2, proof);
        _run(vault, pk2, _one(user, 10 ether, ""));
        assertEq(user.balance, 15 ether);
    }

    /// A guardian who mistyped costs time, not the vault.
    function test_aMistypedKeyCanBeProposedAgain() public {
        _setGuardian(guardian, 7 days);
        vm.startPrank(guardian);
        vault.startRecovery(keccak256("typo"));
        skip(30 days);
        vm.stopPrank();
        bytes memory proof = _sign(pk2, vault.keyProofDigest(key2));
        vm.expectRevert(XLaunchQuantumVault.WrongKey.selector);
        vault.finishRecovery(pk2, proof);
        vm.prank(guardian);
        vault.startRecovery(key2);
        vm.expectRevert(
            abi.encodeWithSelector(
                XLaunchQuantumVault.RecoveryNotReady.selector, uint64(vm.getBlockTimestamp() + 7 days)
            )
        );
        vault.finishRecovery(pk2, proof);
        skip(7 days);
        vault.finishRecovery(pk2, proof);
        assertEq(vault.keyHash(), key2);
    }

    function test_theGuardianCanTakeItBack() public {
        _setGuardian(guardian, 7 days);
        vm.startPrank(guardian);
        vm.expectRevert(XLaunchQuantumVault.NoRecovery.selector);
        vault.cancelRecovery();
        vault.startRecovery(key2);
        vm.expectEmit(address(vault));
        emit XLaunchQuantumVault.RecoveryCancelled(key2);
        vault.cancelRecovery();
        vm.expectRevert(XLaunchQuantumVault.ZeroKey.selector);
        vault.startRecovery(bytes32(0));
        vm.expectRevert(XLaunchQuantumVault.SameKey.selector);
        vault.startRecovery(key);
        vm.stopPrank();
        skip(30 days);
        bytes memory proof = _proof(pk2);
        vm.expectRevert(XLaunchQuantumVault.NoRecovery.selector);
        vault.finishRecovery(pk2, proof);
        vm.prank(stranger);
        vm.expectRevert(XLaunchQuantumVault.OnlyGuardian.selector);
        vault.cancelRecovery();
    }

    /// A thief took the guardian's wallet. The key only has to sign something.
    function test_aStolenGuardianIsStoppedByTheKey() public {
        _setGuardian(guardian, 7 days);
        vm.prank(guardian);
        vault.startRecovery(key2);
        skip(6 days);
        XLaunchQuantumVault.Call[] memory calls = _none();
        bytes memory sig = _sign(pk, vault.digestOf(calls, 1, block.timestamp));
        vm.expectEmit(address(vault));
        emit XLaunchQuantumVault.RecoveryCancelled(key2);
        vault.execute(calls, block.timestamp, pk, sig);
        assertEq(vault.nextKeyAt(), 0);
        skip(6 days);
        bytes memory proof = _proof(pk2);
        vm.expectRevert(XLaunchQuantumVault.NoRecovery.selector);
        vault.finishRecovery(pk2, proof);

        // the thief tries again; the owner is done with that guardian
        vm.prank(guardian);
        vault.startRecovery(key2);
        _setGuardian(address(0), 0);
        assertEq(vault.nextKeyAt(), 0);
        vm.prank(guardian);
        vm.expectRevert(XLaunchQuantumVault.OnlyGuardian.selector);
        vault.startRecovery(key2);
    }

    /// Even on the last second, and even after it, as long as nobody finished.
    function test_theKeyCanObjectUntilTheKeyIsChanged() public {
        _setGuardian(guardian, 7 days);
        vm.prank(guardian);
        vault.startRecovery(key2);
        skip(400 days);
        bytes memory proof = _proof(pk2);
        _run(vault, pk, _none());
        vm.expectRevert(XLaunchQuantumVault.NoRecovery.selector);
        vault.finishRecovery(pk2, proof);
    }

    function test_aFailedBatchDoesNotStopARecovery() public {
        _setGuardian(guardian, 7 days);
        vm.prank(guardian);
        vault.startRecovery(key2);
        XLaunchQuantumVault.Call[] memory calls =
            _one(address(target), 0, abi.encodeCall(target.fail, (1)));
        bytes memory sig = _sign(pk, vault.digestOf(calls, 1, block.timestamp));
        vm.expectRevert();
        vault.execute(calls, block.timestamp, pk, sig);
        assertEq(vault.nextKeyHash(), key2);
    }

    /// The batch that dismisses a guardian first calls the guardian, which uses
    /// the moment to propose a key. Nothing may be left of that.
    function test_aDismissedGuardianLeavesNothingBehind() public {
        Reenterer evil = new Reenterer();
        evil.load(address(vault), abi.encodeCall(vault.startRecovery, (key2)));
        _setGuardian(address(evil), 7 days);
        _run(
            vault,
            pk,
            _batch(
                address(evil),
                0,
                abi.encodeCall(evil.poke, ()),
                address(vault),
                0,
                abi.encodeCall(vault.setGuardian, (guardian, 7 days))
            )
        );
        assertEq(vault.guardian(), guardian);
        assertEq(vault.nextKeyAt(), 0);
        assertEq(vault.nextKeyHash(), 0);
    }

    function test_rotatingAlsoDropsAProposalMadeOnTheWay() public {
        Reenterer evil = new Reenterer();
        evil.load(address(vault), abi.encodeCall(vault.startRecovery, (keccak256("theirs"))));
        _setGuardian(address(evil), 7 days);
        _run(
            vault,
            pk,
            _batch(
                address(evil),
                0,
                abi.encodeCall(evil.poke, ()),
                address(vault),
                0,
                abi.encodeCall(vault.rotateKey, (pk2, _sign(pk2, vault.keyProofDigest(key2))))
            )
        );
        assertEq(vault.keyHash(), key2);
        assertEq(vault.nextKeyAt(), 0);
    }

    /// No elliptic curve anywhere: the guardian is another quantum vault.
    function test_aVaultCanGuardAVault() public {
        bytes memory pk3 = _pk(3);
        XLaunchQuantumVault keeper = XLaunchQuantumVault(payable(factory.create(keccak256(pk3))));
        _setGuardian(address(keeper), 30 days);
        _run(keeper, pk3, _one(address(vault), 0, abi.encodeCall(vault.startRecovery, (key2))));
        skip(30 days);
        vault.finishRecovery(pk2, _sign(pk2, vault.keyProofDigest(key2)));
        assertEq(vault.keyHash(), key2);
    }

    // ------------------------------------------------------------ our own coin

    /// A V3 coin caps every wallet at 2% for the first 366 blocks. A vault is a
    /// wallet like any other.
    function test_theAntiSnipeCapAppliesToVaults() public {
        XLaunchV3TokenV2 meme = new XLaunchV3TokenV2();
        uint256 supply = 1_000_000_000e18;
        meme.initialize("Meme", "MEME", "", user, address(0x10C), supply, 200, 366);
        meme.activateLimits();
        uint256 cap = supply / 50;
        meme.transfer(address(vault), cap);
        vm.expectRevert(XLaunchV3TokenV2.MaxWalletExceeded.selector);
        meme.transfer(address(vault), 1);
        // and coming out, for the wallet that receives
        _run(vault, pk, _one(address(meme), 0, abi.encodeCall(meme.transfer, (user, cap))));
        vm.roll(vm.getBlockNumber() + 366);
        meme.transfer(address(vault), cap * 10);
        assertEq(meme.balanceOf(address(vault)), cap * 10);
    }
}
