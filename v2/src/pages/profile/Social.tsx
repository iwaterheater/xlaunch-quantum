import { useEffect, useRef, useState } from "react";
import { Link } from "react-router";
import { useAccount } from "@/lib/chain/wallet";
import { Button, cx, Modal, Skeleton } from "@/components/ui";
import { toast } from "@/components/toast";
import { requestConnect, useClickOutside } from "@/components/wallet";
import { fmtInt, shortAddr } from "@/lib/format";
import { useT } from "@/lib/i18n";
import { useFollow, useMyFollows, useNote, useSetNote, useSocial } from "./api";
import { Name, NoteMark, PersonAvatar } from "./Name";
import { profileHref } from "./links";
import { errMessage, isConnectError } from "@/lib/session";

// Follows and private notes. Both use the session (one "sign-in" signature, then a Bearer token).

export function FollowButton({ address, size = "md" }: { address: string; size?: "sm" | "md" }) {
  const t = useT();
  const { address: me } = useAccount();
  const { data } = useSocial(address);
  const follow = useFollow(address);
  const [busy, setBusy] = useState(false);
  const on = !!data?.followedBy;

  async function toggle() {
    if (!me) return requestConnect();
    setBusy(true);
    try {
      await follow(!on);
    } catch (e) {
      if (isConnectError(e)) requestConnect();
      else toast({ title: t("Couldn't update follow"), body: errMessage(e, t), tone: "error" });
    } finally {
      setBusy(false);
    }
  }

  return (
    <Button
      size={size}
      variant={on ? "outline" : "primary"}
      onClick={toggle}
      disabled={busy}
      className={cx("group/f min-w-[112px]", on && "hover:border-down hover:text-down")}
      aria-pressed={on}
    >
      {busy ? (
        "…"
      ) : on ? (
        <>
          <span className="group-hover/f:hidden">{t("Following")}</span>
          <span className="hidden group-hover/f:inline">{t("Unfollow")}</span>
        </>
      ) : (
        <>+ {t("Follow")}</>
      )}
    </Button>
  );
}

/** "12 Following · 40 Followers". The owner can open the lists; others see only the counts. */
export function FollowCounts({ address, owner }: { address: string; owner: boolean }) {
  const t = useT();
  const { data } = useSocial(address);
  const [open, setOpen] = useState<"following" | "followers" | null>(null);
  const item = (n: number | undefined, label: string, kind: "following" | "followers") => {
    const body = (
      <>
        <b className="num font-medium text-ink">{fmtInt(n ?? 0)}</b> {label}
      </>
    );
    return owner ? (
      <button type="button" onClick={() => setOpen(kind)} className="hover:text-ink hover:underline hover:underline-offset-4">
        {body}
      </button>
    ) : (
      <span title={t("Only the owner can see the list")}>{body}</span>
    );
  };
  return (
    <>
      <span className="inline-flex items-center gap-3">
        {item(data?.following, t("Following"), "following")}
        {item(data?.followers, t("Followers"), "followers")}
      </span>
      {owner && <FollowList kind={open} onKind={setOpen} />}
    </>
  );
}

function FollowList({ kind, onKind }: { kind: "following" | "followers" | null; onKind: (k: "following" | "followers" | null) => void }) {
  const t = useT();
  const { data, isLoading, error } = useMyFollows(kind ?? "following", !!kind);
  const close = () => onKind(null);
  return (
    <Modal open={!!kind} onClose={close} title={kind === "followers" ? t("Followers") : t("Following")} width={440}>
      <div className="-mt-1 mb-4 flex gap-5">
        {(["following", "followers"] as const).map((k) => (
          <button key={k} type="button" onClick={() => onKind(k)} className={cx("display text-[17px] transition", kind === k ? "text-ink" : "text-subtle hover:text-muted")}>
            {k === "following" ? t("Following") : t("Followers")}
          </button>
        ))}
      </div>
      <div className="-mx-2 max-h-[55vh] min-h-[120px] overflow-y-auto px-2">
        {isLoading ? (
          <div className="flex flex-col gap-2">
            {Array.from({ length: 4 }, (_, i) => (
              <Skeleton key={i} className="h-12" />
            ))}
          </div>
        ) : error ? (
          <p className="py-8 text-center text-[13.5px] text-muted">{errMessage(error, t)}</p>
        ) : data?.length ? (
          <ul className="flex flex-col">
            {data.map((r) => (
              <li key={r.address}>
                <Link to={profileHref(r.address)} onClick={close} className="flex items-center gap-3 rounded-[10px] px-2 py-2 hover:bg-panel-2">
                  <PersonAvatar address={r.address} profile={r.profile} size={38} />
                  <span className="min-w-0 flex-1">
                    <Name address={r.address} profile={r.profile} className="text-[14px] font-medium" />
                    <span className="hex block truncate">{shortAddr(r.address)}</span>
                  </span>
                  <span className="text-subtle">→</span>
                </Link>
              </li>
            ))}
          </ul>
        ) : (
          <p className="py-8 text-center text-[13.5px] text-muted">{kind === "following" ? t("You aren't following anyone yet.") : t("No followers yet.")}</p>
        )}
      </div>
    </Modal>
  );
}

