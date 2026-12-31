# Quantum Launch: the rules

Version 1, draft of 30 December 2026. XLaunch follows these rules on [xlaunch.fun](https://xlaunch.fun). They are written down so that any other launchpad on X Layer can follow them too, with its own contracts and its own key. No other launchpad does so yet.

## What it says about a token

A token is a Quantum Launch when all of this holds:

1. The launchpad signed the launch with its ML-DSA-65 key.
2. The creator signed the same text with their own ML-DSA-65 key.
3. That text names one vault, and the vault's address follows from the creator's key.
4. The contract that pays out the creator's fees names the same vault as their recipient.

If any point fails, it is not a Quantum Launch, whatever a website says.

## 1. Keys

Keys and signatures are ML-DSA-65 (FIPS 204), "pure" mode with an empty context.

| | Bytes |
|---|---|
| Public key | 1952 |
| Signature | 3309 |
| Fingerprint, `keccak256(public key)` | 32 |

The creator's key is made on the creator's device. The launchpad never sees the secret part.

A launchpad publishes its own key where it can't be swapped quietly. XLaunch uses a registry contract, `XLaunchQuantumKeys`.

## 2. The vault

The vault factory on X Layer is `0x5f774371847779910D3381E3080d7F3E0F7D235d`. It has no owner, no settings and no fee, so another launchpad can use it as it is.

There is one vault per key. Its address is known before anything is deployed:

```
address = CREATE2(factory, salt = fingerprint, code = EIP-1167 proxy of VAULT())
```

`vaultOf(bytes32 fingerprint)` on the factory returns the same address and whether the vault has been created. Money can be sent there before it is.

**Before showing or using the address, make the key prove that it opens the vault.** A wrong address locks the money for good. XLaunch signs a harmless order with the new key and runs it as a read-only call first.

To take something out, the key signs `digestOf(calls, nonce, deadline)`:

```
keccak256(abi.encode(
  keccak256("XLaunchQuantumVault.Execute(uint256 chainId,address vault,uint256 nonce,uint256 deadline,bytes32 callsHash)"),
  196, vault, nonce, deadline, keccak256(abi.encode(calls))
))
```

Anyone may send the order. The first one goes through `createAndExecute` on the factory, which also creates the vault; later ones go to `execute` on the vault.

## 3. The text both keys sign

UTF-8, lines joined with `\n`, no line break at the end. Addresses and fingerprints are lowercase. Values in quotes are JSON strings, so a line break inside a description can't pass for a new line of the text.

```
XLaunch launch permit v1
chain: 196
token: 0x…
creator: 0x…
type: pool
pair: 0x…
name: "…"
ticker: "…"
image: "ipfs://…"
description: "…"
x: "…"
telegram: "…"
website: "…"
creator key: 0x… (fingerprint)
creator fees to vault: 0x…
issued: 2026-12-30T17:00:00.000Z
```

- An empty field stays in the text as `""`.
- `creator fees to vault` appears only in a Quantum Launch. It needs the creator's key and signature.
- `token` is the token's own address, known before the launch. A signature copied to another token fits nothing.
- Another launchpad puts its own name in the first line.

XLaunch also has a dividend type with three more lines for its taxes. That type has no vault.

## 4. Where the signatures live

In the token's metadata file, as base64:

```json
{
  "name": "…",
  "image": "ipfs://…",
  "quantum": {
    "v": 1,
    "alg": "ML-DSA-65",
    "issued": 1798650000,
    "platform": { "key": "…", "sig": "…" },
    "creator": { "key": "…", "sig": "…" },
    "vault": "0x…"
  }
}
```

The token's contract has to name this file by its hash (an `ipfs://bafkrei…` link is one). Otherwise the file could be changed after the launch.

## 5. What the launch contract has to do

- Check the launchpad's signature through X Layer's precompile at `0x786C617965720000000000000000000000000100`, and refuse the launch without it. It takes `key ‖ signature ‖ message` and answers with 32 bytes: 1 for a good signature. Check the lengths first, and take every other answer, an empty one included, for a no.
- Cover the token, creator, pair, metadata link and **the fee recipient** with that signature.
- Set the vault as the fee recipient in the launch transaction, before the first trade.

XLaunch's contract checks a short digest with the same facts, `permitDigest` in `XLaunchPoolFactory`. The text of section 3 is for people and for checkers. The creator's signature is not checked on chain at launch; anyone can check it from the file.

## 6. How to check a token

[`v2/scripts/check-launch.mjs`](v2/scripts/check-launch.mjs) does all of the above for tokens of XLaunch. It asks only X Layer and IPFS, never our server, and shares no code with our website.

```bash
cd v2
npm ci
node scripts/check-launch.mjs 0x…
```

In short: ask the factory whether it made the token, get the file and compare its hash with the link, write the text anew from the contract and the file, check both signatures, compute the vault from the creator's key, and ask the contract who receives the fees.

The same check with explanations runs in the browser at [xlaunch.fun/quantum](https://xlaunch.fun/quantum).

## What it does not promise

- It says who signed and where the fees go. It says nothing about whether a token is worth buying.
- Whoever controls the launchpad's fee contract may be able to change the recipient of fees that have **not been collected yet**. At XLaunch that is a 2-of-3 multisig. What has reached the vault is out of its reach. A checker shows such a change: point 4 stops holding.
- A lost key without a guardian means a lost vault.
- The ordinary wallet still launches the token and pays the gas. Only what is in the vault is protected by the ML-DSA-65 key.
- There has been no external audit.
