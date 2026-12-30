// SPDX-License-Identifier: MIT
pragma solidity ^0.8.26;

// =============================================================================
//   xlaunch.fun — memecoin launchpad on X Layer
//   https://xlaunch.fun   ·   https://x.com/xlaunchfun
// =============================================================================

import {ReentrancyGuard} from "@openzeppelin/contracts/utils/ReentrancyGuard.sol";
import {IERC721Receiver} from "@openzeppelin/contracts/token/ERC721/IERC721Receiver.sol";
import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";
import {SafeERC20} from "@openzeppelin/contracts/token/ERC20/utils/SafeERC20.sol";
import {Ownable} from "@openzeppelin/contracts/access/Ownable.sol";

import {INonfungiblePositionManagerMinimal, IWETH9Minimal} from "./interfaces/IUniswapV3.sol";

/// @title XLaunchV3Locker
/// @notice Holds every V3-direct launch's position NFT forever. Principal
///         liquidity is structurally non-withdrawable — only fee collection
///         is exposed. Fees split by a single creator/protocol share that is
///         SNAPSHOTTED into each position at launch and frozen there: the
///         protocol admin (factory owner) can retune the default for future
///         launches, but existing positions keep the split they launched
///         with, and creators can never influence it.
///
///         V3 pools accrue fees in both pool currencies, and the two are
///         paid out differently.
///
///         QUOTE side (OKB or a stock wrapper): split creator/protocol by the
///         snapshotted share. Unwrapped to native only when the pair token is
///         WRAPPED_NATIVE — the ERC4626 stock wrappers have no WETH-style
///         withdraw(uint256), so unwrapping them would revert forever and,
///         since the position NFT is locked permanently, strand the fees.
///
///         COIN side: the creator's share is sent to BURN_SINK rather than to
///         anyone. The protocol keeps the rest. So every claim removes coins
///         from circulation, and a coin that trades a lot gets scarcer —
///         while the creator is paid in the side that holds value on its own.
///
///         The creator's quote share goes to `rewardRecipient` — the creator
///         by default, but the protocol admin (factory owner) can redirect it,
///         e.g. to a community-lead address.
contract XLaunchV3Locker is ReentrancyGuard, IERC721Receiver {
    using SafeERC20 for IERC20;

    INonfungiblePositionManagerMinimal public immutable POSITION_MANAGER;
    address public immutable PROTOCOL_TREASURY;
    address public immutable FACTORY;

    /// @notice Where the creator's share of the MEME side goes.
    /// @dev A hole, not a call: the token has no burn(), and sending to an
    ///      address whose private key cannot exist is the version that works
    ///      for any ERC20. Note this does NOT lower totalSupply() — it lowers
    ///      the circulating supply, and an explorer still reports the full
    ///      1e27 with this balance parked at 0x…dEaD. Say "removed from
    ///      circulation", not "burned supply", anywhere a user reads it.
    address public constant BURN_SINK = 0x000000000000000000000000000000000000dEaD;
    /// @notice The DEX's wrapped native token (WOKB on X Layer). The ONLY
    ///         pair token whose fees are unwrapped and paid out as native.
    ///         Decided here, not by the factory, so a mis-registered launch
    ///         cannot brick fee collection.
    address public immutable WRAPPED_NATIVE;

    struct PositionMeta {
        address creator;
        address meme;
        address pairToken; // pool quote token; unwrapped to native iff == WRAPPED_NATIVE
        uint16 creatorShareBps; // frozen at registration
    }

    /// @notice Creator share (bps) applied to NEW launches. Snapshotted into
    ///         PositionMeta at register() — changing it never touches
    ///         already-locked positions.
    uint16 public defaultCreatorShareBps;

    mapping(uint256 tokenId => PositionMeta) public positionMeta;
    /// @notice Position id for a launched token (one lock per launch).
    mapping(address meme => uint256) public positionOf;

    /// @notice Admin-set override of who receives the creator share.
    ///         address(0) = no override (the original creator earns).
    mapping(uint256 tokenId => address) public rewardRecipientOverride;

    error OnlyPositionManager();
    error OnlyFactory();
    error OnlyAdmin();
    error AlreadyRegistered();
    error UnknownPosition();
    error InvalidShare();
    error UnexpectedETH();

    event Registered(
        uint256 indexed tokenId, address indexed creator, address indexed meme, uint16 creatorShareBps
    );
    event DefaultCreatorShareUpdated(uint16 creatorShareBps);
    event RewardRecipientChanged(uint256 indexed tokenId, address indexed meme, address indexed newRecipient);
    /// @param totalPair   pair-side fees harvested, denominated in the
    ///                    position's pair token — native wei when that token
    ///                    is WRAPPED_NATIVE, otherwise ERC20 units.
    /// @param creatorPair the creator's computed pair-side split, not proof of
    ///                    delivery: a payout the recipient rejects falls
    ///                    through to the protocol and is still reported here.
    /// @param creatorPair Quote-token amount sent to the reward recipient, or
    ///        rolled into the protocol's share if that payout was rejected.
    /// @param burnedMeme  Coin amount sent to BURN_SINK — the creator's share
    ///        of the coin side, which no one receives.
    event FeesCollected(
        uint256 indexed tokenId,
        address indexed meme,
        uint256 totalPair,
        uint256 totalMeme,
        uint256 creatorPair,
        uint256 burnedMeme
    );

    constructor(
        INonfungiblePositionManagerMinimal positionManager_,
        address treasury_,
        address factory_,
        address wrappedNative_,
        uint16 initialCreatorShareBps_
    ) {
        if (initialCreatorShareBps_ > 10_000) revert InvalidShare();
        POSITION_MANAGER = positionManager_;
        PROTOCOL_TREASURY = treasury_;
        FACTORY = factory_;
        WRAPPED_NATIVE = wrappedNative_;
        defaultCreatorShareBps = initialCreatorShareBps_;
    }

    /// @notice Protocol admin (= factory owner) sets the split for FUTURE
    ///         launches. Already-locked positions keep their frozen share.
    function setDefaultCreatorShareBps(uint16 newShareBps) external {
        if (msg.sender != Ownable(FACTORY).owner()) revert OnlyAdmin();
        if (newShareBps > 10_000) revert InvalidShare();
        defaultCreatorShareBps = newShareBps;
        emit DefaultCreatorShareUpdated(newShareBps);
    }

    /// @notice Called by FACTORY exactly once per launch, right after the
    ///         position NFT is minted straight to this contract. The split is
    ///         snapshotted from `defaultCreatorShareBps` — neither the caller
    ///         nor the creator can pass a custom one.
    function register(uint256 tokenId, address creator, address meme, address pairToken) external {
        if (msg.sender != FACTORY) revert OnlyFactory();
        if (positionMeta[tokenId].creator != address(0)) revert AlreadyRegistered();
        uint16 share = defaultCreatorShareBps;
        positionMeta[tokenId] = PositionMeta(creator, meme, pairToken, share);
        positionOf[meme] = tokenId;
        emit Registered(tokenId, creator, meme, share);
    }

    /// @notice Protocol admin (= factory owner) may redirect the creator
    ///         share of a position's fees, e.g. to a community lead. Set
    ///         address(0) to restore the original creator.
    function setRewardRecipient(uint256 tokenId, address newRecipient) external {
        if (msg.sender != Ownable(FACTORY).owner()) revert OnlyAdmin();
        PositionMeta memory pm = positionMeta[tokenId];
        if (pm.creator == address(0)) revert UnknownPosition();
        rewardRecipientOverride[tokenId] = newRecipient;
        emit RewardRecipientChanged(
            tokenId, pm.meme, newRecipient == address(0) ? pm.creator : newRecipient
        );
    }

    /// @notice Effective receiver of the creator share for a position.
    function rewardRecipient(uint256 tokenId) public view returns (address) {
        address r = rewardRecipientOverride[tokenId];
        return r == address(0) ? positionMeta[tokenId].creator : r;
    }

    function collect(uint256 tokenId) external nonReentrant {
        _collect(tokenId);
    }

    function collectMany(uint256[] calldata tokenIds) external nonReentrant {
        uint256 len = tokenIds.length;
        for (uint256 i; i < len; ++i) {
            _collect(tokenIds[i]);
        }
    }

    function _collect(uint256 tokenId) internal {
        PositionMeta memory pm = positionMeta[tokenId];
        if (pm.creator == address(0)) revert UnknownPosition();

        (uint256 amount0, uint256 amount1) = POSITION_MANAGER.collect(
            INonfungiblePositionManagerMinimal.CollectParams({
                tokenId: tokenId,
                recipient: address(this),
                amount0Max: type(uint128).max,
                amount1Max: type(uint128).max
            })
        );

        (uint256 pairAmount, uint256 memeAmount) =
            pm.pairToken < pm.meme ? (amount0, amount1) : (amount1, amount0);

        // Only the wrapped native token has a WETH-style withdraw(uint256).
        // Any other pair token stays an ERC20 all the way to the payee.
        bool nativePair = pm.pairToken == WRAPPED_NATIVE;
        if (nativePair && pairAmount > 0) {
            IWETH9Minimal(pm.pairToken).withdraw(pairAmount);
        }

        address recipient = rewardRecipient(tokenId);

        // Odd wei rounds toward the protocol.
        //
        // The two sides are paid out differently on purpose. The creator earns
        // the QUOTE side only — OKB, or the stock wrapper the coin is priced
        // in — because that is the side with value independent of the coin.
        // Their share of the coin itself is sent to BURN_SINK instead, so
        // every claim takes supply out of circulation and the coin gets
        // scarcer the more it trades. The protocol keeps its 40% of both.
        uint256 creatorPair = (pairAmount * pm.creatorShareBps) / 10_000;
        uint256 burnedMeme = (memeAmount * pm.creatorShareBps) / 10_000;
        uint256 protoPair = pairAmount - creatorPair;
        uint256 protoMeme = memeAmount - burnedMeme;

        // A recipient that can't be paid must not brick collect() for the
        // protocol or for the meme side — their pair share falls through to
        // the protocol. Native: a contract that rejects ETH. ERC20: the stock
        // wrappers screen every transfer against a sanctions oracle, so a
        // blocked recipient reverts (or, for a lenient token, returns false).
        if (creatorPair > 0) {
            if (nativePair) {
                (bool ok,) = recipient.call{value: creatorPair}("");
                if (!ok) protoPair += creatorPair;
            } else {
                // Raw transfer under try/catch: SafeERC20 would bubble the
                // revert instead of letting the share fall through. Pair
                // tokens must be standard bool-returning ERC20s (the ERC4626
                // wrappers are) — a token returning no data would decode-fail
                // here and be treated as a rejection.
                try IERC20(pm.pairToken).transfer(recipient, creatorPair) returns (bool ok) {
                    if (!ok) protoPair += creatorPair;
                } catch {
                    protoPair += creatorPair;
                }
            }
        }
        // Straight to the sink. safeTransfer, not try/catch: the meme token is
        // our own clone with no blocklist and no fee on transfer, so a failure
        // here is a bug worth reverting on rather than a payee to route around.
        if (burnedMeme > 0) {
            IERC20(pm.meme).safeTransfer(BURN_SINK, burnedMeme);
        }

        // The treasury is protocol-controlled, so a failing payout here is a
        // real fault and keeps reverting — same as the pre-existing native
        // behaviour.
        if (protoPair > 0) {
            if (nativePair) {
                (bool ok,) = PROTOCOL_TREASURY.call{value: protoPair}("");
                require(ok, "treasury ETH send failed");
            } else {
                IERC20(pm.pairToken).safeTransfer(PROTOCOL_TREASURY, protoPair);
            }
        }
        if (protoMeme > 0) {
            IERC20(pm.meme).safeTransfer(PROTOCOL_TREASURY, protoMeme);
        }

        emit FeesCollected(tokenId, pm.meme, pairAmount, memeAmount, creatorPair, burnedMeme);
    }

    function onERC721Received(address, address, uint256, bytes calldata)
        external
        view
        override
        returns (bytes4)
    {
        if (msg.sender != address(POSITION_MANAGER)) revert OnlyPositionManager();
        return IERC721Receiver.onERC721Received.selector;
    }

    /// @dev Accept ETH only from WRAPPED_NATIVE.withdraw during _collect;
    ///      ERC20-paired positions never route native through here.
    receive() external payable {
        // Contract senders only — plain EOA transfers are rejected to avoid
        // stray deposits that no position could ever pay out.
        if (msg.sender.code.length == 0) revert UnexpectedETH();
    }
}
