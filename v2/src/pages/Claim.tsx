import { Link } from "react-router";
import { Button, Empty, Eyebrow, PixelGlyph, Skeleton } from "@/components/ui";
import { requestConnect } from "@/components/wallet";
import { useMoney, useUser } from "@/lib/api";
import { useAccount } from "@/lib/chain/wallet";
import { useT } from "@/lib/i18n";
import { useTitle } from "@/lib/title";
import { CreatorFees } from "./profile/CreatorFees";
import { Dividends } from "./profile/Dividends";
import { useWalletRewards } from "./token/api";

// /claim: everything the connected wallet can collect, in one place. Creator fees of its tokens, and dividends of the
// tokens it holds.

export default function Claim() {
  const t = useT();
  useTitle(t("Your earnings"));
  const { address, status } = useAccount();
  const money = useMoney();
  const { data: user, isLoading, isError } = useUser(address);
  const rewards = useWalletRewards(address);
  const fees = user?.creatorFees;
  const waiting = (fees?.tokens ?? []).reduce((a, x) => a + (x.mine && !x.auto ? x.unclaimed : 0), 0) + (rewards.data ?? []).reduce((a, r) => a + r.claimable, 0);

  if (!address && status !== "connecting" && status !== "reconnecting")
    return (
      <div className="bg-lattice fade-y flex min-h-[60vh] flex-col items-center justify-center px-4 text-center">
        <PixelGlyph seed="claim" size={64} className="mb-5" />
        <div className="label">{t("Your earnings")}</div>
        <h1 className="display mt-3 text-[clamp(28px,4vw,44px)]">{t("Connect a wallet")}</h1>
        <p className="mt-3 max-w-[440px] text-[14.5px] text-muted">{t("Creator fees of the tokens you launched and dividends of the tokens you hold are claimed here.")}</p>
        <Button className="mt-7" onClick={requestConnect} arrow>
          {t("Connect")}
        </Button>
      </div>
    );

  return (
    <div className="mx-auto max-w-[920px] space-y-5 pb-12">
      <header className="flex flex-wrap items-end justify-between gap-5">
        <div className="keepout">
          <Eyebrow>{t("Your earnings")}</Eyebrow>
          <h1 className="display mt-3 text-[clamp(30px,4vw,46px)]">{t("Claim")}</h1>
          <p className="mt-2 max-w-[520px] text-[14.5px] text-muted">{t("What your tokens earned and nobody has collected yet. It keeps adding up, and there is no deadline.")}</p>
        </div>
        <div className="keepout text-right">
          <div className="label text-[10px]">{t("Waiting for you")}</div>
          {isLoading || rewards.isLoading || !address ? <Skeleton className="mt-1.5 h-9 w-32" /> : <div className="display num mt-1 text-[34px] leading-none">{money(waiting)}</div>}
        </div>
      </header>

      {!address || (isLoading && !user) ? (
        <Skeleton className="h-[260px] rounded-[14px]" />
      ) : isError && !user ? (
        <Empty title={t("Couldn't load this wallet")} sub={t("The network didn't answer. It retries on its own.")} />
      ) : fees && (fees.tokens.length > 0 || fees.claimCount > 0) ? (
        <CreatorFees fees={fees} owner expanded />
      ) : (
        <section className="panel p-5 sm:p-6">
          <div className="label">{t("Creator fees")}</div>
          <p className="mt-2 text-[13.5px] text-muted">
            {t("You haven't launched a token yet. A creator earns a share of every trade, for as long as the token trades.")}{" "}
            <Link to="/create" className="font-medium text-accent underline underline-offset-4">
              {t("Launch a token")}
            </Link>
          </p>
        </section>
      )}

      <section className="panel p-5 sm:p-6">
        <div className="label mb-3">{t("Dividends")}</div>
        {address && (
          <Dividends
            address={address}
            owner
            empty={
              <p className="text-[13.5px] text-muted">
                {t("No dividends yet. Tokens marked “Dividends” pay their holders a part of every trade.")}{" "}
                <Link to="/tokens?filter=dividend" className="font-medium text-accent underline underline-offset-4">
                  {t("See dividend tokens")}
                </Link>
              </p>
            }
          />
        )}
      </section>
    </div>
  );
}
