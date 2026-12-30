import { useEffect, useRef, useState } from "react";
import { Navigate, useNavigate, useParams } from "react-router";
import { useAccount } from "@/lib/chain/wallet";
import { Button, ButtonLink, Empty, PixelGlyph, Panel, Skeleton, Tabs } from "@/components/ui";
import { requestConnect } from "@/components/wallet";
import { useProfile, useUser } from "@/lib/api";
import { shortAddr } from "@/lib/format";
import { useT } from "@/lib/i18n";
import { useTitle } from "@/lib/title";
import { CreatorFees } from "./profile/CreatorFees";
import { EditProfile } from "./profile/EditProfile";
import { ProfileHeader } from "./profile/Header";
import { isAddr, profileHref } from "./profile/links";
import { Dividends } from "./profile/Dividends";
import { ActivityList, BestTrades, CallsList, CreatedList } from "./profile/Lists";
import { Overview } from "./profile/Overview";
import { PadEmpty, PositionsTable } from "./profile/Positions";

// /profile            the connected wallet's own profile (or a prompt to connect)
// /profile/:id        any wallet, by address

export default function Profile() {
  const { id } = useParams();
  return id ? <ProfileById id={id} /> : <MyProfile />;
}

function PageSkeleton() {
  return (
    <div className="flex flex-col gap-6 pb-10">
      <Skeleton className="h-[300px] rounded-[14px]" />
      <div className="grid gap-6 lg:grid-cols-[minmax(0,1fr)_360px]">
        <Skeleton className="h-[420px] rounded-[14px]" />
        <Skeleton className="h-[420px] rounded-[14px]" />
      </div>
    </div>
  );
}

function MyProfile() {
  const t = useT();
  useTitle(t("Profile"));
  const { address, status } = useAccount();
  if (address) return <Navigate to={profileHref(address)} replace />;
  if (status === "connecting" || status === "reconnecting") return <PageSkeleton />;
  return (
    <div className="bg-lattice fade-y flex min-h-[60vh] flex-col items-center justify-center px-4 text-center">
      <PixelGlyph seed="profile" size={64} className="mb-5" />
      <div className="label">{t("Profile")}</div>
      <h1 className="display mt-3 text-[clamp(28px,4vw,44px)]">{t("Connect a wallet")}</h1>
      <p className="mt-3 max-w-[420px] text-[14.5px] text-muted">{t("Connect to see your profile, holdings and fees.")}</p>
      <Button className="mt-7" onClick={requestConnect} arrow>
        {t("Connect")}
      </Button>
    </div>
  );
}

function ProfileById({ id }: { id: string }) {
  const t = useT();
  const raw = decodeURIComponent(id);
  const address = raw.toLowerCase();
  useTitle(isAddr(address) ? undefined : t("Not found"));
  if (!isAddr(address))
    return (
      <div className="bg-lattice fade-y flex min-h-[60vh] flex-col items-center justify-center px-4 text-center">
        <PixelGlyph seed={raw} size={64} className="mb-5" />
        <div className="label">{t("Profile")}</div>
        <h1 className="display mt-3 text-[clamp(28px,4vw,44px)]">{t("No wallet here")}</h1>
        <p className="mt-3 max-w-[440px] text-[14.5px] text-muted">
          {t("{id} isn't a wallet address.", { id: raw.slice(0, 42) })}
        </p>
        <div className="mt-7 flex gap-3">
          <ButtonLink to="/leaders" arrow>
            {t("See the leaders")}
          </ButtonLink>
        </div>
      </div>
    );
  return <ProfileView key={address} address={address} />;
}

type Tab = "recent" | "holdings" | "trades" | "created" | "calls" | "dividends";

function ProfileView({ address }: { address: string }) {
  const t = useT();
  const navigate = useNavigate();
  const { address: wallet } = useAccount();
  const viewer = wallet?.toLowerCase();
  const owner = viewer === address;
  const { data: profile } = useProfile(address);
  const { data: user, isLoading, isError } = useUser(address);
  const [tab, setTab] = useState<Tab>("recent");
  const [editing, setEditing] = useState(false);

  useTitle(profile?.name || shortAddr(address));

  // Switching accounts while on your own profile follows you to the new one.
  const prev = useRef(viewer);
  useEffect(() => {
    const was = prev.current;
    prev.current = viewer;
    if (viewer && was && viewer !== was && was === address) navigate(`/profile/${viewer}`, { replace: true });
  }, [viewer, address, navigate]);

  const positions = user?.positions ?? [];
  const recent = positions.filter((p) => p.trades > 0 || p.open);
  const holdings = positions.filter((p) => p.open).sort((a, b) => b.value - a.value);
  const tabs: { value: Tab; label: string }[] = [
    { value: "recent", label: t("Recent PnL") },
    { value: "holdings", label: `${t("Holdings")}${holdings.length ? ` ${holdings.length}` : ""}` },
    { value: "trades", label: t("Activity") },
    { value: "created", label: `${t("Launched")}${user?.created.length ? ` ${user.created.length}` : ""}` },
    { value: "calls", label: t("Calls") },
    { value: "dividends", label: t("Dividends") },
  ];

  return (
    <div className="flex flex-col gap-6 pb-10">
      <ProfileHeader address={address} profile={profile} user={user} owner={owner} onEdit={() => setEditing(true)} />
      {owner && <EditProfile address={address} profile={profile} open={editing} onClose={() => setEditing(false)} />}

      <div className="grid grid-cols-1 items-start gap-6 lg:grid-cols-[minmax(0,1fr)_360px]">
        <div className="flex min-w-0 flex-col gap-6">
          <Overview address={address} user={user} loading={isLoading} />
          {user?.creatorFees && <CreatorFees fees={user.creatorFees} owner={owner} />}

          <Panel as="section" className="overflow-hidden">
            <div className="no-scrollbar overflow-x-auto border-b border-line px-4 py-3.5 sm:px-5" style={{ scrollbarWidth: "none" }}>
              <Tabs value={tab} onChange={setTab} items={tabs} className="*:shrink-0 *:whitespace-nowrap" />
            </div>
            <div className="pt-3">
              {tab === "calls" ? (
                <CallsList address={address} profile={profile} />
              ) : tab === "dividends" ? (
                <div className="px-4 pb-4 sm:px-5">
                  <Dividends address={address} owner={owner} empty={<PadEmpty title={t("No dividends yet.")} sub={t("Tokens marked “Dividends” pay their holders a part of every trade.")} />} />
                </div>
              ) : isLoading ? (
                <div className="flex flex-col gap-2 px-4 pb-4 sm:px-5">
                  {Array.from({ length: 6 }, (_, i) => (
                    <Skeleton key={i} className="h-12" />
                  ))}
                </div>
              ) : isError && !user ? (
                <div className="px-4 pb-4 sm:px-5">
                  <Empty title={t("Couldn't load this wallet")} sub={t("The network didn't answer. It retries on its own.")} />
                </div>
              ) : !user ? null : tab === "recent" ? (
                <PositionsTable rows={recent} empty={t("No trades.")} />
              ) : tab === "holdings" ? (
                <PositionsTable rows={holdings} empty={t("No tokens held.")} />
              ) : tab === "trades" ? (
                <ActivityList trades={user.trades} />
              ) : (
                <CreatedList tokens={user.created} />
              )}
            </div>
          </Panel>
        </div>
        <BestTrades rows={user?.best} loading={isLoading} />
      </div>
    </div>
  );
}
