// SPDX-License-Identifier: MIT
pragma solidity ^0.8.26;

import {ERC20} from "@openzeppelin/contracts/token/ERC20/ERC20.sol";

import {XLaunchQuantumKeys} from "../src/quantum/XLaunchQuantumKeys.sol";
import {XLaunchQuantumVault} from "../src/quantum/XLaunchQuantumVault.sol";
import {XLaunchQuantumVaultFactory} from "../src/quantum/XLaunchQuantumVaultFactory.sol";
import {QuantumBase} from "./QuantumBase.t.sol";

contract Token is ERC20 {
    constructor(address to) ERC20("Token", "T") {
        _mint(to, 1000e18);
    }
}

/**
 * Anybody, calling anything, in any order, with any arguments — and with the
 * vault's real public key at hand, because a public key is public. Without the
 * key's signature nothing about the vault may change.
 */
contract QuantumVaultInvariants is QuantumBase {
    XLaunchQuantumVaultFactory factory;
    XLaunchQuantumVault vault;
    Token token;
    bytes pk;
    address guardian = makeAddr("guardian");
    /// What went wrong, if anything did. Written down rather than reverted
    /// with: a revert in here would be rolled back and forgotten.
    string breach;

    function setUp() public {
        vm.warp(1_798_400_000);
        _installVerifier();
        factory = new XLaunchQuantumVaultFactory();
        pk = _pk(1);
        vault = XLaunchQuantumVault(payable(factory.create(keccak256(pk))));
        token = new Token(address(vault));
        vm.deal(address(vault), 10 ether);
        _run(vault, pk, _one(address(vault), 0, abi.encodeCall(vault.setGuardian, (guardian, 7 days))));

        // The vault is a clone, so its functions have to be named: from its own
        // 45 bytes of code Foundry cannot tell what it is.
        string[] memory as_ = new string[](1);
        as_[0] = "XLaunchQuantumVault";
        targetInterface(FuzzInterface(address(vault), as_));
        targetContract(address(factory));
        targetContract(address(this));
        bytes4[] memory mine = new bytes4[](3);
        mine[0] = this.tryExecute.selector;
        mine[1] = this.tryFinish.selector;
        mine[2] = this.guardianTries.selector;
        targetSelector(FuzzSelector(address(this), mine));
        // Only the vault may call the vault's own functions, and nobody can
        // send as it.
        excludeSender(address(vault));
    }

    /// The right key, a well-formed batch, and a signature made up on the spot.
    function tryExecute(address to, uint96 value, bytes calldata data, bytes32 head, bytes32 rest)
        external
    {
        bytes memory sig = new bytes(3309);
        assembly {
            mstore(add(sig, 0x20), head)
            mstore(add(sig, 0x40), rest)
        }
        vm.prank(msg.sender);
        try vault.execute(_one(to, value, data), type(uint256).max, pk, sig) {
            breach = "a made-up signature was accepted";
        } catch {}
    }

    function tryFinish(uint256 seed) external {
        bytes memory other = _pk(seed);
        bytes memory proof = _sign(other, vault.keyProofDigest(keccak256(other)));
        vm.prank(msg.sender);
        try vault.finishRecovery(other, proof) {
            breach = "a key took over before its time";
        } catch {}
    }

    /// The guardian may propose as much as it likes. The clock stands still
    /// here, so none of it may ever come true.
    function guardianTries(uint256 seed, bool back) external {
        vm.startPrank(guardian);
        if (back) {
            try vault.cancelRecovery() {} catch {}
        } else {
            // the vault's own key among them, which is refused
            try vault.startRecovery(keccak256(_pk(seed))) {} catch {}
        }
        vm.stopPrank();
    }

    /// forge-config: default.invariant.runs = 40
    /// forge-config: default.invariant.depth = 60
    function invariant_nothingMovesWithoutTheKey() public view {
        assertEq(breach, "");
        assertEq(vault.keyHash(), keccak256(pk));
        assertEq(vault.nonce(), 1);
        assertEq(vault.guardian(), guardian);
        assertEq(vault.delay(), 7 days);
        assertGe(address(vault).balance, 10 ether);
        assertEq(token.balanceOf(address(vault)), 1000e18);
        assertTrue(factory.isVault(address(vault)));
        XLaunchQuantumVault impl = XLaunchQuantumVault(payable(factory.VAULT()));
        assertEq(impl.keyHash(), bytes32(type(uint256).max));
        assertEq(impl.nonce(), 0);
    }
}

