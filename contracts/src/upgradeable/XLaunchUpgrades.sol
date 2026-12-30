// SPDX-License-Identifier: MIT
pragma solidity ^0.8.26;

// =============================================================================
//   xlaunch.fun — memecoin launchpad on X Layer
//   https://xlaunch.fun   ·   https://x.com/xlaunchfun
// =============================================================================

import {XLaunchQuantumKeys} from "../quantum/XLaunchQuantumKeys.sol";
import {IXLaunchProxy} from "./XLaunchProxy.sol";

/**
 * @title XLaunchUpgrades
 * @notice Who runs the launchpad's contracts, and how their code is replaced.
 *
 *         The owner is meant to be a multisig. It owns the factories and the
 *         locker through this contract: they ask here who the owner is, so
 *         handing over this one hands over all of them. The list of keys, KEYS,
 *         has an owner of its own and has to be handed over as well: whoever
 *         keeps it can stop launches and choose the key that signs upgrades.
 *
 *         Settings that only shape future launches are the owner's to change at
 *         once, as they always were. Code is different, because new code can do
 *         anything, INCLUDING TAKE THE LIQUIDITY THE LOCKER HOLDS. So replacing
 *         it takes three things:
 *
 *           1. the owner proposes it, naming the exact code;
 *           2. the platform's post-quantum key signs the same proposal, so a
 *              broken or stolen set of ordinary wallets is not enough;
 *           3. it waits 48 hours in public view, and then has 7 days to be
 *              applied before it lapses.
 *
 *         If every platform key is lost, or the network's verifier is, the owner
 *         can go on without the signature, but then the wait is 14 days.
 */
