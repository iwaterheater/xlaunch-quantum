// SPDX-License-Identifier: MIT
pragma solidity ^0.8.26;

// =============================================================================
//   xlaunch.fun — memecoin launchpad on X Layer
//   https://xlaunch.fun   ·   https://x.com/xlaunchfun
// =============================================================================

import {ReentrancyGuard} from "@openzeppelin/contracts/utils/ReentrancyGuard.sol";

import {MLDSA65} from "./MLDSA65.sol";

/**
 * @title XLaunchQuantumVault
 * @notice An address that only answers to an ML-DSA-65 key.
 *
 *         An ordinary wallet is one elliptic-curve key. Whoever has the key —
 *         a thief today, a large enough quantum computer some day — has
 *         everything in it. Coins sent here leave that world: nothing moves
 *         without a signature from the post-quantum key this vault was made
 *         for, and the wallet that sends the transaction is only paying the gas.
 *
 *         WHO CAN DO WHAT
 *
 *           - The quantum key: everything, through `execute`.
 *           - Anybody: hand in a batch the key has signed. They cannot change
 *             it, repeat it, or use it on another vault or another chain.
 *           - The guardian, only if the key appointed one: propose a new key,
 *             then wait. Any signed batch in the meantime cancels it.
 *           - XLaunch: nothing. There is no owner, no admin, no upgrade and no
 *             pause, here or in the factory.
 *
 *         A LOST KEY IS A LOST VAULT, UNLESS THERE IS A GUARDIAN
 *
 *         That is the honest price of "nobody else can". The guardian exists
 *         for people who would rather not pay it, and it is off until the key
 *         itself turns it on. A guardian who is an ordinary wallet brings back
 *         a little of the risk the vault is there to remove, with one
 *         difference that matters: stealing it buys the thief a waiting period
 *         of at least a week in which the real key only has to sign anything at
 *         all. A guardian can also be a second quantum vault, and then no
 *         elliptic curve is involved anywhere.
 *
 *         ONE CONTRACT, MANY VAULTS
 *
 *         Vaults are EIP-1167 clones of one implementation, made by the
 *         factory at an address that follows from the key. So the address is
 *         known before the vault exists, and coins can be sent to it before
 *         anybody has paid to create it.
 */
