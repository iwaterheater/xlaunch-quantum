import { useState } from "react";
import { BRAND } from "@/config/brand";
import { PERMITS } from "@/config/contracts";
import { NETWORK } from "@/config/network";
import { ChipIcon, ChipIconTile } from "@/components/ChipIcons";
import { TradeTape } from "@/components/token";
import { cx, SectionHead } from "@/components/ui";
import { useRecentTrades, useStats } from "@/lib/api";
import { fmtOkb } from "@/lib/format";
import { useT } from "@/lib/i18n";
import { useTitle } from "@/lib/title";
import { Board } from "./landing/Board";
import { Hero } from "./landing/Hero";
import { Podium } from "./landing/Podium";
import { QuantumSection } from "./landing/Quantum";
import { Race } from "./landing/Race";

export default function Landing() {
  useTitle(null);
  const { data: trades = [] } = useRecentTrades(20);
  return (
    <>
      <Hero />
      <TradeTape trades={trades} />
      <Board />
      <QuantumSection />
      <Race />
      <Podium />
      <How />
      <Features />
      <Faq />
    </>
  );
}

/** What launching costs, in words: gas alone while the factories ask for no fee. */
function useCost() {
  const t = useT();
  const { data } = useStats();
  const fee = data?.launchFee ?? NETWORK.launchCost;
  return fee > 0 ? t("Launching costs {cost} plus gas.", { cost: fmtOkb(fee) }) : t("There is no launch fee: you pay gas and nothing else.");
}

function How() {
  const t = useT();
  const cost = useCost();
  const steps = [
    {
      n: "01",
      title: t("Launch"),
      body: t("Name it, add an image, pick what it trades against.") + " " + cost,
      icon: "mint" as const,
    },
    {
      n: "02",
      title: t("Trade from block one"),
      body: t("It opens in its own Uniswap pool with the whole supply inside and the liquidity locked, so charts and aggregators see it at once. A dividend token starts on a curve instead."),
      icon: "curve" as const,
    },
    {
      n: "03",
      title: t("Graduation"),
      body: t("Once its pool holds {target}, or as much in its own pair, a token counts as graduated. A dividend token moves to Uniswap then, with its liquidity locked for good.", { target: fmtOkb(NETWORK.graduateAt) }),
      icon: "done" as const,
    },
  ];
  return (
    <section className="mx-auto max-w-[1680px] px-4 pt-14 sm:px-6 md:pt-20">
      <SectionHead eyebrow={t("How it works")} title={t("From an idea to an open market.")} sub={t("Three steps, and only the first one needs your wallet.")} />
      <div className="grid gap-4 md:grid-cols-3">
        {steps.map((s) => (
          <div key={s.n} data-sheen className="panel metal group overflow-hidden p-6">
            <div className="flex items-start justify-between">
              <span className="num text-[12px] text-accent">{s.n}</span>
              <ChipIcon name={s.icon} size={56} className="-mt-1 -mr-1" />
            </div>
            <h3 className="display mt-5 text-[20px]">{s.title}</h3>
            <p className="mt-2 text-[14px] text-muted">{s.body}</p>
          </div>
        ))}
      </div>
    </section>
  );
}

function Features() {
  const t = useT();
  const items = [
    {
      icon: "ranks" as const,
      title: t("Leaders, ranked"),
      body: t("Leaderboards for 24h, 7d, 30d and all time, from on-chain PnL."),
    },
    {
      icon: "calls" as const,
      title: t("Calls that keep score"),
      body: t("Holders call a token in public, and everyone sees what it did afterwards."),
    },
    {
      icon: "stack" as const,
      title: t("Our own stack"),
      body: t("Our own contracts, indexer and live data on X Layer, with Uniswap underneath."),
    },
  ];
  return (
    <section className="mx-auto max-w-[1680px] px-4 pt-12 sm:px-6">
      <div className="grid gap-px overflow-hidden rounded-[14px] border border-line bg-line md:grid-cols-3">
        {items.map((f) => (
          <div key={f.title} className="group bg-bg p-6">
            <ChipIconTile name={f.icon} className="ml-1" />
            <h3 className="mt-5 text-[16px] font-semibold">{f.title}</h3>
            <p className="mt-1.5 text-[13.5px] text-muted">{f.body}</p>
          </div>
        ))}
      </div>
    </section>
  );
}

function Faq() {
  const t = useT();
  const { data: stats } = useStats();
  const cost = useCost();
  const [open, setOpen] = useState(0);
  const share = stats ? Math.round(stats.creatorShareBps / 100) : null;
  const qs: [string, string][] = [
    [
      t("What is {brand}?", { brand: BRAND }),
      t("A launchpad on {network}: launch a token, trade it, call it and follow other traders, all in one place. Tokens trade against OKB, USDC or a tokenized stock such as NVIDIA or Tesla.", { network: NETWORK.name }),
    ],
    [
      t("What does it cost?"),
      cost +
        " " +
        (share != null
          ? t("Each trade of an instant pool token pays a 1% pool fee. On a buy {p}% of it goes to the creator, on a sale the same part is burned.", { p: share })
          : t("Each trade of an instant pool token pays a 1% pool fee, and most of it goes to the creator.")),
    ],
    [
      t("What is a dividend token?"),
      t("A token whose buys and sells carry a tax of 1 to 5% that its holders are paid from, in OKB, USDC or the stock it trades against. The creator sets the rates at launch and nobody can change them later."),
    ],
    [
      t("Can the liquidity be pulled?"),
      PERMITS
        ? t("Not by the creator, and not by us with the contracts as they are today. But we can replace the code of the contract that holds the pools, to fix mistakes. A replacement is announced on the network at least 48 hours ahead, and new code could reach the liquidity. Locked liquidity is not a price floor either: a token can still lose all its value.")
        : t("No. The pool's position sits in a contract with no way to withdraw it, for us or for the creator. Locked liquidity is not a price floor: a token can still lose all its value."),
    ],
    [
      t("What does the quantum signature do?"),
      t("Each new launch is signed with ML-DSA-65, a standard that quantum computers are not known to break, and the signature is kept with the token. It proves the token came from here and that its details were not altered. It does not change how safe your wallet, the pools or the network are."),
    ],
    [t("Do I need a wallet?"), t("Yes: OKX Wallet, MetaMask or any other wallet for Ethereum networks. Your keys never leave it.")],
  ];
  return (
    <section className="mx-auto max-w-[1100px] px-4 pt-14 sm:px-6 md:pt-20">
      <SectionHead eyebrow={t("FAQ")} title={t("Common questions.")} />
      <div className="keepout divide-y divide-line border-y border-line">
        {qs.map(([q, a], i) => (
          <div key={i}>
            <button onClick={() => setOpen(open === i ? -1 : i)} aria-expanded={open === i} className="flex w-full items-center gap-4 py-4 text-left">
              <span className="num text-[12px] text-subtle">0{i + 1}</span>
              <span className="flex-1 text-[15px] font-medium md:text-[16px]">{q}</span>
              <span
                className={cx(
                  "grid size-7 place-items-center rounded-full border border-line-2 text-muted transition",
                  open === i && "rotate-45 border-accent text-accent",
                )}
              >
                +
              </span>
            </button>
            <div className={cx("grid transition-[grid-template-rows] duration-500", open === i ? "grid-rows-[1fr]" : "grid-rows-[0fr]")}>
              <div className="overflow-hidden">
                <p className="max-w-[760px] pb-6 pl-9 text-[15px] text-muted">{a}</p>
              </div>
            </div>
          </div>
        ))}
      </div>
    </section>
  );
}
