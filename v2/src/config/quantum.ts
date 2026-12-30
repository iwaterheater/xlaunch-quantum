import { QUANTUM, type Hex } from "./contracts";

// Where the quantum contracts live: config/contracts.ts, or the build's environment to try a deployment before it is
// written there.

const at = (env: string | undefined, fixed: Hex | ""): Hex | undefined => {
  const a = (env?.trim() || fixed).toLowerCase();
  return /^0x[0-9a-f]{40}$/.test(a) ? (a as Hex) : undefined;
};

/** Makes the vaults (XLaunchQuantumVaultFactory). */
export const VAULT_FACTORY = at(import.meta.env.VITE_QUANTUM_VAULT_FACTORY as string | undefined, QUANTUM.vaultFactory);
/** Lists the launchpad's keys and the wallets' (XLaunchQuantumKeys). */
export const KEY_REGISTRY = at(import.meta.env.VITE_QUANTUM_KEYS as string | undefined, QUANTUM.keys);
