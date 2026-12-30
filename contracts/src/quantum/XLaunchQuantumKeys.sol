// SPDX-License-Identifier: MIT
pragma solidity ^0.8.26;

// =============================================================================
//   xlaunch.fun — memecoin launchpad on X Layer
//   https://xlaunch.fun   ·   https://x.com/xlaunchfun
// =============================================================================

import {Ownable} from "@openzeppelin/contracts/access/Ownable.sol";

import {MLDSA65} from "./MLDSA65.sol";

/**
 * @dev One public key, kept as the code of a contract that does nothing.
 *
 *      Storing 1,952 bytes as code costs about a third of what storage slots
 *      would. The leading zero byte is a STOP, so calling the contract does
 *      nothing, and it also keeps the first byte away from 0xEF, which the EVM
 *      refuses to deploy.
 */
contract QuantumKeyStore {
    constructor(bytes memory pk) {
        bytes memory code = abi.encodePacked(hex"00", pk);
        assembly ("memory-safe") {
            return(add(code, 0x20), mload(code))
        }
    }
}

/**
 * @title XLaunchQuantumKeys
 * @notice Who signs with which post-quantum key, since when — written where
 *         nobody can rewrite it.
 *
 *         Two lists, for two questions people will ask years from now.
 *
 *         1. DID XLAUNCH REALLY APPROVE THIS LAUNCH?
 *
 *            The platform signs the terms of a launch with ML-DSA-65. That
 *            signature is only worth something if everybody can find out which
 *            key was the platform's ON THE DAY OF THE LAUNCH. So the keys live
 *            here in full, each with the block it counts from, and publishing a
 *            new one never touches the old ones.
 *
 *            The list answers through a plain read rather than through events:
 *            the public X Layer RPC only searches a hundred blocks of events at
 *            a time, and a check that needs an archive node is a check nobody
 *            makes.
 *
 *         2. WHOSE WALLET IS THIS?
 *
 *            A wallet can name the post-quantum key of its owner. Today that
 *            proves little that the wallet could not prove alone. The value is
 *            in the DATE: once elliptic-curve signatures can be forged, anybody
 *            may be able to act as the wallet, but nobody can go back and have
 *            named their own key in 2026.
 *
 *            For that to hold, a stolen wallet must not be able to swap the key
 *            quietly. It cannot: replacing it takes the old key's signature, and
 *            letting go of a lost one takes thirty days in which the old key can
 *            say no. Nothing is ever deleted either, and an entry that came in
 *            without the consent of the one before it says so.
 *
 *         Both lists hold statements, not money. Nothing here can move a coin.
 */
