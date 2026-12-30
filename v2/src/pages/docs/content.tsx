import type { ReactNode } from "react";
import { BRAND, DOMAIN, SOCIAL } from "@/config/brand";
import { CONTRACTS, EARLIER, PERMITS, QUANTUM, RETIRED, SUPPLY, UPGRADES } from "@/config/contracts";
import { NETWORK, PUBLIC_RPC } from "@/config/network";
import { VAULT_FACTORY } from "@/config/quantum";
import { NATIVE_QUOTE, QUOTES } from "@/config/quotes";
import { QuoteIcon } from "@/components/ui";
import { useStats } from "@/lib/api";
import { fmtInt, fmtNum, fmtOkb } from "@/lib/format";
import { useT } from "@/lib/i18n";
import { PQ_KEY_BYTES, PQ_PRECOMPILE, PQ_SIG_BYTES } from "@/lib/pq/statement";
import { DEFAULT_SLIPPAGE, MAX_SLIPPAGE } from "../token/lib";
import { Bullets, Code, ContractRow, Facts, Note, P, Steps, Table, useRich } from "./parts";

// Everything the docs say: a guide for traders and creators, then the reference for developers. The numbers a contract
// can change are read from /api/stats; the rest was read from the contracts (contracts/src). The code samples were run
// against X Layer before they were put here.

export interface DocSection {
  id: string;
  title: string;
  keywords: string;
  body: ReactNode;
}
export interface DocGroup {
  title: string;
  tagline: string;
  sections: DocSection[];
}

/** Section names of the site before this one, so old links still land. */
export const DOC_ALIASES: Record<string, string> = {
  launch: "launching",
  pricing: "trading",
  pools: "trading",
  rewards: "creator-fees",
};

/** What a dividend token's curve on the OKB pair opens at, sells and raises (the factory's launch settings). */
const CURVE = { sold: 793_100_000, kept: 206_900_000, startMcap: 30.9, raise: 94 };
/** Outside sources of calls, as /api/stats names them. */
const SOURCES: Record<string, string> = { gmgn: "GMGN", pump: "pump.fun" };