/**
 * The same vault with a guardian and a clock that runs. The key may only change
 * hands when the guardian asked for exactly that key, the whole wait has passed
 * and the old key has signed nothing since. And whoever has the key can always
 * use it.
 */
contract QuantumRecoveryInvariants is QuantumBase {
    XLaunchQuantumVaultFactory factory;
    XLaunchQuantumVault vault;
    address guardian = makeAddr("guardian");
    uint256 holder = 1;
    uint256 batches = 1;
    uint256 proposed;
    uint256 since;
    uint256 recovered;
    string breach;

    function setUp() public {
        vm.warp(1_798_400_000);
        _installVerifier();
        factory = new XLaunchQuantumVaultFactory();
        vault = XLaunchQuantumVault(payable(factory.create(keccak256(_pk(holder)))));
        vm.deal(address(vault), 10 ether);
        _run(vault, _pk(holder), _one(address(vault), 0, abi.encodeCall(vault.setGuardian, (guardian, 7 days))));

        targetContract(address(this));
        bytes4[] memory mine = new bytes4[](5);
        mine[0] = this.wait_.selector;
        mine[1] = this.propose.selector;
        mine[2] = this.takeBack.selector;
        mine[3] = this.sign.selector;
        mine[4] = this.finish.selector;
        targetSelector(FuzzSelector(address(this), mine));
    }

    function wait_(uint256 time) public {
        vm.warp(vm.getBlockTimestamp() + bound(time, 1 hours, 5 days));
    }

    function propose(uint256 seed) public {
        seed = bound(seed, 1, 5);
        vm.prank(guardian);
        try vault.startRecovery(keccak256(_pk(seed))) {
            if (seed == holder) breach = "the vault's own key was proposed";
            (proposed, since) = (seed, vm.getBlockTimestamp());
        } catch {
            if (seed != holder) breach = "the guardian was refused";
        }
    }

    function takeBack() public {
        vm.prank(guardian);
        try vault.cancelRecovery() {
            proposed = 0;
        } catch {}
    }

    /// An empty batch, which is all the key has to do.
    function sign() public {
        uint256 until = vm.getBlockTimestamp();
        bytes memory pk = _pk(holder);
        bytes memory sig = _sign(pk, vault.digestOf(_none(), vault.nonce(), until));
        try vault.execute(_none(), until, pk, sig) {
            ++batches;
            proposed = 0;
        } catch {
            breach = "the key was locked out";
        }
    }

    /// Anybody, with any key that signs its own proof.
    function finish(uint256 seed, bool right) public {
        seed = right && proposed != 0 ? proposed : bound(seed, 1, 5);
        bytes memory next = _pk(seed);
        bytes memory proof = _sign(next, vault.keyProofDigest(keccak256(next)));
        bool due = proposed != 0 && seed == proposed && vm.getBlockTimestamp() >= since + 7 days;
        try vault.finishRecovery(next, proof) {
            if (!due) breach = "a key took over that should not have";
            (holder, proposed) = (seed, 0);
            ++recovered;
        } catch {
            if (due) breach = "the recovery did not go through";
        }
    }

    /// The steps above do get as far as a recovery, so the rule is not empty.
    function test_theStepsReachARecovery() public {
        propose(2);
        wait_(5 days);
        finish(2, true);
        assertEq(recovered, 0);
        wait_(5 days);
        finish(2, true);
        assertEq(recovered, 1);
        sign();
        propose(3);
        wait_(5 days);
        sign();
        wait_(5 days);
        finish(3, false);
        assertEq(recovered, 1);
        invariant_theKeyChangesOnlyAfterTheWait();
    }

    /// forge-config: default.invariant.runs = 40
    /// forge-config: default.invariant.depth = 60
    function invariant_theKeyChangesOnlyAfterTheWait() public view {
        assertEq(breach, "");
        assertEq(vault.keyHash(), keccak256(_pk(holder)));
        assertEq(vault.nonce(), batches);
        assertEq(vault.guardian(), guardian);
        assertEq(address(vault).balance, 10 ether);
    }
}