contract XLaunchQuantumKeys is Ownable {
    // =========================================================================
    //  The platform's keys
    // =========================================================================

    struct PlatformKey {
        bytes32 fingerprint;
        /// Where the full key is kept, see QuantumKeyStore.
        address store;
        /// First block it counts for.
        uint40 fromBlock;
        /// First block it no longer counts for; zero while it still does.
        uint40 revokedBlock;
        /// A key that counted at the time signed for this one.
        bool handover;
        /// First second it counts for.
        uint40 fromTime;
    }

    /// @notice A platform key as the views return it.
    struct PlatformKeyInfo {
        uint256 index;
        bytes32 fingerprint;
        uint256 fromBlock;
        uint256 revokedBlock;
        bool handover;
        uint256 fromTime;
        bytes publicKey;
    }

    /**
     * @notice How long a key waits before it counts when no key in service
     *         signed for it: a week by the clock AND this many blocks, which is
     *         a week at X Layer's one block a second. Blocks alone would let a
     *         faster chain shorten the wait.
     *
     *         These keys open launches and changes of code. Without the wait,
     *         whoever got hold of the owner's wallet could publish a key of
     *         their own and use it the same minute. The very first key has none
     *         before it and counts at once.
     */
    uint256 public constant UNVOUCHED_WAIT_BLOCKS = 604_800;
    uint256 public constant UNVOUCHED_WAIT = 7 days;

    bytes32 public constant PLATFORM_KEY_TYPEHASH = keccak256(
        "XLaunchQuantumKeys.PlatformKey(uint256 chainId,address registry,uint256 index,bytes32 fingerprint)"
    );

    PlatformKey[] private _platformKeys;
    /// @dev Position in the list plus one, so zero can mean "never published".
    mapping(bytes32 fingerprint => uint256) private _platformIndex;

    event PlatformKeyPublished(
        uint256 indexed index, bytes32 indexed fingerprint, uint256 fromBlock, bool handover, address store
    );
    event PlatformKeyRevoked(uint256 indexed index, bytes32 indexed fingerprint, uint256 fromBlock);

    error BadSignature();
    error KeyAlreadyPublished(uint256 index);
    error UnknownPlatformKey();
    error AlreadyRevoked();
    error NothingToHandOver();
    error NoPlatformKey(uint256 blockNumber);

    /// @notice What a platform key signs to enter the list as number `index`.
    function platformKeyDigest(uint256 index, bytes32 fingerprint) public view returns (bytes32) {
        return keccak256(
            abi.encode(PLATFORM_KEY_TYPEHASH, block.chainid, address(this), index, fingerprint)
        );
    }

    /**
     * @notice Publish the platform's next key. It counts from this block on if
     *         a key in service signed for it, and after a week otherwise.
     *
     * @dev    The new key signs for itself, so a mistyped one cannot get in.
     *
     *         `voucherSig` is a key that counts now signing the same digest. Any
     *         of them will do, not only the newest: with a spare on the list,
     *         the working key can still bring in its successor. It is optional,
     *         because keys can be lost, and it is recorded either way: an ECDSA
     *         wallet owns this contract, and if that wallet is ever broken, a
     *         key it publishes alone will be the one entry in the list that no
     *         earlier key vouched for.
     *
     *         Older keys go on counting until they are revoked. A launch signed
     *         a moment before the change is still a launch the platform signed.
     *
     * @param  pk 1952-byte ML-DSA-65 public key.
     * @param  sig Its signature over `platformKeyDigest(platformKeyCount(), keccak256(pk))`.
     * @param  voucher Number of the key that signs for the new one; not looked at
     *             when `voucherSig` is empty.
     * @param  voucherSig That key's signature over the same, or empty.
     */
    function publishPlatformKey(
        bytes calldata pk,
        bytes calldata sig,
        uint256 voucher,
        bytes calldata voucherSig
    ) external onlyOwner returns (uint256 index) {
        bytes32 fingerprint = keccak256(pk);
        // A revoked key must not come back as a fresh one either.
        uint256 seen = _platformIndex[fingerprint];
        if (seen != 0) revert KeyAlreadyPublished(seen - 1);

        index = _platformKeys.length;
        bytes32 digest = platformKeyDigest(index, fingerprint);
        if (!MLDSA65.verify(pk, sig, digest)) revert BadSignature();

        bool handover;
        if (voucherSig.length != 0) {
            if (voucher >= index) revert NothingToHandOver();
            PlatformKey storage previous = _platformKeys[voucher];
            // A key that was taken out of service has nothing left to give, and
            // one that does not count yet has nothing to give so far.
            if (!_countsAt(previous, block.number)) revert NothingToHandOver();
            if (!MLDSA65.verifyStored(_load(previous.store), voucherSig, digest)) {
                revert BadSignature();
            }
            handover = true;
        }

        bool atOnce = handover || index == 0;
        uint256 fromBlock = atOnce ? block.number : block.number + UNVOUCHED_WAIT_BLOCKS;
        uint256 fromTime = atOnce ? block.timestamp : block.timestamp + UNVOUCHED_WAIT;
        address store = address(new QuantumKeyStore(pk));
        _platformKeys.push(
            PlatformKey({
                fingerprint: fingerprint,
                store: store,
                fromBlock: uint40(fromBlock),
                revokedBlock: 0,
                handover: handover,
                fromTime: uint40(fromTime)
            })
        );
        _platformIndex[fingerprint] = index + 1;
        emit PlatformKeyPublished(index, fingerprint, fromBlock, handover, store);
    }

    /**
     * @notice Take a key out of service: it does not count for launches from
     *         this block on.
     *
     * @dev    Never further back than this block. One that went through earlier
     *         in the very same block shows as unsigned afterwards: the list goes
     *         by block. Launches it signed in blocks before stay signed, and that
     *         has to be out of the platform's own reach too, or the list would
     *         be a list of launches XLaunch still likes. To swap a leaked key
     *         without a gap, publish the next one first and revoke this second.
     */
    function revokePlatformKey(uint256 index) external onlyOwner {
        if (index >= _platformKeys.length) revert UnknownPlatformKey();
        PlatformKey storage k = _platformKeys[index];
        if (k.revokedBlock != 0) revert AlreadyRevoked();
        k.revokedBlock = uint40(block.number);
        emit PlatformKeyRevoked(index, k.fingerprint, block.number);
    }

    function platformKeyCount() external view returns (uint256) {
        return _platformKeys.length;
    }

    /// @notice One key of the list, in full.
    function platformKey(uint256 index) public view returns (PlatformKeyInfo memory) {
        if (index >= _platformKeys.length) revert UnknownPlatformKey();
        PlatformKey storage k = _platformKeys[index];
        return PlatformKeyInfo({
            index: index,
            fingerprint: k.fingerprint,
            fromBlock: k.fromBlock,
            revokedBlock: k.revokedBlock,
            handover: k.handover,
            fromTime: k.fromTime,
            publicKey: _load(k.store)
        });
    }

    /// @notice The newest key that counted at `blockNumber`: the one a launch in
    ///         that block should be signed with.
    function platformKeyAt(uint256 blockNumber) external view returns (PlatformKeyInfo memory) {
        for (uint256 i = _platformKeys.length; i != 0; --i) {
            if (_countsAt(_platformKeys[i - 1], blockNumber)) return platformKey(i - 1);
        }
        revert NoPlatformKey(blockNumber);
    }

    /// @notice Find a key by its fingerprint. Fails if it was never published.
    function platformKeyByFingerprint(bytes32 fingerprint)
        external
        view
        returns (PlatformKeyInfo memory)
    {
        uint256 i = _platformIndex[fingerprint];
        if (i == 0) revert UnknownPlatformKey();
        return platformKey(i - 1);
    }

    /**
     * @notice The whole check of a launch permit in one read: was this key the
     *         platform's at that block, and did it sign this digest?
     *
     * @dev    By fingerprint rather than by "the key at that block": two keys
     *         count at once while one takes over from the other, and a permit
     *         names the one that signed it.
     */
    function isPlatformSignature(
        bytes32 fingerprint,
        uint256 blockNumber,
        bytes32 digest,
        bytes calldata sig
    ) external view returns (bool) {
        uint256 i = _platformIndex[fingerprint];
        if (i == 0) return false;
        PlatformKey storage k = _platformKeys[i - 1];
        return _countsAt(k, blockNumber) && MLDSA65.verifyStored(_load(k.store), sig, digest);
    }

    /// @dev Until `fromTime` has come the key counts for no block at all.
    function _countsAt(PlatformKey storage k, uint256 blockNumber) private view returns (bool) {
        return k.fromBlock <= blockNumber && (k.revokedBlock == 0 || blockNumber < k.revokedBlock)
            && k.fromTime <= block.timestamp;
    }

    /// @dev The key without the STOP byte in front of it.
    function _load(address store) private view returns (bytes memory pk) {
        pk = new bytes(MLDSA65.PUBLIC_KEY_LENGTH);
        assembly ("memory-safe") {
            extcodecopy(store, add(pk, 0x20), 1, mload(pk))
        }
    }

    // =========================================================================
    //  Wallets and their keys
    // =========================================================================

    struct Binding {
        bytes32 fingerprint;
        /// When the wallet named the key, by the clock and by the chain.
        uint64 boundAt;
        uint64 boundBlock;
        /// When it stopped, or will stop, being the wallet's key. Zero while
        /// nothing is planned. In the future while a release is waiting.
        uint64 endsAt;
        /// The key before it signed for this one. False for a wallet's first
        /// key, which has none before it, and for one that followed a release.
        bool handover;
    }

    /// @notice How long a wallet waits before it is rid of a key that does not
    ///         sign for its own replacement.
    uint64 public constant RELEASE_DELAY = 30 days;

    bytes32 public constant BIND_TYPEHASH = keccak256(
        "XLaunchQuantumKeys.Bind(uint256 chainId,address registry,address wallet,bytes32 fingerprint,uint256 nonce,uint256 deadline)"
    );
    bytes32 public constant ROTATE_TYPEHASH = keccak256(
        "XLaunchQuantumKeys.Rotate(uint256 chainId,address registry,address wallet,bytes32 oldFingerprint,bytes32 newFingerprint,uint256 nonce,uint256 deadline)"
    );
    bytes32 public constant KEEP_TYPEHASH = keccak256(
        "XLaunchQuantumKeys.Keep(uint256 chainId,address registry,address wallet,bytes32 fingerprint,uint256 nonce,uint256 deadline)"
    );

    mapping(address wallet => Binding[]) private _bindings;
    /// @notice Goes up with every signature used for a wallet, so none works twice.
    mapping(address wallet => uint256) public nonces;

    event Bound(address indexed wallet, bytes32 indexed fingerprint, bool handover);
    event ReleaseStarted(address indexed wallet, bytes32 indexed fingerprint, uint64 endsAt);
    event ReleaseCancelled(address indexed wallet, bytes32 indexed fingerprint);

    error Expired(uint256 deadline);
    error AlreadyBound(bytes32 fingerprint);
    error NotBound();
    error WrongKey();
    error SameKey();
    error ReleaseWaiting(uint64 endsAt);
    error NoReleaseWaiting();

    /// @notice What a key signs to become the key of `wallet`.
    function bindDigest(address wallet, bytes32 fingerprint, uint256 nonce, uint256 deadline)
        public
        view
        returns (bytes32)
    {
        return keccak256(
            abi.encode(
                BIND_TYPEHASH, block.chainid, address(this), wallet, fingerprint, nonce, deadline
            )
        );
    }

    /// @notice What the old key and the new key both sign for a replacement.
    function rotateDigest(
        address wallet,
        bytes32 oldFingerprint,
        bytes32 newFingerprint,
        uint256 nonce,
        uint256 deadline
    ) public view returns (bytes32) {
        return keccak256(
            abi.encode(
                ROTATE_TYPEHASH,
                block.chainid,
                address(this),
                wallet,
                oldFingerprint,
                newFingerprint,
                nonce,
                deadline
            )
        );
    }

    /// @notice What a key signs to refuse being let go.
    function keepDigest(address wallet, bytes32 fingerprint, uint256 nonce, uint256 deadline)
        public
        view
        returns (bytes32)
    {
        return keccak256(
            abi.encode(
                KEEP_TYPEHASH, block.chainid, address(this), wallet, fingerprint, nonce, deadline
            )
        );
    }

    /**
     * @notice Name the post-quantum key of the calling wallet.
     *
     * @dev    Both sides agree in one transaction: the wallet by sending it, the
     *         key by signing the wallet's address. So nobody can claim a key
     *         they do not hold, and nobody's key can be attached to a wallet
     *         they did not choose.
     *
     *         Only for a wallet with no key right now. One key may stand behind
     *         several wallets.
     */
    function bind(bytes calldata pk, uint256 deadline, bytes calldata sig) external {
        if (block.timestamp > deadline) revert Expired(deadline);
        bytes32 current = keyOf(msg.sender);
        if (current != bytes32(0)) revert AlreadyBound(current);

        bytes32 fingerprint = keccak256(pk);
        bytes32 digest = bindDigest(msg.sender, fingerprint, nonces[msg.sender]++, deadline);
        if (!MLDSA65.verify(pk, sig, digest)) revert BadSignature();
        _add(msg.sender, fingerprint, false);
    }

    /**
     * @notice Replace the key of the calling wallet, with the old key's consent.
     *
     * @dev    Three proofs: the wallet sends it, the old key signs, the new key
     *         signs. A thief with the wallet lacks the old key; a thief with the
     *         old key lacks the wallet. It also settles a release that is
     *         waiting, since the key it was about has now agreed to go.
     */
    function rotate(
        bytes calldata oldPk,
        bytes calldata oldSig,
        bytes calldata newPk,
        bytes calldata newSig,
        uint256 deadline
    ) external {
        if (block.timestamp > deadline) revert Expired(deadline);
        Binding storage b = _live(msg.sender);
        bytes32 oldFingerprint = keccak256(oldPk);
        if (oldFingerprint != b.fingerprint) revert WrongKey();
        bytes32 newFingerprint = keccak256(newPk);
        if (newFingerprint == oldFingerprint) revert SameKey();

        bytes32 digest = rotateDigest(
            msg.sender, oldFingerprint, newFingerprint, nonces[msg.sender]++, deadline
        );
        if (!MLDSA65.verify(oldPk, oldSig, digest)) revert BadSignature();
        if (!MLDSA65.verify(newPk, newSig, digest)) revert BadSignature();

        b.endsAt = uint64(block.timestamp);
        _add(msg.sender, newFingerprint, true);
    }

    /**
     * @notice Let go of a key that is lost. Takes effect after thirty days,
     *         unless the key turns up and objects.
     *
     * @dev    This is the one thing the wallet can do alone, so it is the one a
     *         thief would try. Hence the wait, hence `cancelRelease` for the
     *         key, and hence the entry that follows being marked as one the old
     *         key did not sign for.
     */
    function startRelease() external {
        Binding storage b = _live(msg.sender);
        if (b.endsAt != 0) revert ReleaseWaiting(b.endsAt);
        uint64 endsAt = uint64(block.timestamp) + RELEASE_DELAY;
        b.endsAt = endsAt;
        emit ReleaseStarted(msg.sender, b.fingerprint, endsAt);
    }

    /**
     * @notice The key refuses to be let go. Anybody can hand its signature in,
     *         because the wallet may no longer be in the owner's hands.
     */
    function cancelRelease(address wallet, bytes calldata pk, uint256 deadline, bytes calldata sig)
        external
    {
        if (block.timestamp > deadline) revert Expired(deadline);
        Binding storage b = _live(wallet);
        if (b.endsAt == 0) revert NoReleaseWaiting();
        bytes32 fingerprint = keccak256(pk);
        if (fingerprint != b.fingerprint) revert WrongKey();

        bytes32 digest = keepDigest(wallet, fingerprint, nonces[wallet]++, deadline);
        if (!MLDSA65.verify(pk, sig, digest)) revert BadSignature();
        b.endsAt = 0;
        emit ReleaseCancelled(wallet, fingerprint);
    }

    /// @notice Fingerprint of the wallet's key right now; zero if it has none.
    function keyOf(address wallet) public view returns (bytes32) {
        return bindingOf(wallet).fingerprint;
    }

    /// @notice The wallet's binding right now; all zeros if it has none.
    function bindingOf(address wallet) public view returns (Binding memory b) {
        uint256 n = _bindings[wallet].length;
        if (n == 0) return b;
        Binding memory last = _bindings[wallet][n - 1];
        if (last.endsAt == 0 || block.timestamp < last.endsAt) return last;
    }

    /// @notice Every key the wallet has ever named, oldest first.
    function historyOf(address wallet) external view returns (Binding[] memory) {
        return _bindings[wallet];
    }

    /// @dev The binding in force, for changing. Fails when there is none.
    function _live(address wallet) private view returns (Binding storage b) {
        uint256 n = _bindings[wallet].length;
        if (n == 0) revert NotBound();
        b = _bindings[wallet][n - 1];
        if (b.endsAt != 0 && block.timestamp >= b.endsAt) revert NotBound();
    }

    function _add(address wallet, bytes32 fingerprint, bool handover) private {
        _bindings[wallet].push(
            Binding({
                fingerprint: fingerprint,
                boundAt: uint64(block.timestamp),
                boundBlock: uint64(block.number),
                endsAt: 0,
                handover: handover
            })
        );
        emit Bound(wallet, fingerprint, handover);
    }

    // =========================================================================
    //  The owner
    // =========================================================================

    address private _pendingOwner;

    event OwnershipTransferStarted(address indexed previousOwner, address indexed newOwner);

    error OwnerRequired();

    constructor(address owner_) Ownable(owner_) {}

    function pendingOwner() external view returns (address) {
        return _pendingOwner;
    }

    /**
     * @notice Offer the contract to a new owner, who has to accept it.
     * @dev Two steps, so a mistyped address costs a transaction rather than the
     *      platform's ability to publish and revoke keys.
     */
    function transferOwnership(address newOwner) public override onlyOwner {
        _pendingOwner = newOwner;
        emit OwnershipTransferStarted(owner(), newOwner);
    }

    function acceptOwnership() external {
        if (msg.sender != _pendingOwner) revert OwnableUnauthorizedAccount(msg.sender);
        delete _pendingOwner;
        _transferOwnership(msg.sender);
    }

    /// @notice Not possible: without an owner a leaked platform key could never
    ///         be revoked.
    function renounceOwnership() public view override onlyOwner {
        revert OwnerRequired();
    }
}
