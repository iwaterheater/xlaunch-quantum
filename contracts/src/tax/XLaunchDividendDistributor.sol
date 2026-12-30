// SPDX-License-Identifier: MIT
pragma solidity ^0.8.26;

// =============================================================================
//   xlaunch.fun — memecoin launchpad on X Layer
//   https://xlaunch.fun   ·   https://x.com/xlaunchfun
// =============================================================================

import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";
import {SafeERC20} from "@openzeppelin/contracts/token/ERC20/utils/SafeERC20.sol";
import {ReentrancyGuard} from "@openzeppelin/contracts/utils/ReentrancyGuard.sol";

interface IERC20Decimals {
    function decimals() external view returns (uint8);
}

/**
 * @title XLaunchDividendDistributor
 * @notice Pays one coin's holders in the token that coin is quoted against.
 *
 *         On this launchpad that quote asset is usually a tokenized share —
 *         wNVDAx, wAAPLx and thirteen others — so a holder's dividend arrives
 *         as a claim on NVIDIA or Apple rather than as more of the memecoin
 *         they already hold. That is the point of paying in the quote side: it
 *         is the one asset in the pair whose value does not depend on the coin
 *         staying popular.
 *
 *         PAID OUT AUTOMATICALLY, AND CLAIMABLE ANYWAY
 *
 *         Dividends arrive on their own. Every trade nudges a rotating cursor a
 *         little further through the holder list and pays whoever it reaches,
 *         so a holder who never visits the site still gets paid. `claim` stays
 *         for anyone who wants their share now rather than when the rotation
 *         gets to them.
 *
 *         The push is bounded in three ways, and every one of them exists
 *         because of a specific way this goes wrong:
 *
 *           - A GAS BUDGET, so the cost of a trade cannot grow with the number
 *             of holders. Without it the thousandth holder makes the coin
 *             untradeable for everybody.
 *           - PER-RECIPIENT try/catch, so one address that cannot receive never
 *             stops the pass. This is not hypothetical here: the tokenized
 *             shares screen every transfer against a sanctions oracle and will
 *             revert on a blocked recipient.
 *           - A MINIMUM PERIOD AND AMOUNT, so the same holder is not paid dust
 *             on every trade at a gas cost larger than the dividend.
 *
 *         The caller decides the budget and the token wraps the whole call so
 *         it can never revert a trade. An audit of the previous version found
 *         exactly that failure — a revert on the payout path freezing every
 *         sell of the coin, permanently — so nothing on this path is allowed to
 *         propagate.
 *
 *         ACCOUNTING, NOT PAYMENTS
 *
 *         `setShare` only ever writes numbers. It never transfers, never calls
 *         out, and cannot revert on a holder's behalf, so a transfer of the
 *         coin never depends on anybody being willing or able to receive
 *         rewards. That separation is what makes the push above safe to bolt
 *         on: the money moves in a call that is allowed to fail.
 */
