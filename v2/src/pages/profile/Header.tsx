import { useState } from "react";
import { Link } from "react-router";
import { BRAND } from "@/config/brand";
import { explorerUrl } from "@/config/network";
import { ShieldIcon } from "@/components/token";
import { Button, Copy, cx, Modal, Skeleton, TokenImage } from "@/components/ui";
import { thumb, useMoney } from "@/lib/api";
import { shortAddr } from "@/lib/format";
import { useI18n } from "@/lib/i18n";
import type { Profile, User } from "@/lib/types";
import { signedMoney } from "../leaders/Podium";
import { Banner } from "./Banner";
import { ShareIcon } from "./Lists";
import { displayName, httpUrl, profileHref } from "./links";
import { KeyMark } from "./Name";
import { RankCard } from "./RankCard";
import { ShareModal } from "./Share";
import { FollowButton, FollowCounts, NoteBadge, NoteButton } from "./Social";

/** The big avatar; a real image opens larger on click. */
function BigAvatar({ address, profile }: { address: string; profile: Profile | null | undefined }) {
  const { t } = useI18n();
  const [zoom, setZoom] = useState(false);
  const src = httpUrl(profile?.avatar);
  const img = <TokenImage src={src || undefined} address={address} size={96} rounded="rounded-[18px]" className="ring-4 ring-panel" />;
  if (!src) return img;
  return (
    <>
      <button type="button" onClick={() => setZoom(true)} className="block cursor-zoom-in rounded-[18px]" aria-label={t("Show avatar")}>
        {img}
      </button>
      <Modal open={zoom} onClose={() => setZoom(false)} title={displayName(address, profile)} width={560}>
        <img src={thumb(src, 256)} onError={(e) => ((e.currentTarget.onerror = null), (e.currentTarget.src = src))} alt="" className="aspect-square w-full rounded-[12px] object-cover" />
      </Modal>
    </>
  );
}

/** The wallet's quantum key, for everyone to see; the owner without one gets a link to make it. */
function QuantumLine({ fingerprint, owner }: { fingerprint?: string | null; owner: boolean }) {
  const { t } = useI18n();
  if (!fingerprint && !owner) return null;
  return (
    <Link
      to="/quantum#key"
      title={fingerprint ? `ML-DSA-65 · ${fingerprint}` : undefined}
      className={cx(
        "mt-3 inline-flex h-7 items-center gap-1.5 rounded-full border px-3 text-[12px] transition",
        fingerprint ? "border-accent/40 bg-accent-soft text-accent hover:border-accent" : "border-dashed border-line-2 text-muted hover:border-accent hover:text-ink",
      )}
    >
      <ShieldIcon className="size-3.5" />
      {fingerprint ? (
        <>
          {t("Quantum key")} <span className="num text-[11px]">{shortAddr(fingerprint)}</span>
        </>
      ) : (
        t("Make a quantum key")
      )}
    </Link>
  );
}

