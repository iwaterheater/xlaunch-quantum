import { parseAbi } from "viem";

// The quantum contracts (contracts/src/quantum), as the site calls them.

export const quantumVaultAbi = parseAbi([
  "struct Call { address to; uint256 value; bytes data; }",
  "function execute(Call[] calls, uint256 deadline, bytes pk, bytes sig) payable returns (bytes[] results)",
  "function rotateKey(bytes newPk, bytes newSig)",
  "function setGuardian(address newGuardian, uint64 newDelay)",
  "function startRecovery(bytes32 newKeyHash)",
  "function cancelRecovery()",
  "function finishRecovery(bytes newPk, bytes newSig)",
  "function keyHash() view returns (bytes32)",
  "function nonce() view returns (uint256)",
  "function guardian() view returns (address)",
  "function delay() view returns (uint64)",
  "function nextKeyHash() view returns (bytes32)",
  "function nextKeyAt() view returns (uint64)",
  "error Expired(uint256 deadline)",
  "error WrongKey()",
  "error SameKey()",
  "error BadSignature()",
  "error CallFailed(uint256 index)",
  "error BadGuardian()",
  "error BadDelay(uint64 delay)",
  "error OnlyGuardian()",
  "error NoRecovery()",
  "error RecoveryNotReady(uint64 readyAt)",
]);

export const quantumVaultFactoryAbi = parseAbi([
  "struct Call { address to; uint256 value; bytes data; }",
  "function isVault(address vault) view returns (bool)",
  "function vaultOf(bytes32 keyHash) view returns (address vault, bool deployed)",
  "function create(bytes32 keyHash) returns (address vault)",
  "function createAndExecute(Call[] calls, uint256 deadline, bytes pk, bytes sig) payable returns (address vault, bytes[] results)",
]);

export const quantumKeysAbi = parseAbi([
  "struct PlatformKeyInfo { uint256 index; bytes32 fingerprint; uint256 fromBlock; uint256 revokedBlock; bool handover; uint256 fromTime; bytes publicKey; }",
  "function platformKeyCount() view returns (uint256)",
  "function platformKey(uint256 index) view returns (PlatformKeyInfo)",
  "function platformKeyByFingerprint(bytes32 fingerprint) view returns (PlatformKeyInfo)",
]);