contract XLaunchDividendDistributor is ReentrancyGuard {
    using SafeERC20 for IERC20;

    /// @dev 1e18 would round to zero for a six-decimal reward like USDC against
    ///      a billion-token supply. 1e36 leaves headroom for both extremes.
    uint256 private constant ACC_PRECISION = 1e36;

    /// The coin whose holders are paid. The only address allowed to move shares.
    address public immutable TOKEN;
    /// What holders are paid in — the coin's quote token.
    IERC20 public immutable REWARD;

    /**
     * @notice Balance below which a holder earns nothing.
     * @dev Dust holders would otherwise each accrue a few wei that costs more
     *      gas to pay than it is worth, and every one of them dilutes the
     *      holders who are actually exposed.
     */
    uint256 public immutable MIN_SHARE_BALANCE;

    /**
     * @dev Least a holder is paid in one automatic push, so the rotation does
     *      not spend more gas than it delivers. Claiming by hand ignores it.
     *
     *      A millionth of one reward token, worked out from that token's own
     *      decimals. It was a flat 1e12, which IS a millionth for the sixteen
     *      pairs with eighteen decimals and is one million whole tokens for
     *      USDC, which has six — so on a USDC-quoted coin the rotation skipped
     *      every holder it ever visited and the product's headline feature,
     *      dividends arriving on their own, silently did not exist. It failed
     *      quietly too: `Processed(paid 0, visited 1)` looks like a normal pass.
     *      Measured at 80.84 USDC accrued and nothing pushed.
     */
    uint256 public immutable MIN_AUTO_PAYOUT;
    /// @dev Least time between two automatic payouts to the same holder.
    uint256 public constant MIN_AUTO_PERIOD = 1 hours;
    /**
     * @dev The pass stops with at least this much gas left, so it always has
     *      room to return cleanly rather than running the caller out.
     *
     *      Low on purpose, and it was briefly not.
     *
     *      The reasoning for raising it was that the check happens before the
     *      work, so a floor under the cost of one iteration lets the loop start
     *      a pass it cannot finish and revert instead of stopping. True — but
     *      the coin now calls this with an explicit `{gas:}` stipend, so such a
     *      revert is confined to that stipend and swallowed, costing a rotation
     *      and nothing else. The floor is no longer what makes the caller safe.
     *
     *      What a high floor does instead is stop the loop from ever running.
     *      A purchase paid in OKB reaches here through a bridge, the curve and
     *      the coin, and each nested call keeps a sixty-fourth for itself, so
     *      what arrives is well under six figures. At 120k the first live trade
     *      paid nobody: Processed(paid 0, visited 0), the dividend credited but
     *      never pushed. Automatic payment is the product; a floor that
     *      switches it off on the most common route is worse than a pass that
     *      occasionally runs out inside its own allowance.
     */
    uint256 private constant GAS_FLOOR = 60_000;

    struct Account {
        /// Counted shares — the holder's coin balance, or zero if under the floor.
        uint256 shares;
        /// `accPerShare` as of the last settlement, scaled by ACC_PRECISION.
        uint256 debt;
        /// Settled but not yet paid out.
        uint256 owed;
        /// Lifetime received, for the site.
        uint256 claimed;
        /// When this holder was last paid automatically.
        uint256 lastPaid;
    }

    mapping(address => Account) public accounts;

    /// @dev Everyone with a non-zero share, so the rotation has something to
    ///      walk. Kept as an array plus a 1-based index for O(1) removal.
    address[] public shareholders;
    mapping(address => uint256) private _shareholderIndex;
    /// Where the next automatic pass starts.
    uint256 public cursor;

    uint256 public totalShares;
    uint256 public accPerShare;
    uint256 public totalDeposited;
    uint256 public totalClaimed;

    error OnlyToken();
    error NothingToClaim();
    error NotUnattributed(uint256 requested, uint256 available);

    event ShareUpdated(address indexed holder, uint256 shares);
    event Deposited(uint256 shared, uint256 carriedForward);
    event Claimed(address indexed holder, uint256 amount);
    event Released(address indexed to, uint256 amount);
    /// @dev Emitted rather than reverted — see the per-recipient try/catch.
    event PayoutFailed(address indexed holder, uint256 amount);
    event Processed(uint256 paid, uint256 visited);

    constructor(address token_, address reward_, uint256 minShareBalance_) {
        TOKEN = token_;
        REWARD = IERC20(reward_);
        MIN_SHARE_BALANCE = minShareBalance_;

        /*
         * Asked of the reward token, and survivable if it will not say.
         *
         * A token that has no `decimals`, or answers with something absurd,
         * must not be able to stop a coin from launching — so a bad answer
         * falls back to eighteen, which is what every pair but one uses and
         * what the old constant assumed for all of them.
         */
        uint8 dec = 18;
        try IERC20Decimals(reward_).decimals() returns (uint8 d) {
            if (d <= 36) dec = d;
        } catch {}
        MIN_AUTO_PAYOUT = dec >= 6 ? 10 ** (uint256(dec) - 6) : 1;
    }

    modifier onlyToken() {
        if (msg.sender != TOKEN) revert OnlyToken();
        _;
    }

    /// @notice How many holders the rotation currently walks.
    function shareholderCount() external view returns (uint256) {
        return shareholders.length;
    }

    /**
     * @notice Record a holder's new balance.
     * @dev Called by the coin on both sides of every transfer. Settles what the
     *      holder earned on their OLD share count before changing it, so a sale
     *      never forfeits dividends already accrued and a purchase never earns
     *      dividends from before it.
     */
    function setShare(address holder, uint256 balance) external onlyToken {
        Account storage a = accounts[holder];

        if (a.shares != 0) {
            a.owed += _pending(a);
            totalShares -= a.shares;
        }

        uint256 shares = balance >= MIN_SHARE_BALANCE ? balance : 0;
        bool wasIn = _shareholderIndex[holder] != 0;

        a.shares = shares;
        a.debt = accPerShare;
        if (shares != 0) {
            totalShares += shares;
            if (!wasIn) {
                shareholders.push(holder);
                _shareholderIndex[holder] = shareholders.length;
            }
        } else if (wasIn) {
            _removeShareholder(holder);
        }

        emit ShareUpdated(holder, shares);
    }

    /// @dev Swap-and-pop, so removal costs the same whoever leaves.
    function _removeShareholder(address holder) private {
        uint256 i = _shareholderIndex[holder] - 1;
        uint256 last = shareholders.length - 1;
        if (i != last) {
            address moved = shareholders[last];
            shareholders[i] = moved;
            _shareholderIndex[moved] = i + 1;
        }
        shareholders.pop();
        delete _shareholderIndex[holder];
    }

    /**
     * @notice Take reward already transferred in and spread it over the shares.
     * @dev The coin transfers first and calls second, so this trusts its own
     *      balance rather than an argument: whatever arrived is what is shared.
     */
    function deposit() external onlyToken returns (uint256 shared) {
        uint256 available = unattributed();
        if (available == 0) return 0;

        // Nobody to divide by. Left where it is — `unattributed` finds it again
        // on the next deposit, once somebody is eligible.
        if (totalShares == 0) {
            emit Deposited(0, available);
            return 0;
        }

        uint256 perShare = (available * ACC_PRECISION) / totalShares;
        accPerShare += perShare;

        /*
         * The WHOLE amount is recorded, not the part that divided evenly.
         *
         * The previous version recorded floor(perShare * totalShares / ACC) —
         * a wei or two short — while entitlements are floored once per HOLDER
         * over their whole accumulated delta rather than once per deposit. Over
         * many deposits the sum of what holders could claim drifted above the
         * sum recorded as deposited, and `totalDeposited - totalClaimed` is
         * checked arithmetic: the moment it went negative it reverted, inside
         * a liquidation, inside somebody's sell — and every sell after it.
         *
         * Recording the full amount makes the contract hold at least what it
         * owes by construction. The dust that no longer divides evenly simply
         * stays here as a buffer instead of being handed out twice.
         */
        totalDeposited += available;
        shared = available;
        emit Deposited(shared, 0);
    }

    /**
     * @notice Reward sitting here that has not been shared out yet.
     * @dev Balance minus what is already owed to holders, and saturating rather
     *      than checked: this is read on the payout path, and a subtraction
     *      that can revert there is a subtraction that can freeze the coin.
     */
    function unattributed() public view returns (uint256) {
        uint256 balance = REWARD.balanceOf(address(this));
        uint256 reserved = totalDeposited > totalClaimed ? totalDeposited - totalClaimed : 0;
        return balance > reserved ? balance - reserved : 0;
    }

    /**
     * @notice Hand part of the unshared balance to somebody else.
     *
     * @dev The coin swaps its collected tax straight into this contract,
     *      because Uniswap V2 refuses to send a swap's output to either of the
     *      pair's own tokens. So the proceeds land here and the coin releases
     *      the platform's and the creator's slices before calling `deposit`,
     *      leaving exactly the dividend slice to be shared.
     *
     *      The guard is the point: this can only ever move reward that has not
     *      been attributed to holders. Even a compromised coin cannot use it to
     *      take back a dividend somebody has already earned.
     */
    function releaseTo(address to, uint256 amount) external onlyToken {
        uint256 available = unattributed();
        if (amount > available) revert NotUnattributed(amount, available);
        REWARD.safeTransfer(to, amount);
        emit Released(to, amount);
    }

    /**
     * @notice Pay whoever the rotation reaches, within a gas budget.
     *
     * @dev Permissionless, so a keeper or an impatient holder can run it too —
     *      but normally the coin calls it during a trade. It NEVER reverts for
     *      a reason a caller could care about: a holder who cannot receive is
     *      skipped and logged, and the loop stops on gas rather than running
     *      the caller dry.
     *
     * @param gasBudget How much gas this pass may spend. Zero means "until the
     *                  floor", which is only safe for a direct call.
     */
    /**
     * @notice Pay a FIXED number of holders, whatever gas happens to be around.
     *
     * @dev    This exists because `process` cannot be estimated.
     *
     *         That loop runs for as long as gas remains, so how much it spends
     *         depends on how much it was given — and `eth_estimateGas` searches
     *         for the smallest limit that succeeds. It lands on a limit where
     *         the loop looks at the gas left, decides it cannot afford a pass,
     *         and does nothing. Execute at that estimate plus the wallet's
     *         usual margin and the loop CAN afford a pass, does the work, and
     *         spends what the estimate never accounted for. A seller's trade
     *         ran out of gas at exactly its limit — 728,716 used of 728,716,
     *         no logs — for that reason and no other.
     *
     *         A fixed count is deterministic: the same trade costs the same to
     *         estimate and to run. The coin calls this; a bot draining a long
     *         queue still wants `process`, which keeps its gas budget.
     */
    /**
     * @dev Both passes are guarded, and the guard is the same one `claim` uses.
     *
     *      The loop hands control to the reward token once per holder, and the
     *      reward token is somebody else's code. The accounting was already
     *      written so a re-entrant pass could not pay twice — each holder's
     *      `owed` is zeroed and `lastPaid` stamped before the transfer — but
     *      "cannot be exploited" and "cannot be re-entered" are different
     *      claims, and only the second one is easy for a reader to check.
     *      Sharing the guard with `claim` also closes the mirror of it: a
     *      holder claiming from inside their own payout callback.
     */
    function processFixed(uint256 holders)
        external
        nonReentrant
        returns (uint256 paid, uint256 visited)
    {
        return _pay(holders, 0);
    }

    function process(uint256 gasBudget)
        external
        nonReentrant
        returns (uint256 paid, uint256 visited)
    {
        return _pay(type(uint256).max, gasBudget);
    }

    function _pay(uint256 maxVisits, uint256 gasBudget)
        private
        returns (uint256 paid, uint256 visited)
    {
        uint256 count = shareholders.length;
        if (count == 0) return (0, 0);
        if (maxVisits > count) maxVisits = count;

        uint256 startGas = gasleft();
        uint256 i = cursor;

        while (visited < maxVisits) {
            // Only the gas-budgeted caller looks at the clock. A fixed-count
            // pass must not — not even through a `{gas:}` stipend on the way
            // in, since that resolves to a fraction of whatever is left and
            // brings the same unpredictability back through the door.
            if (gasBudget != 0) {
                if (gasleft() < GAS_FLOOR) break;
                if (startGas - gasleft() >= gasBudget) break;
            }

            if (i >= count) i = 0;
            address holder = shareholders[i];
            unchecked {
                ++i;
                ++visited;
            }

            Account storage a = accounts[holder];
            if (block.timestamp < a.lastPaid + MIN_AUTO_PERIOD) continue;

            uint256 amount = a.owed + _pending(a);
            if (amount < MIN_AUTO_PAYOUT) continue;

            a.owed = 0;
            a.debt = accPerShare;
            a.lastPaid = block.timestamp;
            a.claimed += amount;
            totalClaimed += amount;

            // Swallowed on purpose. A tokenized share can refuse a recipient,
            // and one refused holder must not stop everybody else being paid.
            try IERC20(REWARD).transfer(holder, amount) returns (bool ok) {
                if (ok) {
                    unchecked {
                        ++paid;
                    }
                } else {
                    _undoPayout(a, amount);
                    emit PayoutFailed(holder, amount);
                }
            } catch {
                _undoPayout(a, amount);
                emit PayoutFailed(holder, amount);
            }
        }

        cursor = i >= count ? 0 : i;
        emit Processed(paid, visited);
    }

    /// @dev Put an unpaid holder's money back where it was, so a refused
    ///      transfer costs them nothing but a wait.
    function _undoPayout(Account storage a, uint256 amount) private {
        a.owed = amount;
        a.claimed -= amount;
        totalClaimed -= amount;
    }

    /// @notice Withdraw everything owed to the caller, now.
    function claim() external nonReentrant returns (uint256 amount) {
        Account storage a = accounts[msg.sender];
        amount = a.owed + _pending(a);
        if (amount == 0) revert NothingToClaim();

        a.owed = 0;
        a.debt = accPerShare;
        a.claimed += amount;
        a.lastPaid = block.timestamp;
        totalClaimed += amount;

        REWARD.safeTransfer(msg.sender, amount);
        emit Claimed(msg.sender, amount);
    }

    /// @notice What `holder` could claim right now.
    function claimable(address holder) external view returns (uint256) {
        Account storage a = accounts[holder];
        return a.owed + _pending(a);
    }

    /// @dev Earned on the current share count since the last settlement.
    function _pending(Account storage a) private view returns (uint256) {
        return (a.shares * (accPerShare - a.debt)) / ACC_PRECISION;
    }
}