contract XLaunchQuantumVault is ReentrancyGuard {
    struct Call {
        address to;
        uint256 value;
        bytes data;
    }

    /// @dev What the key signs to run a batch. See `digestOf`.
    bytes32 public constant EXECUTE_TYPEHASH = keccak256(
        "XLaunchQuantumVault.Execute(uint256 chainId,address vault,uint256 nonce,uint256 deadline,bytes32 callsHash)"
    );
    /// @dev What a NEW key signs to take over. See `keyProofDigest`.
    bytes32 public constant KEY_PROOF_TYPEHASH = keccak256(
        "XLaunchQuantumVault.KeyProof(uint256 chainId,address vault,bytes32 currentKeyHash,bytes32 newKeyHash)"
    );

    /// @notice Shortest and longest wait a guardian's recovery can have.
    uint64 public constant MIN_DELAY = 7 days;
    uint64 public constant MAX_DELAY = 365 days;

    /// @dev Sits in the implementation's code, so every clone reads the same one.
    address public immutable FACTORY;

    /// @notice keccak256 of the 1952-byte public key this vault answers to.
    bytes32 public keyHash;
    /// @notice Number of the next batch. Each one is good exactly once.
    uint256 public nonce;

    /// @notice Who may propose a new key; zero for nobody.
    address public guardian;
    /// @notice How long a proposal has to wait, in seconds.
    uint64 public delay;

    /// @notice The key a guardian has proposed, and when it may take over.
    ///         Both zero when no recovery is under way.
    bytes32 public nextKeyHash;
    uint64 public nextKeyAt;

    error OnlyFactory();
    error OnlySelf();
    error OnlyGuardian();
    error AlreadyInitialized();
    error ZeroKey();
    error Expired(uint256 deadline);
    error WrongKey();
    error SameKey();
    error BadSignature();
    error CallFailed(uint256 index);
    error BadGuardian();
    error BadDelay(uint64 delay);
    error NoRecovery();
    error RecoveryNotReady(uint64 readyAt);

    event Executed(uint256 indexed nonce, address indexed submitter, bytes32 digest, uint256 calls);
    event KeyChanged(bytes32 indexed oldKeyHash, bytes32 indexed newKeyHash, bool byRecovery);
    event GuardianSet(address indexed guardian, uint64 delay);
    event RecoveryStarted(bytes32 indexed newKeyHash, uint64 readyAt);
    event RecoveryCancelled(bytes32 indexed newKeyHash);

    /**
     * @dev Runs once, for the implementation. It is locked by giving it a key
     *      hash nobody can have a key for: it is not a vault, only the code the
     *      vaults share.
     */
    constructor() {
        FACTORY = msg.sender;
        keyHash = bytes32(type(uint256).max);
    }

    /// @notice Called by the factory in the same transaction that creates the
    ///         clone, so there is no moment when a vault exists without a key.
    function initialize(bytes32 keyHash_) external {
        if (msg.sender != FACTORY) revert OnlyFactory();
        if (keyHash != bytes32(0)) revert AlreadyInitialized();
        if (keyHash_ == bytes32(0)) revert ZeroKey();
        keyHash = keyHash_;
    }

    modifier onlySelf() {
        if (msg.sender != address(this)) revert OnlySelf();
        _;
    }

    modifier onlyGuardian() {
        // The zero check matters: with no guardian set, nobody is the guardian.
        if (guardian == address(0) || msg.sender != guardian) revert OnlyGuardian();
        _;
    }

    // -------------------------------------------------------------------------
    //  Receiving
    // -------------------------------------------------------------------------

    /**
     * @dev Empty on purpose. Wrapped OKB pays out with a bare 2,300 gas, and a
     *      clone has already spent some of that finding its implementation, so
     *      even an event here could be the thing that makes a withdrawal fail.
     */
    receive() external payable {}

    /// @dev NFTs and Uniswap positions sent with the "safe" transfer ask the
    ///      receiver whether it can handle them. `execute` can move anything.
    function onERC721Received(address, address, uint256, bytes calldata)
        external
        pure
        returns (bytes4)
    {
        return this.onERC721Received.selector;
    }

    function onERC1155Received(address, address, uint256, uint256, bytes calldata)
        external
        pure
        returns (bytes4)
    {
        return this.onERC1155Received.selector;
    }

    function onERC1155BatchReceived(
        address,
        address,
        uint256[] calldata,
        uint256[] calldata,
        bytes calldata
    ) external pure returns (bytes4) {
        return this.onERC1155BatchReceived.selector;
    }

    /// @notice ERC-165: itself, ERC-721 receiver, ERC-1155 receiver.
    function supportsInterface(bytes4 id) external pure returns (bool) {
        return id == 0x01ffc9a7 || id == 0x150b7a02 || id == 0x4e2312e0;
    }

    // -------------------------------------------------------------------------
    //  Doing things
    // -------------------------------------------------------------------------

    /**
     * @notice What the key signs to run `calls` as batch number `nonce_`.
     *
     * @dev    The chain, the vault and the batch number are all in there, so a
     *         signature is good for one batch of one vault on one chain and for
     *         nothing else.
     */
    function digestOf(Call[] calldata calls, uint256 nonce_, uint256 deadline)
        public
        view
        returns (bytes32)
    {
        return keccak256(
            abi.encode(
                EXECUTE_TYPEHASH,
                block.chainid,
                address(this),
                nonce_,
                deadline,
                keccak256(abi.encode(calls))
            )
        );
    }

    /**
     * @notice Run a batch of calls the key has signed. All of them happen, or
     *         none do.
     *
     * @dev    WHO SENDS IT DOES NOT MATTER, and nothing here looks. The usual
     *         sender is the owner's ordinary wallet, because somebody has to
     *         pay the gas and the vault cannot. Another sender could only do
     *         what was signed, once.
     *
     *         They could choose WHEN, though, and that is worth knowing: a
     *         batch that failed on chain is public and still unused, so until
     *         its deadline anybody may try it again, at a moment that suits
     *         them. Sign short deadlines, sign swaps with a minimum they must
     *         return, and to take a signed batch back run any other one: the
     *         number they share is then gone.
     *
     *         The batch number moves before anything is called, and the whole
     *         function is closed to re-entry. The first is what stops a replay.
     *         The second is for people who sign two batches ahead: without it a
     *         contract called by the first could run the second in the middle
     *         of it, in an order nobody signed.
     *
     *         The number is what counts as spent, not the signature. ML-DSA can
     *         produce many good signatures over the same words, so a list of
     *         "used signatures" would be no protection at all.
     *
     *         OKB sent along lands in the vault first and is not refunded: what
     *         the batch does not spend stays the vault's.
     *
     *         An empty batch is allowed. It is how a key says "I am here",
     *         which is all it takes to stop a recovery.
     *
     * @return results What each call returned, in order.
     */
    function execute(Call[] calldata calls, uint256 deadline, bytes calldata pk, bytes calldata sig)
        external
        payable
        nonReentrant
        returns (bytes[] memory results)
    {
        if (block.timestamp > deadline) revert Expired(deadline);
        if (keccak256(pk) != keyHash) revert WrongKey();

        uint256 current = nonce;
        bytes32 digest = digestOf(calls, current, deadline);
        if (!MLDSA65.verify(pk, sig, digest)) revert BadSignature();

        nonce = current + 1;
        _dropRecovery();
        emit Executed(current, msg.sender, digest, calls.length);

        results = new bytes[](calls.length);
        for (uint256 i; i < calls.length; ++i) {
            (bool ok, bytes memory out) = calls[i].to.call{value: calls[i].value}(calls[i].data);
            if (!ok) {
                // Passed on word for word, so a failed swap reads as the
                // router's own reason rather than as something wrong here.
                if (out.length == 0) revert CallFailed(i);
                assembly ("memory-safe") {
                    revert(add(out, 0x20), mload(out))
                }
            }
            results[i] = out;
        }
    }

    // -------------------------------------------------------------------------
    //  Changing the key and the guardian — only through a signed batch
    // -------------------------------------------------------------------------

    /**
     * @notice What a new key signs to show that somebody holds it.
     *
     * @dev    Without this, one wrong character in a fingerprint would hand the
     *         vault to a key that does not exist, and that is not a mistake
     *         anybody can undo. It names the key being replaced, so a proof made
     *         for one handover cannot be used for a different one.
     */
    function keyProofDigest(bytes32 newKeyHash) public view returns (bytes32) {
        return keccak256(
            abi.encode(KEY_PROOF_TYPEHASH, block.chainid, address(this), keyHash, newKeyHash)
        );
    }

    /**
     * @notice Hand the vault to another key. Called by the vault itself, so
     *         only as part of a batch the current key has signed.
     *
     * @dev    The vault keeps its address. The factory's `vaultOf` goes by the
     *         key a vault was MADE for and does not follow it to the new one:
     *         whoever rotates has to remember the address.
     */
    function rotateKey(bytes calldata newPk, bytes calldata newSig) external onlySelf {
        _changeKey(newPk, newSig, false);
    }

    /**
     * @notice Appoint, replace or dismiss the guardian. Only through a batch.
     * @param newGuardian Zero dismisses the guardian, and the delay with it.
     * @param newDelay How long a recovery has to wait: a week to a year.
     */
    function setGuardian(address newGuardian, uint64 newDelay) external onlySelf {
        if (newGuardian == address(0)) {
            newDelay = 0;
        } else {
            // A vault guarding itself would need the lost key to recover the
            // lost key. Refused so nobody believes they are covered.
            if (newGuardian == address(this)) revert BadGuardian();
            if (newDelay < MIN_DELAY || newDelay > MAX_DELAY) revert BadDelay(newDelay);
        }
        guardian = newGuardian;
        delay = newDelay;
        // The batch has already dropped any pending recovery — but a call
        // earlier in the same batch may have let the old guardian start
        // another. A dismissed guardian must not leave one behind.
        _dropRecovery();
        emit GuardianSet(newGuardian, newDelay);
    }

    // -------------------------------------------------------------------------
    //  Recovery
    // -------------------------------------------------------------------------

    /**
     * @notice The guardian proposes the fingerprint of a new key and the clock
     *         starts. Proposing again replaces the proposal and restarts it.
     */
    function startRecovery(bytes32 newKeyHash) external onlyGuardian {
        if (newKeyHash == bytes32(0)) revert ZeroKey();
        if (newKeyHash == keyHash) revert SameKey();
        uint64 readyAt = uint64(block.timestamp) + delay;
        nextKeyHash = newKeyHash;
        nextKeyAt = readyAt;
        emit RecoveryStarted(newKeyHash, readyAt);
    }

    /// @notice The guardian takes a proposal back.
    function cancelRecovery() external onlyGuardian {
        if (nextKeyAt == 0) revert NoRecovery();
        _dropRecovery();
    }

    /**
     * @notice After the wait, the proposed key takes over by proving itself.
     *
     * @dev    Anybody may send it. The guardian has already said which key, the
     *         old key has had its whole waiting period to object, and the new
     *         key's signature is the only thing still missing — so the person
     *         who made the new key can finish on their own, and a guardian who
     *         mistyped the fingerprint has cost everybody some time and nothing
     *         else.
     */
    function finishRecovery(bytes calldata newPk, bytes calldata newSig) external {
        uint64 readyAt = nextKeyAt;
        if (readyAt == 0) revert NoRecovery();
        if (block.timestamp < readyAt) revert RecoveryNotReady(readyAt);
        if (keccak256(newPk) != nextKeyHash) revert WrongKey();
        _changeKey(newPk, newSig, true);
    }

    // -------------------------------------------------------------------------

    function _changeKey(bytes calldata newPk, bytes calldata newSig, bool byRecovery) private {
        bytes32 oldKeyHash = keyHash;
        bytes32 newKeyHash = keccak256(newPk);
        if (newKeyHash == oldKeyHash) revert SameKey();
        if (!MLDSA65.verify(newPk, newSig, keyProofDigest(newKeyHash))) revert BadSignature();

        keyHash = newKeyHash;
        if (byRecovery) {
            delete nextKeyHash;
            delete nextKeyAt;
        } else {
            _dropRecovery();
        }
        emit KeyChanged(oldKeyHash, newKeyHash, byRecovery);
    }

    function _dropRecovery() private {
        if (nextKeyAt == 0) return;
        emit RecoveryCancelled(nextKeyHash);
        delete nextKeyHash;
        delete nextKeyAt;
    }
}
