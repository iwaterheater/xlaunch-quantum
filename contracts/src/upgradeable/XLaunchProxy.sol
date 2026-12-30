// SPDX-License-Identifier: MIT
pragma solidity ^0.8.26;

// =============================================================================
//   xlaunch.fun — memecoin launchpad on X Layer
//   https://xlaunch.fun   ·   https://x.com/xlaunchfun
// =============================================================================

/**
 * @title XLaunchProxy
 * @notice The permanent address of a contract whose code can be replaced.
 *
 *         The factories and the locker stand behind one of these each. The
 *         address, the coins it launched, the liquidity it holds and every
 *         setting stay; what changes is the code that runs there.
 *
 *         Only the admin can change it, and the admin is XLaunchUpgrades, which
 *         makes every change wait in public first. The code in force and the
 *         admin are kept where EIP-1967 says, so any explorer shows both.
 *
 * @dev    The admin is never passed on to the code behind, and nobody else can
 *         reach the two functions here. So a function of the code behind that
 *         happens to share a selector with one of them still works for users.
 */
contract XLaunchProxy {
    /// @dev keccak256("eip1967.proxy.implementation") - 1
    bytes32 private constant IMPLEMENTATION_SLOT =
        0x360894a13ba1a3210667c828492db98dca3e2076cc3735a920a3ca505d382bbc;
    /// @dev keccak256("eip1967.proxy.admin") - 1
    bytes32 private constant ADMIN_SLOT =
        0xb53127684a568b3173ae13b9f8a6016e243e63b6e8ee1178d6a717850b5d6103;

    event Upgraded(address indexed implementation);
    event AdminChanged(address previousAdmin, address newAdmin);

    error NoCode(address implementation);
    error NoAdmin();
    error NotAnAdminCall();
    error UnexpectedETH();

    /// @param data The call that sets the contract up, made in this same
    ///             transaction so nobody can get in before it.
    constructor(address implementation, address admin, bytes memory data) {
        _setAdmin(admin);
        _upgrade(implementation, data);
    }

    fallback() external payable {
        if (msg.sender == _load(ADMIN_SLOT)) {
            _adminCall();
        } else {
            _delegate(_load(IMPLEMENTATION_SLOT));
        }
    }

    /**
     * @dev Wrapped OKB hands the native coin over with 2,300 gas, too little to
     *      count on for a trip through the code behind. So it is taken here, on
     *      the locker's own terms: from contracts only, because a plain wallet
     *      sending OKB to a factory can only be doing it by mistake.
     */
    receive() external payable {
        if (msg.sender.code.length == 0) revert UnexpectedETH();
    }

    function _adminCall() private {
        if (msg.sig == IXLaunchProxy.upgradeToAndCall.selector) {
            (address implementation, bytes memory data) = abi.decode(msg.data[4:], (address, bytes));
            _upgrade(implementation, data);
        } else if (msg.sig == IXLaunchProxy.changeAdmin.selector) {
            _setAdmin(abi.decode(msg.data[4:], (address)));
        } else {
            revert NotAnAdminCall();
        }
    }

    function _upgrade(address implementation, bytes memory data) private {
        if (implementation.code.length == 0) revert NoCode(implementation);
        _store(IMPLEMENTATION_SLOT, implementation);
        emit Upgraded(implementation);
        if (data.length != 0) {
            (bool ok, bytes memory out) = implementation.delegatecall(data);
            if (!ok) {
                assembly ("memory-safe") {
                    revert(add(out, 0x20), mload(out))
                }
            }
        }
    }

    function _setAdmin(address admin) private {
        // Without an admin the code could never be changed again, and with a
        // plain wallet there would be no waiting. Both are refused.
        if (admin.code.length == 0) revert NoAdmin();
        emit AdminChanged(_load(ADMIN_SLOT), admin);
        _store(ADMIN_SLOT, admin);
    }

    function _delegate(address implementation) private {
        assembly {
            calldatacopy(0, 0, calldatasize())
            let ok := delegatecall(gas(), implementation, 0, calldatasize(), 0, 0)
            returndatacopy(0, 0, returndatasize())
            switch ok
            case 0 { revert(0, returndatasize()) }
            default { return(0, returndatasize()) }
        }
    }

    function _load(bytes32 slot) private view returns (address a) {
        assembly ("memory-safe") {
            a := sload(slot)
        }
    }

    function _store(bytes32 slot, address a) private {
        assembly ("memory-safe") {
            sstore(slot, a)
        }
    }
}

/// @notice What the admin can ask of a proxy. Everybody else's calls go to the
///         code behind it.
interface IXLaunchProxy {
    function upgradeToAndCall(address implementation, bytes calldata data) external payable;
    function changeAdmin(address newAdmin) external;
}
