import { Link, useLocation } from "react-router";
import { VAULT_FACTORY } from "@/config/quantum";
import { useAccount } from "@/lib/chain/wallet";
import { shortDate } from "@/lib/format";
import { useT } from "@/lib/i18n";
import { useWalletKeys } from "@/lib/pq/keys";
import { useQuantumKey } from "@/lib/pq/keystore";
import { rememberedVault, useVault } from "@/lib/pq/vault";

/** Under the menu of every page: someone is taking the visitor's vault or key away. Both can be refused, but only while
 *  the wait lasts, so it has to be seen in time. */
export function QuantumAlert() {
  const t = useT();
  const { address } = useAccount();
  const { pathname } = useLocation();
  const { key } = useQuantumKey(address);
  const { data: keys } = useWalletKeys(address);
  const { data: vault } = useVault(VAULT_FACTORY && key?.fingerprint, address && rememberedVault(address));
  if (!address || pathname === "/quantum") return null;
  const release = keys?.key?.release_at;
  const next = vault?.next;
  if (!next && !release) return null;
  const text = next
    ? next.at * 1000 > Date.now()
      ? t("Your guardian is handing your vault to another key on {date}.", { date: shortDate(next.at) })
      : t("Another key can take your vault at any moment.")
    : t("Your wallet asked to let your quantum key go. That happens on {date}.", { date: shortDate(release!) });
  return (
    <div role="alert" className="pointer-events-auto mx-auto mt-2 flex max-w-[1660px] flex-wrap items-center justify-between gap-x-4 gap-y-1 rounded-[12px] border border-down/50 bg-[color-mix(in_srgb,var(--down)_16%,var(--bg))] px-4 py-2.5 text-[13px] text-ink shadow-[var(--shadow)]">
      <span className="flex items-center gap-2.5">
        <i className="blink size-2 shrink-0 rounded-[2px] bg-down" />
        {text}
      </span>
      <Link to={next ? "/quantum#vault" : "/quantum#key"} className="shrink-0 font-semibold text-down hover:underline">
        {t("Not you? Refuse it")} →
      </Link>
    </div>
  );
}