/** The viewer's private name for this wallet, shown next to the real one. */
export function NoteBadge({ address }: { address: string }) {
  const t = useT();
  const note = useNote(address);
  if (!note) return null;
  return (
    <span title={t("Only you see this name")} className="inline-flex min-w-0 items-center gap-1 rounded-[6px] border border-gold/40 bg-gold-soft px-2 py-0.5 text-[12px] font-medium text-gold">
      <NoteMark />
      <span className="truncate">{note}</span>
    </span>
  );
}

const NOTE_MAX = 32;

/** Add or edit a private note. Offered on wallets you follow, or ones you already noted. */
export function NoteButton({ address }: { address: string }) {
  const t = useT();
  const { address: me } = useAccount();
  const { data: social } = useSocial(address);
  const note = useNote(address);
  const setNote = useSetNote();
  const [open, setOpen] = useState(false);
  const [value, setValue] = useState(note);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState("");
  const input = useRef<HTMLInputElement>(null);
  const ref = useClickOutside(open, () => setOpen(false));
  useEffect(() => {
    if (!open) return;
    setValue(note);
    setErr("");
    setTimeout(() => input.current?.select(), 0);
  }, [open, note]);

  const self = !!me && me.toLowerCase() === address.toLowerCase();
  if (!me || self || (!social?.followedBy && !note)) return null;

  async function save(name: string) {
    setBusy(true);
    setErr("");
    try {
      await setNote(address, name.trim());
      setOpen(false);
    } catch (e) {
      if (isConnectError(e)) requestConnect();
      else setErr(errMessage(e, t) || t("Couldn't save the note"));
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="relative inline-flex" ref={ref}>
      <button
        type="button"
        onClick={() => setOpen((o) => !o)}
        title={note ? t("Edit your note") : t("Add a private note")}
        aria-label={note ? t("Edit your note") : t("Add a private note")}
        aria-expanded={open}
        className="grid size-7 place-items-center rounded-full text-muted transition hover:bg-panel-2 hover:text-ink"
      >
        <svg viewBox="0 0 24 24" className="size-[13px]" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" aria-hidden>
          <path d="M12 20h9" />
          <path d="M16.5 3.5a2.1 2.1 0 0 1 3 3L7 19l-4 1 1-4Z" />
        </svg>
      </button>
      {open && (
        <form
          onSubmit={(e) => {
            e.preventDefault();
            save(value);
          }}
          className="panel frame rise absolute top-full left-0 z-50 mt-2 w-[min(280px,calc(100vw-40px))] p-3"
        >
          <div className="text-[13px] font-medium">{t("Your note")}</div>
          <div className="mt-0.5 text-[11.5px] text-muted">{t("Only you see this name, wherever they show up.")}</div>
          <input
            ref={input}
            value={value}
            maxLength={NOTE_MAX}
            onChange={(e) => setValue(e.target.value)}
            placeholder={t("e.g. Whale from the X space")}
            className="mt-2 h-9 w-full rounded-full border border-line bg-panel-2 px-3 text-[13.5px] outline-none focus:border-accent/60"
          />
          {err && <div className="mt-1.5 text-[11.5px] text-down">{err}</div>}
          <div className="mt-2.5 flex items-center justify-between gap-2">
            {note ? (
              <button type="button" disabled={busy} onClick={() => save("")} className="text-[12px] text-muted hover:text-down">
                {t("Remove")}
              </button>
            ) : (
              <span />
            )}
            <span className="flex gap-1.5">
              <Button type="button" variant="ghost" size="sm" onClick={() => setOpen(false)}>
                {t("Cancel")}
              </Button>
              <Button type="submit" size="sm" disabled={busy}>
                {busy ? "…" : t("Save")}
              </Button>
            </span>
          </div>
        </form>
      )}
    </div>
  );
}
