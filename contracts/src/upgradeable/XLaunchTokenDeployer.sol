// SPDX-License-Identifier: MIT
pragma solidity ^0.8.26;

// =============================================================================
//   xlaunch.fun — memecoin launchpad on X Layer
//   https://xlaunch.fun   ·   https://x.com/xlaunchfun
// =============================================================================

import {XLaunchToken} from "./XLaunchToken.sol";

/**
 * @title XLaunchTokenDeployer
 * @notice Deploys one whole coin contract per launch, with CREATE2.
 *
 *         A contract of its own because the coin's creation code would not fit
 *         into the factory next to everything else (EIP-170).
 *
 *         It only deploys. The factory calls `initialize` on the result, so the
 *         coin records the factory as its factory. Both happen in one
 *         transaction, and only the factory may call `deploy`.
 */
contract XLaunchTokenDeployer {
    /// @dev The one caller allowed. Passed in at construction as a predicted
    ///      address, the same nonce-prediction the locker already relies on.
    address public immutable FACTORY;

    error NotFactory();

    constructor(address factory_) {
        FACTORY = factory_;
    }

    /// @notice Deploy an uninitialized coin at a deterministic address.
    function deploy(bytes32 salt) external returns (address token) {
        if (msg.sender != FACTORY) revert NotFactory();
        token = address(new XLaunchToken{salt: salt}());
    }

    /**
     * @notice The address `deploy` would produce for this salt.
     * @dev Constant across coins, because the coin's constructor takes no
     *      arguments — which is exactly what lets the create page mine a salt
     *      for a c0de suffix by hashing 32 bytes instead of seven kilobytes.
     */
    function predict(bytes32 salt) external view returns (address) {
        return address(
            uint160(
                uint256(
                    keccak256(
                        abi.encodePacked(bytes1(0xff), address(this), salt, INIT_CODE_HASH)
                    )
                )
            )
        );
    }

    /// @dev Published so the frontend miner uses the same number the chain will.
    bytes32 public constant INIT_CODE_HASH = keccak256(type(XLaunchToken).creationCode);
}