/// The same for the lists: no stranger can add to the platform's, or touch a
/// wallet's, or take the contract.
contract QuantumKeysInvariants is QuantumBase {
    XLaunchQuantumKeys keys;
    address owner = makeAddr("owner");
    address wallet = makeAddr("wallet");
    bytes a;
    bytes b;
    string breach;

    function setUp() public {
        vm.warp(1_798_400_000);
        _installVerifier();
        keys = new XLaunchQuantumKeys(owner);
        a = _pk(1);
        b = _pk(2);
        bytes memory sig = _sign(a, keys.platformKeyDigest(0, keccak256(a)));
        vm.prank(owner);
        keys.publishPlatformKey(a, sig, 0, "");
        uint256 deadline = block.timestamp + 1;
        sig = _sign(b, keys.bindDigest(wallet, keccak256(b), 0, deadline));
        vm.prank(wallet);
        keys.bind(b, deadline, sig);

        targetContract(address(keys));
        targetContract(address(this));
        bytes4[] memory mine = new bytes4[](2);
        mine[0] = this.tryPublish.selector;
        mine[1] = this.tryCancelOrRotate.selector;
        targetSelector(FuzzSelector(address(this), mine));
        excludeSender(owner);
        excludeSender(wallet);
    }

    function tryPublish(uint256 seed) external {
        if (msg.sender == owner) return;
        bytes memory c = _pk(seed);
        bytes memory sig = _sign(c, keys.platformKeyDigest(keys.platformKeyCount(), keccak256(c)));
        vm.prank(msg.sender);
        try keys.publishPlatformKey(c, sig, 0, "") {
            breach = "a stranger published a platform key";
        } catch {}
    }

    function tryCancelOrRotate(uint256 seed) external {
        if (msg.sender == wallet) return;
        bytes memory c = _pk(seed);
        uint256 until = type(uint256).max;
        bytes32 d = keys.rotateDigest(wallet, keccak256(b), keccak256(c), keys.nonces(wallet), until);
        bytes memory sig = _sign(c, d);
        vm.startPrank(msg.sender);
        try keys.rotate(b, sig, c, sig, until) {
            breach = "a stranger rotated a key";
        } catch {}
        try keys.cancelRelease(wallet, b, until, sig) {
            breach = "a stranger spoke for a key";
        } catch {}
        vm.stopPrank();
    }

    /// forge-config: default.invariant.runs = 40
    /// forge-config: default.invariant.depth = 60
    function invariant_strangersChangeNothing() public view {
        assertEq(breach, "");
        assertEq(keys.owner(), owner);
        assertEq(keys.pendingOwner(), address(0));
        assertEq(keys.platformKeyCount(), 1);
        assertEq(keys.platformKey(0).fingerprint, keccak256(a));
        assertEq(keys.platformKey(0).revokedBlock, 0);
        assertEq(keys.keyOf(wallet), keccak256(b));
        assertEq(keys.bindingOf(wallet).endsAt, 0);
        assertEq(keys.nonces(wallet), 1);
        assertEq(keys.historyOf(wallet).length, 1);
    }
}