contract XLaunchUpgrades {
    uint256 public constant WAIT = 48 hours;
    uint256 public constant WAIT_UNSIGNED = 14 days;
    uint256 public constant WINDOW = 7 days;

    /// @notice The public list of the platform's post-quantum keys.
    XLaunchQuantumKeys public immutable KEYS;

    struct Proposal {
        /// The new code; or, for a change of admin, the new admin.
        address target;
        /// The proposal hands the proxy to another admin instead of new code.
        bool admin;
        /// It came with the platform's post-quantum signature.
        bool signed;
        /// Zero while there is no proposal.
        uint64 readyAt;
        uint64 expiresAt;
        /// Hash of the target's code on the day it was proposed.
        bytes32 codeHash;
        /// Hash of the call to make right after the change.
        bytes32 dataHash;
    }

    bytes32 public constant PROPOSAL_TYPEHASH = keccak256(
        "XLaunchUpgrades.Proposal(uint256 chainId,address upgrades,uint256 nonce,address proxy,address target,bool admin,bytes32 codeHash,bytes32 dataHash,uint256 deadline)"
    );

    address public owner;
    address public pendingOwner;
    /// @notice Goes up with every proposal, so a signature works for one only.
    uint256 public nonce;
    mapping(address proxy => Proposal) private _proposals;

    event OwnershipTransferStarted(address indexed previousOwner, address indexed newOwner);
    event OwnershipTransferred(address indexed previousOwner, address indexed newOwner);
    /// @param data The call to make right after the change, in full, so anybody
    ///             can read what is coming.
    event Proposed(
        address indexed proxy,
        address indexed target,
        bool admin,
        bool signed,
        uint256 readyAt,
        uint256 expiresAt,
        bytes32 codeHash,
        bytes data
    );
    event Executed(address indexed proxy, address indexed target, bool admin);
    event Cancelled(address indexed proxy, address indexed target);

    error NotOwner();
    error NotPendingOwner();
    error NoOwner();
    error NoCode(address target);
    error BadSignature();
    error SignatureExpired(uint256 deadline);
    error NotAnUpgradesContract(address target);
    error NothingProposed();
    error TooEarly(uint256 readyAt);
    error Lapsed(uint256 expiresAt);
    error NotWhatWasProposed();

    modifier onlyOwner() {
        if (msg.sender != owner) revert NotOwner();
        _;
    }

    constructor(address owner_, XLaunchQuantumKeys keys) {
        if (owner_ == address(0)) revert NoOwner();
        if (address(keys).code.length == 0) revert NoCode(address(keys));
        KEYS = keys;
        owner = owner_;
        emit OwnershipTransferred(address(0), owner_);
    }

    // -------------------------------------------------------------------------
    //  Ownership
    // -------------------------------------------------------------------------

    /// @notice Offer the launchpad to a new owner, who has to accept. There is
    ///         no way to leave it without one.
    function transferOwnership(address newOwner) external onlyOwner {
        pendingOwner = newOwner;
        emit OwnershipTransferStarted(owner, newOwner);
    }

    function acceptOwnership() external {
        if (msg.sender != pendingOwner) revert NotPendingOwner();
        delete pendingOwner;
        emit OwnershipTransferred(owner, msg.sender);
        owner = msg.sender;
    }

    // -------------------------------------------------------------------------
    //  Changes of code
    // -------------------------------------------------------------------------

    /// @notice What the platform's key signs for the next proposal.
    /// @param  deadline Last second the proposal can be made with it.
    function proposalDigest(
        address proxy,
        address target,
        bool admin,
        bytes calldata data,
        uint256 deadline
    ) public view returns (bytes32) {
        return keccak256(
            abi.encode(
                PROPOSAL_TYPEHASH,
                block.chainid,
                address(this),
                nonce,
                proxy,
                target,
                admin,
                target.codehash,
                keccak256(data),
                deadline
            )
        );
    }

    /**
     * @notice Propose new code for `proxy`. Proposing again replaces the
     *         proposal before it and starts the wait anew.
     *
     * @param  data Called on the proxy right after the change; may be empty.
     * @param  key Fingerprint of the platform key that signed.
     * @param  deadline Last second the signature is good for a proposal, so one
     *             that was made and not used does not lie around for ever.
     * @param  sig Its ML-DSA-65 signature over `proposalDigest(proxy,
     *             implementation, false, data, deadline)`. Empty for the long
     *             wait; key and deadline are not looked at then.
     */
    function propose(
        address proxy,
        address implementation,
        bytes calldata data,
        bytes32 key,
        uint256 deadline,
        bytes calldata sig
    ) external onlyOwner {
        _propose(proxy, implementation, false, data, key, deadline, sig);
    }

    /// @notice Propose handing `proxy` to another admin contract: the way out
    ///         should this one ever need replacing. Same signature, same wait.
    ///         The new admin has to have a WAIT at least as long as ours: with
    ///         a bare multisig there, code could be replaced at once.
    function proposeAdmin(
        address proxy,
        address newAdmin,
        bytes32 key,
        uint256 deadline,
        bytes calldata sig
    ) external onlyOwner {
        _propose(proxy, newAdmin, true, msg.data[:0], key, deadline, sig);
    }

    function _propose(
        address proxy,
        address target,
        bool admin,
        bytes calldata data,
        bytes32 key,
        uint256 deadline,
        bytes calldata sig
    ) private {
        if (proxy.code.length == 0) revert NoCode(proxy);
        if (target.code.length == 0) revert NoCode(target);
        if (admin) {
            (bool ok, bytes memory wait) = target.staticcall(abi.encodeWithSignature("WAIT()"));
            if (!ok || wait.length != 32 || abi.decode(wait, (uint256)) < WAIT) {
                revert NotAnUpgradesContract(target);
            }
        }

        bool signed = sig.length != 0;
        if (signed && block.timestamp > deadline) revert SignatureExpired(deadline);
        if (
            signed
                && !KEYS.isPlatformSignature(
                    key, block.number, proposalDigest(proxy, target, admin, data, deadline), sig
                )
        ) revert BadSignature();
        ++nonce;

        uint256 readyAt = block.timestamp + (signed ? WAIT : WAIT_UNSIGNED);
        _proposals[proxy] = Proposal({
            target: target,
            admin: admin,
            signed: signed,
            readyAt: uint64(readyAt),
            expiresAt: uint64(readyAt + WINDOW),
            codeHash: target.codehash,
            dataHash: keccak256(data)
        });
        emit Proposed(
            proxy, target, admin, signed, readyAt, readyAt + WINDOW, target.codehash, data
        );
    }

    /// @notice Apply what was proposed for `proxy`, once its wait is over.
    /// @param  data The same call as in the proposal.
    function execute(address proxy, bytes calldata data) external onlyOwner {
        Proposal memory p = _proposals[proxy];
        if (p.readyAt == 0) revert NothingProposed();
        if (block.timestamp < p.readyAt) revert TooEarly(p.readyAt);
        if (block.timestamp > p.expiresAt) revert Lapsed(p.expiresAt);
        if (keccak256(data) != p.dataHash || p.target.codehash != p.codeHash) {
            revert NotWhatWasProposed();
        }

        delete _proposals[proxy];
        if (p.admin) IXLaunchProxy(proxy).changeAdmin(p.target);
        else IXLaunchProxy(proxy).upgradeToAndCall(p.target, data);
        emit Executed(proxy, p.target, p.admin);
    }

    /// @notice Drop what was proposed for `proxy`.
    function cancel(address proxy) external onlyOwner {
        address target = _proposals[proxy].target;
        if (target == address(0)) revert NothingProposed();
        delete _proposals[proxy];
        emit Cancelled(proxy, target);
    }

    /// @notice What is waiting for `proxy`; all zeroes when nothing is.
    function proposalOf(address proxy) external view returns (Proposal memory) {
        return _proposals[proxy];
    }
}