export function ProfileHeader({
  address,
  profile,
  user,
  owner,
  onEdit,
}: {
  address: string;
  profile: Profile | null | undefined;
  user: User | undefined;
  owner: boolean;
  onEdit: () => void;
}) {
  const { t, lang } = useI18n();
  const money = useMoney();
  const [share, setShare] = useState(false);
  const stats = user?.stats;
  const name = displayName(address, profile);
  const url = `${location.origin}${profileHref(address)}`;
  const top = (user?.positions ?? []).filter((p) => p.open).sort((a, b) => b.value - a.value);

  return (
    <section className="panel frame overflow-hidden">
      <Banner banner={profile?.banner ?? ""} className="aspect-[6/1] max-h-[220px] min-h-[110px] w-full" />
      <div className="relative px-4 pb-5 sm:px-6 sm:pb-6">
        <div className="-mt-11 flex flex-wrap items-end justify-between gap-3 sm:-mt-12">
          <div className="relative rounded-[20px] bg-panel p-1">
            <BigAvatar address={address} profile={profile} />
          </div>
          <div className="flex flex-wrap items-center gap-2">
            {!owner && <FollowButton address={address} />}
            <Button variant="outline" onClick={() => setShare(true)}>
              <ShareIcon />
              {t("Share")}
            </Button>
            <a href={explorerUrl.address(address)} target="_blank" rel="noreferrer" className="inline-flex h-9 items-center gap-1.5 rounded-full px-3 text-[13.5px] font-semibold text-muted hover:bg-panel-2 hover:text-ink">
              {t("Explorer")} ↗
            </a>
            {owner && (
              <Button variant="outline" onClick={onEdit}>
                {t("Edit profile")}
              </Button>
            )}
          </div>
        </div>

        <div className="mt-4 flex flex-col gap-6 lg:flex-row lg:items-start lg:justify-between">
          <div className="min-w-0 flex-1">
            <div className="flex min-w-0 flex-wrap items-center gap-2">
              {profile === undefined ? (
                <Skeleton className="h-8 w-56" />
              ) : profile?.name ? (
                <h1 className="display truncate text-[clamp(24px,3vw,34px)]">{profile.name}</h1>
              ) : (
                <h1 className="num truncate text-[clamp(20px,2.6vw,28px)] font-medium">{shortAddr(address)}</h1>
              )}
              {profile?.pq && <KeyMark size={20} />}
              <NoteBadge address={address} />
              <NoteButton address={address} />
            </div>
            <div className="mt-2 flex flex-wrap items-center gap-x-4 gap-y-1.5 text-[12.5px] text-muted">
              <Copy text={address} className="text-[12px]">
                {shortAddr(address, 6, 4)}
              </Copy>
              {stats?.firstSeen ? (
                <span>
                  {t("Active since")} {new Date(stats.firstSeen * 1000).toLocaleDateString(lang, { year: "numeric", month: "short", day: "numeric" })}
                </span>
              ) : null}
              {user && <span>{t("{a} launched · {b} traded", { a: user.created.length, b: stats?.tokensTraded ?? 0 })}</span>}
              <FollowCounts address={address} owner={owner} />
            </div>
            <QuantumLine fingerprint={profile?.pq} owner={owner && profile !== undefined} />
            {profile?.bio ? (
              <p className="mt-4 max-w-xl text-[15px] leading-relaxed break-words whitespace-pre-line text-ink/90">{profile.bio}</p>
            ) : owner && profile !== undefined ? (
              <button type="button" onClick={onEdit} className="label mt-4 block text-[10.5px] hover:text-ink">
                + {t("Add a bio")}
              </button>
            ) : null}
          </div>
          <RankCard address={address} />
        </div>
      </div>

      <ShareModal
        open={share}
        onClose={() => setShare(false)}
        title={t("Share profile")}
        url={url}
        text={`${owner ? t("My portfolio") : t("{name}'s portfolio", { name })} · ${BRAND}`}
      >
        <div className="panel overflow-hidden">
          <Banner banner={profile?.banner ?? ""} className="aspect-[6/1]" />
          <div className="flex items-center gap-3 p-4">
            <TokenImage src={httpUrl(profile?.avatar) || undefined} address={address} size={44} rounded="rounded-[12px]" />
            <div className="min-w-0 flex-1">
              <div className="truncate font-semibold">{name}</div>
              <div className="label text-[9.5px]">{t("Portfolio value")}</div>
            </div>
            <div className="text-right">
              <div className="num text-[17px]">{money(stats?.portfolioValue ?? 0)}</div>
              {stats && <div className={"num text-[11.5px] " + (stats.realized + stats.unrealized >= 0 ? "text-up" : "text-down")}>{t("{v} PnL", { v: signedMoney(money, stats.realized + stats.unrealized) })}</div>}
            </div>
          </div>
          {top.length > 0 && (
            <div className="flex items-center gap-1.5 border-t border-line px-4 py-2.5">
              <span className="label mr-1 text-[9.5px]">{t("Top holdings")}</span>
              {top.slice(0, 5).map((p) => (
                <TokenImage key={p.address} src={p.image} address={p.address} size={22} rounded="rounded-[6px]" />
              ))}
            </div>
          )}
        </div>
      </ShareModal>
    </section>
  );
}
