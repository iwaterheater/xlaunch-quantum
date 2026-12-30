import { Link } from "react-router";
import { Avatar, cx } from "@/components/ui";
import { useT } from "@/lib/i18n";
import type { Profile } from "@/lib/types";
import { useNote } from "./api";
import { displayName, httpUrl, profileHref } from "./links";

// How a wallet is named on the people pages: the viewer's private note first, then the profile name or the short
// address, with a mark when the wallet bound a quantum key.

/** The mark next to wallets that bound a quantum key (lib/pq). */
export function KeyMark({ size = 14, className }: { size?: number; className?: string }) {
  const t = useT();
  return (
    <svg viewBox="0 0 16 16" width={size} height={size} className={cx("shrink-0 text-accent", className)} role="img" aria-label={t("Has a quantum key")}>
      <title>{t("Has a quantum key")}</title>
      <path d="M8 1.2 13.9 4.6v6.8L8 14.8 2.1 11.4V4.6Z" fill="currentColor" opacity="0.16" />
      <path d="M8 1.2 13.9 4.6v6.8L8 14.8 2.1 11.4V4.6Z" fill="none" stroke="currentColor" strokeWidth="1" strokeLinejoin="round" />
      <path d="M5.3 8.2l1.8 1.7 3.6-3.8" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  );
}

/** A small bookmark that marks a private note. */
export function NoteMark({ className }: { className?: string }) {
  return (
    <svg viewBox="0 0 24 24" className={cx("size-3 shrink-0 text-gold", className)} fill="currentColor" aria-hidden>
      <path d="M6 3h12a1 1 0 0 1 1 1v17l-7-4-7 4V4a1 1 0 0 1 1-1Z" />
    </svg>
  );
}

export function Name({ address, profile, className, head = 6 }: { address: string; profile?: Profile | null; className?: string; head?: number }) {
  const t = useT();
  const note = useNote(address);
  const named = !!profile?.name;
  if (note)
    return (
      <span className={cx("flex min-w-0 items-center gap-1", className)} title={`${t("Your note")}: ${note} · ${displayName(address, profile, head)} · ${address}`}>
        <NoteMark />
        <span className="truncate">{note}</span>
        {profile?.pq && <KeyMark />}
      </span>
    );
  return (
    <span className={cx("flex min-w-0 items-center gap-1", className)} title={address}>
      <span className={cx("truncate", !named && "num")}>{displayName(address, profile, head)}</span>
      {profile?.pq && <KeyMark />}
    </span>
  );
}

export function PersonAvatar({ address, profile, size = 28, className }: { address: string; profile?: Profile | null; size?: number; className?: string }) {
  return <Avatar src={httpUrl(profile?.avatar) || undefined} address={address} size={size} className={className} />;
}

/** Avatar and name, linking to the profile. */
export function Person({
  address,
  profile,
  size = 24,
  className,
  nameClass,
  onClick,
}: {
  address: string;
  profile?: Profile | null;
  size?: number;
  className?: string;
  nameClass?: string;
  onClick?: () => void;
}) {
  return (
    <Link to={profileHref(address)} onClick={onClick} className={cx("group/p inline-flex min-w-0 items-center gap-2", className)}>
      <PersonAvatar address={address} profile={profile} size={size} />
      <Name address={address} profile={profile} className={cx("group-hover/p:text-accent", nameClass)} />
    </Link>
  );
}
