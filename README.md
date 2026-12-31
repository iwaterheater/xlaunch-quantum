# XLaunch Quantum

[XLaunch](https://xlaunch.fun) is a live token launchpad on X Layer. This repository holds its post-quantum contracts, the website, its API and the indexer.

Every launch through the new factories needs an ML-DSA-65 (FIPS 204) signature by the platform. The factory checks it on chain through X Layer's precompile at `0x786C617965720000000000000000000000000100`.

## Quantum Launch: what we built for the Post-Quantum Season

**Demo video (2:54):** https://xlaunch.fun/quantum-launch.mp4

**Problem.** Creators earn trading fees into the same wallet they connect to every site. One stolen key can take everything.

**Solution.** The platform and the creator both sign the launch with ML-DSA-65. From the first trade the creator's fees go into a vault that only the creator's own ML-DSA-65 key can open.

1. The creator generates an ML-DSA-65 key. The vault's address follows from it.
2. The launch names that address as the recipient of the creator's fees.
3. To withdraw, the key signs the exact calls. The vault asks the precompile whether the signature is good before anything moves.
4. An ordinary wallet only submits the transaction and pays the gas.

The rules are written down in [QUANTUM-LAUNCH.md](QUANTUM-LAUNCH.md), so that other launchpads on X Layer can follow them. The vault factory has no owner and is open to them as it is.

What the vault does not promise: XLaunch's 2-of-3 multisig can still change who receives fees that have **not been collected yet**. It has no access to what has reached the vault. A lost key without a guardian means a lost vault.

## What is new, and what existed before

| Part | State |
|---|---|
| Launchpad, signed launches, public key registry | Before the event (27 December 2026), live on mainnet |
| Vault contracts, `contracts/src/quantum/XLaunchQuantumVault*.sol` | Drafted on 27 December |
| Vault factory on mainnet, tests of creator fees going to a vault | During the event, live since 30 December |
| Quantum Launch: creator fees into the creator's vault, both signatures naming it, the mark on the token's page | During the event, on [xlaunch.fun/create](https://xlaunch.fun/create) since 30 December |
| Creator fees shown, collected and withdrawn on the vault's page | During the event, on [xlaunch.fun/quantum](https://xlaunch.fun/quantum#vault) since 30 December. Withdrawal is checked on a fork of mainnet, not yet with a real token |
| The rules for other launchpads and the independent checker, `v2/scripts/check-launch.mjs` | During the event, 30 December. Tried on real tokens, among them the first Quantum Launch by a creator outside our team, 31 December: `0xc5f7ae8bc5924c41cd4240c04f11b3572e690196` |

The older code was committed here in one go on 30 December 2026, so its commit dates are later than the work. The commit messages say what was written before the event. Part of the contracts is based on earlier MIT-licensed code.

## X Layer mainnet (chain 196)

| Contract | Address |
|---|---|
| `XLaunchQuantumKeys`, key registry | `0xe35171C92d11871FE791535FEB7e3A9e4ddCfc36` |
| `XLaunchQuantumVaultFactory`, one vault per key, no owner | `0x5f774371847779910D3381E3080d7F3E0F7D235d` |
| `XLaunchPoolFactory` | `0xDe016dF17D0943DbaCA477E05B3e93885146BbD3` |
| `XLaunchDividendFactory` | `0xfbE0491aF7fCFD346D3220fc6EB3D5Ad11A59781` |
| `XLaunchLocker` | `0xc58DD05e7d1558fE02c713428cd83593b2754453` |
| `XLaunchUpgrades`, 48-hour wait | `0x97B8b87F97Cccf07380Dbc54F1e0147C4010808F` |

## Check it yourself

**A signed launch:** open [xlaunch.fun/quantum](https://xlaunch.fun/quantum) and enter the address of a token launched since 27 December. The page checks the signature in your browser and through X Layer.

**The same without our website and server:** this script asks only X Layer and IPFS, and shares no code with the site. It also names the vault that receives the creator's fees, if the token is a Quantum Launch.

```bash
cd v2
npm ci
node scripts/check-launch.mjs 0xc5f7ae8bc5924c41cd4240c04f11b3572e690196
```

**The contracts** ([Foundry](https://getfoundry.sh)):

```bash
git clone https://github.com/iwaterheater/xlaunch-quantum
cd xlaunch-quantum
git submodule update --init --depth 1
cd contracts
forge test --match-path 'test/Quantum*.t.sol'
```

Foundry has no ML-DSA-65 precompile, so these tests use a stand-in for it. One of them, `QuantumPrecompileForkTest`, asks the real precompile on mainnet: it has to accept a real signature and refuse five spoiled ones. `QuantumLimits.t.sol` lists what the vault does not protect from.

**The website** (Node.js 22):

```bash
cd v2
npm ci && npm ci --prefix api
npm run build && npm run build --prefix api
npm start --prefix api
```

It opens on http://127.0.0.1:8890 and reads the public XLaunch indexer. A copy has no platform key, so launching is off in it; everything else works.

## Layout

- `contracts/src/quantum`: signature check, key registry, vault and its factory
- `contracts/src/upgradeable`: factories, locker, and upgrades behind a 48-hour wait
- `v2/src`: the website (React, Vite); `v2/src/lib/pq` is ML-DSA-65 in the browser
- `v2/api`: the API; it signs the platform's launch permits
- `indexer/ponder`: the indexer
