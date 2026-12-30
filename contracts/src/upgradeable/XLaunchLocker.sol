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
import {INonfungiblePositionManagerMinimal, IWETH9Minimal} from "../v3/interfaces/IUniswapV3.sol";
import {Owned} from "./LaunchGate.sol";
import {XLaunchUpgrades} from "./XLaunchUpgrades.sol";

/**
 * @title XLaunchLocker
 * @notice Holds the liquidity of every coin XLaunchPoolFactory launches, and
 *         pays its fees out.
 *
 *         WHAT "LOCKED" MEANS HERE
 *
 *         This code has no function that takes liquidity out: only the fees can
 *         be collected. But the contract stands behind an XLaunchProxy, so the
 *         code can be replaced, and new code could take the liquidity. Replacing
 *         it needs the multisig, the platform's post-quantum signature and 48
 *         hours in public view (14 days without the signature), see
 *         XLaunchUpgrades. Do not call this liquidity locked forever.
 *
 *         HOW FEES ARE PAID
 *
 *         One creator/protocol share, written into each position at launch.
 *
 *         QUOTE side (OKB, USDC or a stock wrapper): split by that share. It is
 *         unwrapped to native only when the pair token is WRAPPED_NATIVE; the
 *         other pair tokens have no withdraw(uint256) and are paid as they are.
 *
 *         COIN side: the creator's share goes to BURN_SINK rather than to
 *         anyone, the protocol keeps the rest. So a coin that trades a lot gets
 *         scarcer, and the creator is paid in the side that holds value on its
 *         own.
 *
 *         The creator's quote share goes to `rewardRecipient`: the creator by
 *         default, and the owner can redirect it, e.g. to a community lead. That
 *         works at once, and for fees not collected yet as well.
 */
contract XLaunchLocker is Owned, ReentrancyGuard, IERC721Receiver {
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

    /// @notice The protocol's share that PROTOCOL_TREASURY would not take, by
    ///         token; address(0) is native coin. See `payProtocol`.
    mapping(address token => uint256) public protocolOwed;

    /// @dev Gas for a creator's contract to take native coin with. Enough for any
    ///      wallet, and not enough to make collect() too dear for everybody.
    uint256 private constant PAYOUT_GAS = 200_000;

    error OnlyPositionManager();
    error OnlyFactory();
    error AlreadyRegistered();
    error UnknownPosition();
    /// @notice collect() was given too little gas to pay the creator properly.
    error NotEnoughGas();
    error InvalidShare();
    error UnexpectedETH();
    error NothingOwed();
    error TreasuryRefused();

    event Registered(
        uint256 indexed tokenId, address indexed creator, address indexed meme, uint16 creatorShareBps
    );
    event DefaultCreatorShareUpdated(uint16 creatorShareBps);
    event RewardRecipientChanged(uint256 indexed tokenId, address indexed meme, address indexed newRecipient);
    event ProtocolShareHeld(address indexed token, uint256 amount);
    event ProtocolSharePaid(address indexed token, uint256 amount);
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
        XLaunchUpgrades upgrades,
        INonfungiblePositionManagerMinimal positionManager_,
        address treasury_,
        address factory_,
        address wrappedNative_
    ) Owned(upgrades) {
        POSITION_MANAGER = positionManager_;
        PROTOCOL_TREASURY = treasury_;
        FACTORY = factory_;
        WRAPPED_NATIVE = wrappedNative_;
    }

    /// @notice Sets up a fresh proxy, in the transaction that creates it.
    function initialize(uint16 initialCreatorShareBps) external initializer {
        if (initialCreatorShareBps > 10_000) revert InvalidShare();
        defaultCreatorShareBps = initialCreatorShareBps;
    }

    /// @notice The owner sets the split for FUTURE
    ///         launches. Already-locked positions keep their frozen share.
    function setDefaultCreatorShareBps(uint16 newShareBps) external onlyOwner {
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

    /// @notice The owner may redirect the creator
    ///         share of a position's fees, e.g. to a community lead. Set
    ///         address(0) to restore the original creator. Fees that nobody has
    ///         collected yet go to the new recipient too: collect() first if
    ///         they are the old one's.
    function setRewardRecipient(uint256 tokenId, address newRecipient) external onlyOwner {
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
        address payToken = nativePair ? address(0) : pm.pairToken;
        //
        // Anybody may call collect(), and picks its gas. With too little of it a
        // creator's contract wallet would run dry and its share would go to the
        // protocol, so then nothing is paid out at all. The 50,000 on top cover
        // the call itself and the 1/64 that stays behind.
        if (nativePair && creatorPair > 0 && gasleft() < PAYOUT_GAS + 50_000) {
            revert NotEnoughGas();
        }
        if (creatorPair > 0 && !_send(payToken, recipient, creatorPair, PAYOUT_GAS)) {
            protoPair += creatorPair;
        }
        // Straight to the sink. safeTransfer, not try/catch: the meme token is
        // our own clone with no blocklist and no fee on transfer, so a failure
        // here is a bug worth reverting on rather than a payee to route around.
        if (burnedMeme > 0) {
            IERC20(pm.meme).safeTransfer(BURN_SINK, burnedMeme);
        }

        // The stock wrappers can refuse the treasury just as they can refuse a
        // creator. That is no reason for the creator to go without: what the
        // treasury could not take stays here and is written down.
        if (protoPair > 0 && !_send(payToken, PROTOCOL_TREASURY, protoPair, gasleft())) {
            protocolOwed[payToken] += protoPair;
            emit ProtocolShareHeld(payToken, protoPair);
        }
        if (protoMeme > 0) {
            IERC20(pm.meme).safeTransfer(PROTOCOL_TREASURY, protoMeme);
        }

        emit FeesCollected(tokenId, pm.meme, pairAmount, memeAmount, creatorPair, burnedMeme);
    }

    /// @notice Send the treasury what it could not take before. Open to anybody.
    /// @param  token The pair token, or address(0) for native coin.
    function payProtocol(address token) external nonReentrant {
        uint256 amount = protocolOwed[token];
        if (amount == 0) revert NothingOwed();
        delete protocolOwed[token];
        if (!_send(token, PROTOCOL_TREASURY, amount, gasleft())) revert TreasuryRefused();
        emit ProtocolSharePaid(token, amount);
    }

    /**
     * @dev Pays and says whether it worked, without ever failing itself. Not a
     *      byte of the answer is copied beyond the first word: a recipient could
     *      return megabytes and make the caller pay for them. A token that
     *      answers nothing has paid, as SafeERC20 has it; one that answers
     *      anything but true has not.
     *
     * @param token address(0) for native coin.
     * @param gasForNative Gas for the recipient's code; tokens get all there is.
     */
    function _send(address token, address to, uint256 amount, uint256 gasForNative)
        private
        returns (bool ok)
    {
        if (token == address(0)) {
            assembly ("memory-safe") {
                ok := call(gasForNative, to, amount, 0, 0, 0, 0)
            }
            return ok;
        }
        bytes memory data = abi.encodeCall(IERC20.transfer, (to, amount));
        assembly ("memory-safe") {
            mstore(0, 0)
            ok := call(gas(), token, 0, add(data, 0x20), mload(data), 0, 0x20)
            ok := and(ok, or(iszero(returndatasize()), eq(mload(0), 1)))
        }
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