export function useDocs(): DocGroup[] {
  const t = useT();
  const r = useRich();
  const { data: stats } = useStats();

  const kw = (s: string) => `${s} ${t(s)}`.toLowerCase();
  const brand = BRAND;
  const network = NETWORK.name;
  const share = stats ? fmtNum(stats.creatorShareBps / 100, 0) : "…";
  const rest = stats ? fmtNum(100 - stats.creatorShareBps / 100, 0) : "…";
  const cut = stats ? fmtNum(stats.protocolFeeBps / 100, 0) : "…";
  const feeText = (fee: number | undefined) => (fee ? fmtOkb(fee) : t("free"));
  const launchFee = feeText(stats?.launchFee);
  const target = fmtOkb(NATIVE_QUOTE.graduateAt);
  const startMcap = fmtOkb(Math.round(1.0001 ** NATIVE_QUOTE.startTick * SUPPLY));
  const curveMcap = fmtOkb(Math.round(CURVE.startMcap));
  const curveRaise = fmtOkb(CURVE.raise);
  const outside = (stats?.callSources ?? []).map((s) => SOURCES[s]).filter(Boolean).join(t(", "));
  const origin = typeof location !== "undefined" ? location.origin : `https://${DOMAIN}`;
  const handle = SOCIAL.x.split("/").pop() ?? "";
  const toQuantum = { quantum: { to: "/quantum" } };

  const guide: DocGroup = {
    title: t("Guide"),
    tagline: t("For traders and creators."),
    sections: [
      {
        id: "overview",
        title: t("Overview"),
        keywords: kw("what is launchpad token pool overview uniswap x layer okb"),
        body: (
          <>
            <P>
              {r(
                "{brand} is a launchpad on {network}. Anyone can launch a token in one transaction, and it trades right away. Nobody gets tokens ahead of the others: there is no presale and no team share. The liquidity is locked at launch, and every launch carries a [post-quantum signature](quantum).",
                { brand, network },
                toQuantum,
              )}
            </P>
            <P>
              {r(
                "There are two kinds of tokens. An **instant pool** token opens straight in its own Uniswap pool. A **dividend** token starts on a curve and pays its holders a part of every trade.",
              )}
            </P>
            <Facts
              items={[
                [t("Total supply"), fmtInt(SUPPLY)],
                [t("Launch fee"), launchFee],
                [t("Pool fee"), "1%"],
                [t("To the creator"), t("{p}% of the pool fee", { p: share })],
                [t("Dividend token's tax"), "1–5%"],
                [t("Network"), network],
              ]}
            />
            <Note title={t("Your wallet stays yours")}>
              {t("{brand} has no access to it: every launch, trade and claim is a transaction you confirm yourself. Transactions are final, nobody can undo them.", { brand })}
            </Note>
          </>
        ),
      },
      {
        id: "kinds",
        title: t("Two kinds of tokens"),
        keywords: kw("instant pool dividends compare difference type kind curve uniswap v3 v2"),
        body: (
          <>
            <Table
              head={["", t("Instant pool"), t("Dividends")]}
              rows={[
                [t("Where it starts"), t("In its own Uniswap V3 pool, with the whole supply inside"), t("On a curve that sells {n} of the billion tokens", { n: fmtInt(CURVE.sold) })],
                [t("Starting market cap"), t("about {m}", { m: startMcap }), t("about {m}", { m: curveMcap })],
                [t("What a trade costs"), t("The pool's 1% fee"), t("1.5% on the curve plus the tax; after graduation 0.3% plus the tax")],
                [t("Who earns"), t("The creator, {p}% of the pool fee", { p: share }), t("Holders, the creator and burning, in the parts set at launch")],
                [t("Graduation"), t("A mark; the token stays in its pool"), t("The curve sells out and a Uniswap V2 pool opens")],
                [t("First minutes"), t("No wallet over 2% of the supply"), t("No limit; the tax works against bots")],
              ]}
            />
            <P>{t("The kind, the pair and every rate are chosen at launch and can't be changed later, by the creator or by us.")}</P>
          </>
        ),
      },
      {
        id: "lifecycle",
        title: t("Life of a token"),
        keywords: kw("create launch trade graduation steps lifecycle"),
        body: (
          <Steps
            items={[
              ["01", t("Launch"), t("Name, ticker, image, pair, and a first buy if you like, in one transaction. The launch fee: {fee}. You pay the network's gas, usually a cent or two.", { fee: launchFee })],
              ["02", t("Trading"), t("An instant pool token trades on Uniswap from the first block. A dividend token trades on its curve, and its holders earn from the first trade.")],
              ["03", t("Graduation"), t("Enough money has come in: {target} in the pool, or as much in the token's own pair. A dividend token moves to Uniswap at this point.", { target })],
              ["04", t("After it"), t("The token trades for as long as anyone wants it. The creator's fees and the dividends never end, and the liquidity stays locked.")],
            ]}
          />
        ),
      },
      {
        id: "launching",
        title: t("Launching a token"),
        keywords: kw("create launch image ipfs metadata first buy address 0196 vanity gas cost confirm"),
        body: (
          <Bullets
            items={[
              t("The image can be a PNG, JPG, GIF or WebP of up to 4 MB. It is stored on IPFS together with the description and links, and the link to them is written into the token's contract for good."),
              t("Your first buy happens inside the launch itself, so nobody can get in before you. It is the only head start there is, and the token's page shows how much the creator holds."),
              r(
                "The site looks for an address that ends in `0196`, after {network}'s chain ID. Anyone can make such an ending, so it proves nothing. The [signature](quantum) does.",
                { network },
                toQuantum,
              ),
              t("Usually your wallet asks once. A first buy in the pair's own token adds an approval, and a dividend token on the OKB pair also wraps the OKB first."),
              t("You can send your share of the fees to another wallet from the start."),
            ]}
          />
        ),
      },
      {
        id: "pairs",
        title: t("Pairs"),
        keywords: kw("pair quote okb usdc stock nvidia tesla xstocks graduates at"),
        body: (
          <>
            <P>
              {t(
                "A token is priced in one other token, its pair: OKB, USDC or a tokenized stock. On a stock pair the token's dollar price moves together with the stock, even when nobody trades it. Creator fees and dividends are paid in the pair's token too.",
              )}
            </P>
            <Table
              head={[t("Pair"), t("What it follows"), t("Instant pool graduates at")]}
              rows={QUOTES.map((q) => [
                <span key="p" className="inline-flex items-center gap-2">
                  <QuoteIcon quote={q} className="size-5" />
                  {q.symbol}
                </span>,
                q.name,
                `${fmtInt(q.graduateAt)} ${q.symbol}`,
              ])}
            />
            <Note tone="warn" title={t("About the stocks")}>
              {t(
                "They are xStocks by Backed, in a wrapper that keeps balances steady. You take on the stock's own risk, and the issuer can pause its token. Some of them are hardly traded on {network} yet: then the launch form and the trade panel warn you.",
                { network },
              )}
            </Note>
          </>
        ),
      },
      {
        id: "trading",
        title: t("Buying and selling"),
        keywords: kw("buy sell swap slippage price impact route approve okb"),
        body: (
          <>
            <P>
              {t(
                "Pay with the pair's token or with OKB. OKB goes through Uniswap pools to the pair's token and on to yours in the same transaction; the site compares the ways it knows and takes the best. Selling works the same way back.",
              )}
            </P>
            <Bullets
              items={[
                t("Before you confirm you see what you receive, the least you can receive, the price impact and what is lost on the way through OKB. When that loss is large, you have to agree to it first."),
                t("Slippage is how much the price may move against you while the trade waits: {d}% unless you change it, {max}% at most. A trade that would do worse is cancelled, and only the gas is spent.", {
                  d: DEFAULT_SLIPPAGE / 100,
                  max: MAX_SLIPPAGE / 100,
                }),
                t("The first sale of a token needs an approval, later ones don't. Buying with the pair's token approves that amount only."),
                t("Moving tokens between wallets is never taxed."),
                t("An instant pool token sits in an ordinary Uniswap V3 pool, so any wallet, bot or aggregator on {network} can trade it as well.", { network }),
              ]}
            />
          </>
        ),
      },
      {
        id: "token-page",
        title: t("The token's page"),
        keywords: kw("chart candles marks indicators holders watchlist og share"),
        body: (
          <Bullets
            items={[
              t("The chart shows the market cap or the price in dollars, as candles or a line, from one second to a day. Point at a candle to see its volume and how much the price moved in it."),
              r("Under **Indicators** you choose which marks appear on it: the creator's trades, your own, calls, burns and fee claims."),
              r("**Holders** lists the wallets with what they bought, sold and earned, and how much of the supply the ten largest hold."),
              r("**OG** marks the first token launched here under its name, once a later one has taken the same name. It does not say who launched it."),
              t("The star adds a token to your watchlist, which is kept in this browser only."),
              t("You can share your result in a token as a short video or a picture. Your browser makes it."),
            ]}
          />
        ),
      },
      {
        id: "graduation",
        title: t("Graduation"),
        keywords: kw("graduation graduated curve sold out pair opens liquidity burned target"),
        body: (
          <>
            <P>
              {t(
                "An instant pool token graduates when its pool holds {target}, or the amount of its own pair in the table above. Nothing moves: it was in a real Uniswap pool from the first block and stays there. Graduated tokens get a mark and a place among the graduated.",
                { target },
              )}
            </P>
            <P>
              {t(
                "A dividend token graduates when the last token on its curve is sold, after about {raise} on the OKB pair. In that same transaction a Uniswap V2 pool opens at the curve's last price, with everything the curve raised and the {kept} tokens it kept back. The pool's shares are burned, so nobody can take the liquidity out.",
                { raise: curveRaise, kept: fmtInt(CURVE.kept) },
              )}
            </P>
            <Bullets
              items={[t("The buy that empties the curve takes only what is left, and the rest of the money comes back."), t("There is no deadline. A token that never graduates keeps trading and keeps earning.")]}
            />
            <Note tone="warn" title={t("Not a mark of quality")}>
              {t("It says that money came in. It says nothing about the token, its creator or tomorrow's price.")}
            </Note>
          </>
        ),
      },
      {
        id: "fees",
        title: t("Fees"),
        keywords: kw("fee creator platform burn pool curve tax launch cost"),
        body: (
          <>
            <Table
              head={[t("What"), t("How much"), t("Where it goes")]}
              rows={[
                [t("Launch"), launchFee, brand],
                [t("Instant pool: a buy"), t("1%, in the pair's token"), t("{p}% to the creator, {x}% to {brand}", { p: share, x: rest, brand })],
                [t("Instant pool: a sale"), t("1%, in the token itself"), t("{p}% burned, {x}% to {brand}", { p: share, x: rest, brand })],
                [t("Dividend token: the curve"), "1.5%", brand],
                [t("Dividend token: the tax"), t("1 to 5% on a buy and on a sale"), t("{c}% to {brand}, the rest to holders, the creator and burning", { c: cut, brand })],
                [t("Dividend token: after graduation"), t("0.3% on top of the tax"), t("Stays in the pool")],
              ]}
            />
            <P>{t("A token keeps the creator's share it was launched with. Tokens launched before 27 December 2026 have 60%.")}</P>
            <P>
              {r(
                "Burned tokens of an instant pool go to `0x…dEaD`, an address nobody has a key to: they are gone, though explorers still count them in the total supply. A dividend token destroys them, and its total supply falls.",
              )}
            </P>
          </>
        ),
      },
      {
        id: "creator-fees",
        title: t("Creator's earnings"),
        keywords: kw("creator fees claim payout wallet recipient earn wokb"),
        body: (
          <>
            <P>
              {r(
                "On an instant pool token your share gathers in the locked pool. Claim it whenever you like, on the token's page or for all your tokens at once on the [Claim](claim) page. There is no minimum and no deadline. It is paid in the pair's token, and in plain OKB on the OKB pair.",
                {},
                { claim: { to: "/claim" } },
              )}
            </P>
            <Bullets
              items={[
                t("On a dividend token your part comes to your wallet by itself, each time the tax is shared out."),
                t("You can move a dividend token's payout to another wallet yourself, on its page. An instant pool token's payout is chosen at launch; later only {brand} can move it, and does so for community takeovers.", { brand }),
                t("Anyone can start a payout, but the money always goes to the creator's wallet."),
              ]}
            />
          </>
        ),
      },
      {
        id: "dividends",
        title: t("Dividends"),
        keywords: kw("dividends holders tax reward payout claim 1000 tokens wokb stock"),
        body: (
          <>
            <P>
              {t(
                "The creator of a dividend token sets a tax of 1 to 5% on buys and on sales. {brand} takes {c}% of the tax. The rest is split between the holders, the creator and burning, as the creator chose at launch; the holders' part can't be zero.",
                { brand, c: cut },
              )}
            </P>
            <P>
              {t("The holders' part is shared by balance among wallets with at least 1,000 tokens, in the pair's token. Hold a token on the NVIDIA pair, and you are paid in tokenized NVIDIA stock.")}
            </P>
            <Bullets
              items={[
                t("Dividends come by themselves. Every trade pays the next holders in line, and our server moves the line along. One wallet is paid at most once an hour."),
                t("Don't want to wait? The Claim button pays you everything that is yours at once."),
                t("On the curve the tax is taken in the pair's token and shared right away. After graduation it gathers in the token and is sold little by little, so that it doesn't push the price down."),
                t("There is nothing to burn on the curve yet, so there the burning part goes to the holders and the creator."),
                t("On the OKB pair dividends come as WOKB, wrapped OKB. The site turns it into OKB in one click."),
              ]}
            />
          </>
        ),
      },
      {
        id: "protection",
        title: t("Snipe protection"),
        keywords: kw("snipe bot limit max wallet 2% 366 blocks first minutes"),
        body: (
          <>
            <P>
              {t(
                "For the first 366 blocks after a launch, about six minutes, no wallet can hold more than 2% of an instant pool token's supply. A buy or a transfer that would go over it fails. After that the limit is gone, and nobody can bring it back.",
              )}
            </P>
            <Bullets
              items={[
                t("The creator's first buy lands inside the launch, before the limit starts. After it the creator is held to the same 2%."),
                t("Dividend tokens have no limit. Their tax makes a quick in and out expensive, and the holders get it."),
              ]}
            />
          </>
        ),
      },
      {
        id: "quantum",
        title: t("Quantum signatures"),
        keywords: kw("quantum post-quantum ml-dsa-65 signature fips 204 verify permit check genuine copy"),
        body: (
          <>
            <P>
              {r(
                "Wallets sign with a method that a strong enough quantum computer could break one day. None exists today. {brand} already signs every launch with **ML-DSA-65** (FIPS 204), a standard made to withstand one, and {network} has had a verifier for it built in since 23 December 2026.",
                { brand, network },
              )}
            </P>
            <P>
              {t(
                "The signature covers the token's own address and everything fixed at its launch. It is kept in the token's file on IPFS, and the link to that file is part of the token's contract. So it stays with the token even if this site is gone.",
              )}
            </P>
            <Bullets
              items={[
                t("A copy of a token can't pass for the original: the signature names the original's address."),
                t("A changed name, picture, link or fee shows at once."),
                t("If the creator signed with a quantum key of their own, nobody else could have launched the token in their name."),
              ]}
            />
            <P>
              {r(
                "Check any token on the [Quantum](quantum) page. Your browser rebuilds the signed text from the contract and the file, checks the signature itself and then asks the network. All you take from us is which key is ours.",
                {},
                toQuantum,
              )}
            </P>
            <h3 className="mt-7 text-[16px] font-semibold text-ink">{t("How the signed text is built")}</h3>
            <Code caption={t("The launch permit")}>{`
XLaunch launch permit v1
chain: 196
token: 0x…                the token's address
creator: 0x…              the wallet that launched it
type: pool                or: dividend
pair: 0x…                 the pair token's address
name: "Lunar Cat"
ticker: "LCAT"
image: "ipfs://…"
description: "…"
x: ""
telegram: ""
website: ""
buy tax bps: 300          these three lines only
sell tax bps: 300         for a dividend token
split bps: holders 7000, creator 2000, burn 1000
creator key: none         or: the fingerprint of the creator's key
creator fees to vault: 0x…    this line only in a Quantum Launch
issued: 2026-12-27T10:00:00.000Z
`}</Code>
            <Bullets
              items={[
                t("Lines are joined by one line break, with none at the end, in UTF-8. The notes on the right are not part of it."),
                t("Addresses are lowercase. Name, ticker, image, description and links are written as JSON strings, exactly as the contract and the file have them."),
                r("The file holds the rest under `quantum`: the time, our key and signature, and the creator's when they signed. Both sign the same text."),
                t("A fingerprint is the keccak-256 hash of the {n} bytes of a public key.", { n: fmtInt(PQ_KEY_BYTES) }),
              ]}
            />
            <Note tone="ink" title={t("What it does not do")}>
              {t("It does not make your wallet, the pools or the network quantum-proof: they still run on today's cryptography. And it promises nothing about the price. A signed token can lose all of its value.")}
            </Note>
          </>
        ),
      },
      {
        id: "quantum-key",
        title: t("Your quantum key"),
        keywords: kw("quantum key personal password backup file lost release profile"),
        body: (
          <>
            <P>
              {r(
                "On the [Quantum](key) page you can make a quantum key of your own and link it to your wallet. It is 32 random bytes made in your browser. They are kept there encrypted with your password, and in the backup file you save.",
                {},
                { key: { to: "/quantum#key" } },
              )}
            </P>
            <Bullets
              items={[
                t("It signs your launches next to ours. If someone launches from your wallet without it, the token's page says so."),
                t("Your name, picture and bio on the site change only with its signature."),
                t("Another key can replace it only with its consent. The wallet alone can ask to let it go: that takes 7 days, the site warns you, and the key can refuse."),
                t("We never see the key or the password, so we can't bring them back. Save the backup file."),
              ]}
            />
            <Note tone="ink" title={t("Where the link is kept")}>
              {t("That this wallet belongs to this key is recorded by {brand}, not on the chain.", { brand })}
            </Note>
          </>
        ),
      },
      ...(VAULT_FACTORY
        ? [
            {
              id: "quantum-launch",
              title: "Quantum Launch",
              keywords: kw("quantum launch vault creator fees key mark badge"),
              body: (
                <>
                  <P>
                    {t(
                      "In a Quantum Launch your own quantum key signs the launch next to ours, and your share of the trading fees goes to your vault from the first trade. Turn it on in the launch form. It works for instant pools: a dividend token can't name a vault at launch.",
                    )}
                  </P>
                  <Bullets
                    items={[
                      t("Before the launch your key proves to the network that it opens the vault. That is free and sends no transaction."),
                      t("The vault's address is a line of the signed text, so anyone can check it. The launch contract accepts no other fee wallet for that launch."),
                      t("Anyone can collect the fees from the pool, and they land in the vault. To spend them, sign an order with your key on the Quantum page."),
                      t("The owner of our contracts can point a token's payout at another wallet, as with every token here. The token then loses the mark. What is already in the vault is out of our reach."),
                    ]}
                  />
                </>
              ),
            },
            {
              id: "vault",
              title: t("Quantum vault"),
              keywords: kw("vault safe guardian recover quantum key store tokens"),
              body: (
                <>
                  <P>
                    {t(
                      "A vault is a small contract of your own on {network}. Whatever you send to its address moves out only with your quantum key's signature. Any wallet can carry the signed order and pay the gas, and no wallet can write one.",
                      { network },
                    )}
                  </P>
                  <Bullets
                    items={[
                      t("Dividends keep coming in, and you claim them into the vault."),
                      t("Lose the key and its backup, and what is inside is lost, unless you set a guardian: a wallet that can hand the vault to a new key after a wait of 7 to 365 days. Your key can refuse it at any time before that."),
                      t("Whoever steals the guardian's wallet can take the vault once the wait is over and nobody has refused."),
                      t("The contracts can't be changed or stopped by anyone, us included, and no outside firm has audited them. Start with a small amount."),
                    ]}
                  />
                </>
              ),
            },
          ]
        : []),
      {
        id: "calls",
        title: t("Calls"),
        keywords: kw("calls call callouts chart gmgn pump.fun likes kings"),
        body: (
          <>
            <P>{t("A call is a short public take on a token by someone who holds it, up to 280 characters. The site keeps the price of that moment and shows how the token did afterwards.")}</P>
            <Bullets
              items={[
                t("Any holder who has signed in can call a token, once every 2 minutes."),
                t("With at least 100,000 tokens you can put your call on the chart."),
                r("The [Calls](calls) page shows the newest calls and the best callers of the day.", {}, { calls: { to: "/calls" } }),
                ...(outside ? [t("Calls from {sources} are shown next to ours and carry their mark. We show them as they are and can't vouch for them.", { sources: outside })] : []),
              ]}
            />
            <Note tone="warn" title={t("An opinion, not advice")}>
              {t("Whoever calls a token usually holds it and gains when you buy.")}
            </Note>
          </>
        ),
      },
      {
        id: "pnl",
        title: t("PnL and leaders"),
        keywords: kw("pnl profit loss leaderboard leaders rank realized unrealized average cost"),
        body: (
          <Bullets
            items={[
              t("Spent is what your buys cost and received is what your sales brought, fees and taxes included. Trades in other pairs count in OKB, at the rate of that moment."),
              t("Realized profit is what your sales brought over the average price you paid. Unrealized profit is what the tokens you still hold from buying are worth now, over the same average."),
              t("Tokens sent to you by another wallet have a value but are not a profit. Dividends and creator fees are shown separately."),
              t("Leaders are ranked by what their trades made within the window: 24 hours, 7 days, 30 days or all time."),
            ]}
          />
        ),
      },
      {
        id: "profiles",
        title: t("Profiles and following"),
        keywords: kw("profile follow followers notes name avatar portfolio"),
        body: (
          <Bullets
            items={[
              t("Every wallet has a page with its tokens, trades, profit, launches and calls. All but the calls comes from the chain, where anyone can see it."),
              t("A name, picture, banner and bio are yours to add. Saving them takes a free signature from your wallet."),
              t("Follow a wallet to see its calls in a feed of their own, and to find it among a token's holders."),
            ]}
          />
        ),
      },
      {
        id: "wallets",
        title: t("Wallets and signing in"),
        keywords: kw("wallet connect okx metamask walletconnect sign in session gas network"),
        body: (
          <Bullets
            items={[
              t("Any wallet for Ethereum networks works: OKX Wallet, MetaMask, Rabby and others in the browser, or a phone wallet over WalletConnect. If it is on another network, the site asks it to switch."),
              t("Gas is paid in OKB. A trade usually costs less than a cent."),
              t("Signing in is a signed message, not a transaction. It is free and gives no access to your money. You need it for calls, likes, follows and notes, and it lasts 7 days."),
              t("Your notes and the list of wallets you follow are seen by you alone."),
            ]}
          />
        ),
      },
      {
        id: "cto",
        title: t("Community takeovers"),
        keywords: kw("cto community takeover abandoned creator payout"),
        body: (
          <>
            <P>
              {t(
                "When a token's creator walks away, its community can take over: its social accounts and, where the contracts allow it, the creator's payouts. This is for tokens their creator has clearly abandoned, with an active community that asks for it.",
              )}
            </P>
            <P>{r("Requests are reviewed by the {brand} team. A form is on its way; until then write to [@{handle} on X](x).", { brand, handle }, { x: { href: SOCIAL.x } })}</P>
            <Note title={t("What a takeover changes")}>
              {t("Only the wallet that gets the creator's payouts, and what the creator could edit on the site. The token, its pool, its locked liquidity and the holders' dividends stay as they are. It is no endorsement and says nothing about the token's safety or value.")}
            </Note>
          </>
        ),
      },
      {
        id: "risks",
        title: t("Risks"),
        keywords: kw("risk disclaimer audit volatility scam imitation loss"),
        body: (
          <Bullets
            items={[
              t("Most of these tokens go to zero. Trade only what you can afford to lose."),
              t("Locked liquidity means the token's creator can't pull it out. It is not a floor under the price."),
              t("Anyone can launch a token with any name and picture. Being named after a person or a company does not mean they had anything to do with it. Check the address."),
              t("A token on a stock pair carries the stock's risk too, and depends on other people's pools for the way through OKB. The issuer of the stock tokens can pause them and change their contracts."),
              t("Starting prices and graduation marks are set by hand and drift with the market."),
              t("We review and test our contracts ourselves; no outside audit has been published. Contracts can fail."),
              t("Nothing on this site is investment advice."),
            ]}
          />
        ),
      },
      {
        id: "faq",
        title: t("Questions"),
        keywords: kw("faq questions answers rug price moved never graduates"),
        body: (
          <>
            {(
              [
                [
                  t("Can the liquidity be pulled?"),
                  t("No. An instant pool token's position sits in a contract that has no way to give it back, and a dividend token's pool shares are burned. This holds for the creator and for us."),
                ],
                [t("What if my token never graduates?"), t("Nothing bad. It keeps trading, and you keep earning. There is no deadline.")],
                [t("Why did my token's dollar price move when nobody traded?"), t("It is priced in its pair. When OKB or the stock moves, the token's dollar price moves with it.")],
                [t("Can I buy a token on a stock pair with OKB?"), t("Yes, in one transaction. If the pools on the way are too thin, the panel tells you how much would be lost, and you can pay with the pair's token instead.")],
                [t("Can I change my token after the launch?"), t("No. The name, picture, links, pair and rates are fixed for good. Only the payout wallet can change.")],
              ] as const
            ).map(([q, a]) => (
              <div key={q} className="my-4">
                <h3 className="text-[15px] font-semibold text-ink">{q}</h3>
                <p className="mt-1 text-[15px] leading-[1.7] text-muted">{a}</p>
              </div>
            ))}
          </>
        ),
      },
    ],
  };

  const group = (title: string, note: string, rows: [string, string, string][]) => (
    <div key={title} className="mt-6">
      <h3 className="text-[15px] font-semibold text-ink">{title}</h3>
      <p className="mt-0.5 text-[13.5px] text-muted">{note}</p>
      <div className="mt-2.5 overflow-hidden rounded-[12px] border border-line">
        {rows.map(([label, address, what]) => (
          <ContractRow key={address} label={label} address={address} note={what} />
        ))}
      </div>
    </div>
  );

  const developers: DocGroup = {
    title: t("For developers"),
    tagline: t("Everything can be read and done on the chain."),
    sections: [
      {
        id: "network",
        title: t("Network"),
        keywords: kw("chain id rpc explorer network x layer block time"),
        body: (
          <>
            <Table
              mono={[1]}
              rows={[
                [t("Network"), network],
                [t("Chain ID"), NETWORK.chainId],
                [t("Gas token"), t("OKB, 18 decimals")],
                [t("Public node"), PUBLIC_RPC],
                [t("Explorer"), NETWORK.explorer],
                [t("Block time"), t("about 1 second")],
                ["Multicall3", CONTRACTS.multicall],
              ]}
            />
            <P>{t("The public node takes at most 10 calls in a batch and 100 blocks in one request for logs.")}</P>
          </>
        ),
      },
      {
        id: "contracts",
        title: t("Contracts"),
        keywords: kw("address addresses factory locker deployer curve router wokb uniswap precompile"),
        body: (
          <>
            {group(t("Instant pool"), t("A launch puts the whole supply into a Uniswap V3 pool."), [
              [t("Factory"), CONTRACTS.factory, t("Launches tokens")],
              [t("Liquidity locker"), CONTRACTS.locker, t("Holds the pool positions and pays out the fees")],
              [t("Token deployer"), CONTRACTS.tokenDeployer, t("Creates the tokens with CREATE2")],
            ])}
            {group(t("Dividends"), t("A curve first, then a Uniswap V2 pool whose shares are burned."), [
              [t("Dividend factory"), CONTRACTS.taxFactory, t("Launches dividend tokens and their curves")],
              [t("Token deployer"), CONTRACTS.taxDeployer, t("Creates the tokens with CREATE2")],
              [t("Curve router"), CONTRACTS.curveRouter, t("Trades a curve against OKB")],
            ])}
            {QUANTUM.vaultFactory || QUANTUM.keys
              ? group(t("Quantum"), t("Vaults that answer to an ML-DSA-65 key, and the list of our keys."), [
                  ...(QUANTUM.vaultFactory ? [[t("Vault factory"), QUANTUM.vaultFactory, t("Opens vaults")] as [string, string, string]] : []),
                  ...(QUANTUM.keys ? [[t("Key registry"), QUANTUM.keys, t("Keeps the platform's keys")] as [string, string, string]] : []),
                ])
              : null}
            {UPGRADES && group(t("Updates"), t("The factories and the locker answer to one contract, where a replacement of their code waits in public."), [[t("Updates"), UPGRADES, t("Replaces the code after at least 48 hours")]])}
            {EARLIER &&
              group(t("The second version"), t("Closed to new launches. Its tokens still trade, and its creators are still paid."), [
                [t("Factory"), EARLIER.factory, t("Launched instant pool tokens")],
                [t("Liquidity locker"), EARLIER.locker, t("Holds their pool positions and pays out the fees")],
                [t("Dividend factory"), EARLIER.taxFactory, t("Launched dividend tokens")],
              ])}
            {group(t("The first version"), t("This site no longer launches here. Its tokens still trade, and its creators are still paid."), [
              [t("Factory"), RETIRED.factory, t("Launched the first tokens")],
              [t("Liquidity locker"), RETIRED.locker, t("Holds their pool positions and pays out the fees")],
            ])}
            {group(t("Of the network"), t("By Uniswap Labs and X Layer, not ours."), [
              ["Uniswap V3 Factory", CONTRACTS.uniFactory, t("Creates the pools")],
              ["NonfungiblePositionManager", CONTRACTS.positions, t("Keeps the positions the locker holds")],
              ["SwapRouter02", CONTRACTS.router, t("What this site trades through")],
              ["QuoterV2", CONTRACTS.quoter, t("Prices before a trade")],
              ["WOKB", CONTRACTS.wokb, t("Wrapped OKB, the pair token of OKB pools")],
              [t("ML-DSA-65 verifier"), PQ_PRECOMPILE, t("Checks post-quantum signatures, built into the network")],
            ])}
          </>
        ),
      },
      {
        id: "launch-code",
        title: t("Launching from code"),
        keywords: kw("launchToken factory salt predictTokenAddress viem code metadata json"),
        body: PERMITS ? (
          <>
            <P>{t("The launch contracts take a token only with our quantum signature. This site gives it out for launches made here, so there is no launching past it.")}</P>
            <P>{r("What gets signed is `permitDigest(…)` of the factory: the creator, the token's address, its name, ticker, file, pair and fees, and a deadline. Nothing else can be launched with it.")}</P>
          </>
        ) : (
          <>
            <Code>{`
import { createPublicClient, createWalletClient, custom, http, parseAbi, parseEther, zeroAddress, zeroHash } from "viem";

const FACTORY = "${CONTRACTS.factory}";
const abi = parseAbi([
  "struct Token { string name; string symbol; string metadataURI; address rewardRecipient; }",
  "function launchFee() view returns (uint256)",
  "function predictTokenAddress(address creator, bytes32 salt) view returns (address)",
  "function launchToken(Token token, uint256 pairId, uint256 dexId, bytes32 salt, uint256 minTokensOut, uint256 pairAmountIn) payable returns (address token, address pool, uint256 positionId)",
]);

const fee = await client.readContract({ address: FACTORY, abi, functionName: "launchFee" });
const firstBuy = parseEther("0.5"); // optional

await wallet.writeContract({
  address: FACTORY,
  abi,
  functionName: "launchToken",
  args: [
    { name: "Lunar Cat", symbol: "LCAT", metadataURI: "ipfs://…", rewardRecipient: zeroAddress }, // zero: you
    0n,       // the pair: 0 is OKB
    0n,       // the only DEX
    zeroHash, // any salt; with your address it decides the token's address
    0n,       // the least the first buy may bring
    0n,       // first buy on other pairs, in the pair's token (approve the factory first)
  ],
  value: fee + firstBuy, // on other pairs: the fee alone
});
`}</Code>
            <Bullets
              items={[
                r("`metadataURI` points to a JSON file with `name`, `symbol`, `description`, `image`, `twitter`, `telegram` and `website`."),
                r("Pairs: `launchConfigCount()` and `getLaunchConfig(id)` on the factory."),
                r(
                  "Dividend tokens are launched by the dividend factory: `launchToken(params, configId, salt, initialBuy, minTokensOut)`. The first buy is always pulled as an ERC-20, WOKB on the OKB pair.",
                ),
                t("Only launches made on this site carry our quantum signature."),
              ]}
            />
          </>
        ),
      },
      {
        id: "trade-code",
        title: t("Trading from code"),
        keywords: kw("exactInputSingle swap router curve buy sell buyWithNative viem code"),
        body: (
          <>
            <Code>{`
// An instant pool token on the OKB pair: an ordinary Uniswap V3 swap, fee tier 1%.
const ROUTER = "${CONTRACTS.router}";
const WOKB = "${CONTRACTS.wokb}";
const abi = parseAbi([
  "struct Swap { address tokenIn; address tokenOut; uint24 fee; address recipient; uint256 amountIn; uint256 amountOutMinimum; uint160 sqrtPriceLimitX96; }",
  "function exactInputSingle(Swap swap) payable returns (uint256 amountOut)",
]);
const amountIn = parseEther("0.1");
await wallet.writeContract({
  address: ROUTER,
  abi,
  functionName: "exactInputSingle",
  args: [{ tokenIn: WOKB, tokenOut: token, fee: 10_000, recipient: me, amountIn, amountOutMinimum: minOut, sqrtPriceLimitX96: 0n }],
  value: amountIn,
});
`}</Code>
            <Table
              head={[t("Dividend token"), t("How")]}
              mono={[0]}
              rows={[
                ["curve.buy(quoteIn, minTokensOut)", t("On the curve, paid with the pair's token: approve the curve first")],
                ["curve.sell(tokensIn, minQuoteOut)", t("The same way back: approve the token to the curve")],
                ["curveRouter.buyWithNative(curve, path, minTokensOut)", t("Paid with OKB; the path is a Uniswap V3 path from WOKB to the pair's token")],
                ["curveRouter.sellToNative(curve, tokensIn, path, minNativeOut)", t("Back into OKB; the path runs the other way")],
                [t("after graduation"), t("Any Uniswap V2 router, with the functions that support a fee on transfer")],
              ]}
            />
          </>
        ),
      },
      {
        id: "state",
        title: t("Reading the state"),
        keywords: kw("read view functions isXLaunchToken getLaunchedToken claimable progress"),
        body: (
          <Table
            head={[t("Function"), t("What it returns")]}
            mono={[0]}
            rows={[
              ["factory.isXLaunchToken(token)", t("Whether the factory launched this token; the dividend factory has it too")],
              ["factory.getLaunchedToken(token)", t("The creator, pool, pair token and position")],
              ["taxFactory.getLaunchedToken(token)", t("The creator, curve, pair token, dividend contract and pool")],
              ["token.metadataURI()", t("The link to the token's file")],
              ["token.maxWalletAmount() · restrictionsActive()", t("The wallet limit and whether it still holds")],
              ["locker.positionMeta(positionId)", t("The creator, token, pair and creator's share of a locked position")],
              ["locker.rewardRecipient(positionId)", t("Who gets the creator's share")],
              ["curve.quoteRaised() · tokensLeft() · progressBps()", t("How far a curve has got")],
              ["distributor.claimable(wallet)", t("Dividends waiting for a wallet")],
              ["token.buyTaxBps() · sellTaxBps() · dividendBps()", t("A dividend token's rates, in hundredths of a percent")],
            ]}
          />
        ),
      },
      {
        id: "events",
        title: t("Events"),
        keywords: kw("events TokenLaunched FeesCollected Graduated Bought Sold index"),
        body: (
          <>
            <Table
              head={[t("Event"), t("When")]}
              mono={[0]}
              rows={[
                ["factory.TokenLaunched(token, deployer, pool, pairToken, …)", t("An instant pool token was launched")],
                ["taxFactory.TokenLaunched(token, creator, curve, pairToken, distributor, …)", t("A dividend token was launched")],
                ["curve.Bought · curve.Sold", t("A trade on a curve, with the fee and the tax")],
                ["taxFactory.Graduated(token, pair, tokens, quote)", t("A curve sold out and its pool opened")],
                ["locker.FeesCollected(positionId, token, …)", t("Pool fees were paid out, and the creator's part of those taken in the token was burned")],
                ["locker.RewardRecipientChanged · taxFactory.CreatorRecipientChanged", t("The creator's payout moved to another wallet")],
                ["token.FundsSplit(toDividends, toCreator, toProtocol)", t("The tax of a dividend token was shared out")],
                ["distributor.Claimed(holder, amount)", t("A holder claimed dividends")],
              ]}
            />
            <Note tone="ink" title={t("Mind the units")}>
              {t("Amounts are in the pair's token, not always in OKB, and USDC has 6 decimals. Curves also emit the Swap and Sync events of a Uniswap V2 pool, so that trackers can read them.")}
            </Note>
          </>
        ),
      },
      {
        id: "verify",
        title: t("Checking a signature from code"),
        keywords: kw("verify ml-dsa-65 precompile signature code viem quantum check"),
        body: (
          <>
            <P>
              {t("This asks {network} itself, without our server. The verifier takes the key, the signature and the text one after another ({k} + {s} bytes + the text) and answers 1 or 0.", {
                network,
                k: fmtInt(PQ_KEY_BYTES),
                s: fmtInt(PQ_SIG_BYTES),
              })}
            </P>
            <Code>{`
import { concat, createPublicClient, http, parseAbi, stringToHex, toHex } from "viem";

const client = createPublicClient({ transport: http("${PUBLIC_RPC}") });
const VERIFIER = "${PQ_PRECOMPILE}";
const abi = parseAbi([
  "struct Launch { address deployer; address pool; address pairToken; uint256 positionId; uint256 launchConfigId; uint256 dexId; }",
  "function getLaunchedToken(address token) view returns (Launch)",
  "function metadataURI() view returns (string)",
  "function name() view returns (string)",
  "function symbol() view returns (string)",
]);

const read = (functionName) => client.readContract({ address: token, abi, functionName });
const [uri, name, symbol] = await Promise.all([read("metadataURI"), read("name"), read("symbol")]);
const launch = await client.readContract({ address: FACTORY, abi, functionName: "getLaunchedToken", args: [token] });
const file = await (await fetch(uri.replace("ipfs://", "https://ipfs.filebase.io/ipfs/"))).json();

const text = [
  "XLaunch launch permit v1",
  "chain: 196",
  \`token: \${token.toLowerCase()}\`,
  \`creator: \${launch.deployer.toLowerCase()}\`,
  "type: pool",
  \`pair: \${launch.pairToken.toLowerCase()}\`,
  \`name: \${JSON.stringify(name)}\`,
  \`ticker: \${JSON.stringify(symbol)}\`,
  \`image: \${JSON.stringify(file.image)}\`,
  \`description: \${JSON.stringify(file.description)}\`,
  \`x: \${JSON.stringify(file.twitter)}\`,
  \`telegram: \${JSON.stringify(file.telegram)}\`,
  \`website: \${JSON.stringify(file.website)}\`,
  "creator key: none", // or the keccak-256 of the creator's key, when file.quantum.creator is there
  ...(file.quantum.vault ? [\`creator fees to vault: \${file.quantum.vault}\`] : []), // a Quantum Launch
  \`issued: \${new Date(file.quantum.issued * 1000).toISOString()}\`,
].join("\\n");

const hex = (base64) => toHex(Uint8Array.from(atob(base64), (c) => c.charCodeAt(0)));
const { key, sig } = file.quantum.platform; // compare the key with ours on the Quantum page
const { data } = await client.call({ to: VERIFIER, data: concat([hex(key), hex(sig), stringToHex(text)]) });
console.log("genuine:", BigInt(data ?? "0x0") === 1n);
`}</Code>
          </>
        ),
      },
      {
        id: "api",
        title: t("Public API"),
        keywords: kw("rest api endpoints websocket json tokens trades candles holders"),
        body: (
          <>
            <P>
              {r("The site reads its data as JSON from `{api}`, and so can you. It may change without notice, and it limits how often you can ask. For anything important read the chain.", { api: `${origin}/api` })}
            </P>
            <Table
              head={[t("Request"), t("What it returns")]}
              mono={[0]}
              rows={[
                ["/api/tokens?sort=&filter=&quote=&q=&limit=&offset=", t("Tokens. sort: trending, new, mcap, volume, graduating, active; filter: all, climbing, graduated, dividend, stocks, quantum; quote: a pair token's address")],
                ["/api/tokens/:address", t("One token: price, market cap, volume, holders, progress")],
                ["/api/tokens/:address/trades?limit=&before=", t("Its latest trades")],
                ["/api/tokens/:address/candles?interval=900&unit=native", t("Its candles: the interval in seconds, prices in OKB or, with unit=native, in the pair's token")],
                ["/api/tokens/:address/holder-stats", t("Its holders with their profit")],
                ["/api/tokens/:address/metadata", t("Its file, with the quantum signatures inside")],
                ["/api/tokens/:address/burns", t("When and how much of it was burned")],
                ["/api/tokens/:address/dividends · /fee-claims", t("Dividends paid to its holders; creator fees earned and claimed")],
                ["/api/tokens/:address/calls · /api/calls", t("Calls on one token, and the newest calls of all")],
                ["/api/quantum", t("The platform's quantum keys")],
                ["/api/users/:address", t("A wallet's positions, profit and launched tokens")],
                ["/api/traders?window=24h&sort=pnl", t("Leaders")],
                ["/api/trades/recent · /api/stats · /api/health", t("The latest trades, totals of the site, whether the data is up to date")],
              ]}
            />
            <P>
              {r("Live updates come over a WebSocket at `{ws}`. Send `{\"sub\":\"tape\"}` for every trade or `{\"sub\":\"token:0x…\"}` for one token.", {
                ws: `${origin.replace(/^http/, "ws")}/api/ws`,
              })}
            </P>
          </>
        ),
      },
      {
        id: "admin",
        title: t("What we can and can't change"),
        keywords: kw("owner admin powers security upgrade pause"),
        body: (
          <>
            {PERMITS ? (
              <>
                <P>
                  {r(
                    "The factories and the liquidity locker have one owner. It can replace their code, to fix mistakes and to add to it: a replacement signed with our quantum key waits at least 48 hours on the network before it takes effect, one without that signature 14 days. Until then anyone can see it with `proposalOf(contract)` on the updates contract.",
                  )}
                </P>
                <P>{t("Nobody can change the code of tokens, curves and dividend payouts, or of the contracts of the first two versions.")}</P>
              </>
            ) : (
              <P>{t("Each factory has one owner wallet, an ordinary one. None of the contracts can be upgraded.")}</P>
            )}
            <Table
              head={[t("The owner can"), t("Nobody can")]}
              rows={[
                [t("Stop and resume new launches"), t("Stop trading in a token that is live")],
                [t("Set the launch fee, the creator's share and our part of the tax for tokens launched later"), t("Change the fees, taxes or splits of a token that is live")],
                [t("Add pairs and set starting prices for tokens launched later"), t("Change a live token's pair, supply or details, or mint more of it")],
                [t("Point a token's creator payout at another wallet, for community takeovers"), PERMITS ? t("Take out the liquidity of a graduated dividend token, or touch the holders' dividends") : t("Take out locked liquidity or touch the holders' dividends")],
                ...(PERMITS ? [[t("Replace the code of the factories and the locker after the wait. New code could reach the liquidity the locker holds, or keep dividend tokens from graduating"), t("Replace the code of a live token, its curve or its dividend payouts")]] : []),
              ]}
            />
          </>
        ),
      },
      {
        id: "support",
        title: t("Contact"),
        keywords: kw("contact help support x twitter"),
        body: <P>{r("Questions, mistakes in these docs, help with an integration: [@{handle} on X](x).", { handle }, { x: { href: SOCIAL.x } })}</P>,
      },
    ],
  };

  return [guide, developers];
}
