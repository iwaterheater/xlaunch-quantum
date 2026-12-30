// SPDX-License-Identifier: MIT
pragma solidity ^0.8.26;

import {XLaunchV3TokenV2} from "../v3/XLaunchV3TokenV2.sol";

/**
 * @title XLaunchV3TokenDeployer
 * @notice Deploys one whole coin contract per launch, with CREATE2.
 *
 *         It exists as its own contract for one boring reason: EIP-170 caps a
 *         contract's runtime at 24,576 bytes, the factory is already 16,058,
 *         and a coin's creation code is 7,220. Embedding the coin's code in the
 *         factory leaves under 1,300 bytes of headroom, which any later change
 *         to either contract would eat — and the failure would arrive at
 *         deployment time, not compile time. Split, both sit comfortably under
 *         the limit and can grow.
 *
 *         Deployment and initialization are deliberately separated. This
 *         contract only deploys; the FACTORY calls `initialize` on the result,
 *         so the coin records the factory as its factory rather than recording
 *         this helper. Both happen in the same transaction, so there is no
 *         moment at which an uninitialized coin is reachable by anyone else —
 *         and in any case only the factory may call `deploy`.
 */
contract XLaunchV3TokenDeployer {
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
        token = address(new XLaunchV3TokenV2{salt: salt}());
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
    bytes32 public constant INIT_CODE_HASH = keccak256(type(XLaunchV3TokenV2).creationCode);
}
