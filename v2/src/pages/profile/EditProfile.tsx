import { useRef, useState, type ChangeEvent } from "react";
import { useSignAction } from "@/lib/chain/wallet";
import { unlockQuantum } from "@/components/quantum";
import { Button, cx, Modal, TokenImage } from "@/components/ui";
import { toast } from "@/components/toast";
import { uploadImage } from "@/lib/api";
import { useT } from "@/lib/i18n";
import { storedKey } from "@/lib/pq/keystore";
import type { Profile } from "@/lib/types";
import { saveProfile, useRefreshProfiles } from "./api";
import { Banner, BANNER_PRESETS, DEFAULT_PRESET } from "./Banner";
import { Cropper, isImageFile } from "./Cropper";
import { httpUrl } from "./links";
import { errMessage } from "@/lib/session";

export const BIO_MAX = 160;
const NAME_MAX = 32;
const CROP = { avatar: { aspect: 1, outWidth: 400 }, banner: { aspect: 6, outWidth: 1800 } } as const;
type Kind = keyof typeof CROP;

/** The owner's editor: banner (preset or image), avatar, name and bio, saved with one signature. */
export function EditProfile({ address, profile, open, onClose }: { address: string; profile: Profile | null | undefined; open: boolean; onClose: () => void }) {
  const t = useT();
  return (
    <Modal open={open} onClose={onClose} title={t("Edit profile")} width={600}>
      {open && <Editor address={address} profile={profile} onClose={onClose} />}
    </Modal>
  );
}

function Editor({ address, profile, onClose }: { address: string; profile: Profile | null | undefined; onClose: () => void }) {
  const t = useT();
  const sign = useSignAction();
  const refresh = useRefreshProfiles();
  const [name, setName] = useState(profile?.name ?? "");
  const [avatar, setAvatar] = useState(profile?.avatar ?? "");
  const [banner, setBanner] = useState(profile?.banner ?? "");
  const [bio, setBio] = useState(profile?.bio ?? "");
  const [busy, setBusy] = useState<"" | "avatar" | "banner" | "save">("");
  const [crop, setCrop] = useState<{ kind: Kind; file: File } | null>(null);
  const avatarInput = useRef<HTMLInputElement>(null);
  const bannerInput = useRef<HTMLInputElement>(null);
  const bioLen = [...bio].length;
  const over = bioLen - BIO_MAX;

  const pick = (kind: Kind) => async (e: ChangeEvent<HTMLInputElement>) => {
    const f = e.target.files?.[0];
    e.target.value = "";
    if (!f) return;
    if (!(await isImageFile(f))) return toast({ title: t("Choose a PNG, JPG, GIF or WebP image"), tone: "error" });
    setCrop({ kind, file: f });
  };

  async function upload(kind: Kind, file: File) {
    setCrop(null);
    setBusy(kind);
    try {
      const url = await uploadImage(file);
      if (kind === "avatar") setAvatar(url);
      else setBanner(url);
    } catch (e) {
      toast({ title: t("Upload failed"), body: errMessage(e, t), tone: "error" });
    } finally {
      setBusy("");
    }
  }

  async function save() {
    // a wallet with a quantum key: the key signs the change too
    const key = profile?.pq;
    if (key) {
      const here = storedKey(address);
      if (here && here.fingerprint !== key) return toast({ title: t("Couldn't save profile"), body: t("This browser holds another quantum key than the one your wallet named. Restore the right one from its backup file."), tone: "error" });
      if (!(await unlockQuantum(address))) return;
    }
    setBusy("save");
    const id = toast({ title: t("Sign in your wallet…"), body: t("Saving asks your wallet to sign a message. It's free and sends no transaction."), tone: "pending" });
    try {
      await saveProfile(address, { name: name.trim(), avatar, banner, bio: bio.trim() }, sign, !!key);
      refresh();
      toast({ id, title: t("Profile saved"), tone: "ok" });
      onClose();
    } catch (e) {
      toast({ id, title: t("Couldn't save profile"), body: errMessage(e, t), tone: "error" });
    } finally {
      setBusy("");
    }
  }

  if (crop)
    return (
      <div>
        <div className="display mb-3 text-[16px]">{crop.kind === "avatar" ? t("Crop avatar") : t("Crop banner")}</div>
        <Cropper file={crop.file} {...CROP[crop.kind]} onCancel={() => setCrop(null)} onApply={(f) => upload(crop.kind, f)} />
      </div>
    );

  const presets = [
    { value: "", preset: DEFAULT_PRESET, title: t("Default") },
    ...BANNER_PRESETS.map((_, i) => ({ value: `preset:${i}`, preset: i, title: t("Color {n}", { n: i + 1 }) })).filter((p) => p.preset !== DEFAULT_PRESET),
  ];
  const field = "w-full border border-line bg-panel-2 px-3.5 text-[14.5px] outline-none placeholder:text-subtle focus:border-accent/60 focus:bg-panel";

  return (
    <div className="flex flex-col gap-5">
      {/* live preview */}
      <div className="overflow-hidden rounded-[12px] border border-line">
        <Banner banner={banner} className="aspect-[6/1]" />
        <div className="-mt-6 flex items-end gap-3 px-3 pb-3">
          <TokenImage src={httpUrl(avatar) || undefined} address={address} size={52} rounded="rounded-[12px]" className="ring-4 ring-panel" />
          <span className="min-w-0 truncate pb-1 text-[14px] font-semibold">{name.trim() || t("Shown instead of your address")}</span>
        </div>
      </div>

      <div className="flex flex-col gap-2">
        <div className="label">{t("Banner")}</div>
        <div className="flex flex-wrap items-center gap-2">
          {presets.map((p) => (
            <button
              key={p.value || "default"}
              type="button"
              title={p.title}
              disabled={!!busy}
              onClick={() => setBanner(p.value)}
              className={cx("relative h-8 w-12 overflow-hidden rounded-[8px] border transition", banner === p.value ? "border-accent ring-2 ring-accent/40" : "border-line-2 hover:border-ink")}
              style={{ background: BANNER_PRESETS[p.preset] }}
            >
              {p.value === "" && <span className="absolute inset-0 grid place-items-center font-mono text-[8.5px] tracking-[0.08em] text-ink uppercase">{t("Default")}</span>}
            </button>
          ))}
          <Button
            size="sm"
            variant="outline"
            disabled={!!busy}
            onClick={() => bannerInput.current?.click()}
            className={cx(httpUrl(banner) && "border-accent text-accent")}
          >
            {busy === "banner" ? t("Uploading…") : httpUrl(banner) ? t("Change image") : t("Upload image")}
          </Button>
        </div>
        <p className="text-[12px] text-muted">{t("Pick a color, or upload an image and choose the part to show.")}</p>
        <input ref={bannerInput} type="file" accept="image/png,image/jpeg,image/gif,image/webp" className="hidden" onChange={pick("banner")} />
      </div>

      <div className="flex items-center gap-4">
        <button type="button" disabled={!!busy} onClick={() => avatarInput.current?.click()} className="group relative shrink-0">
          <TokenImage src={httpUrl(avatar) || undefined} address={address} size={64} rounded="rounded-[14px]" />
          <span className="absolute inset-0 grid place-items-center rounded-[14px] bg-bg/70 font-mono text-[10px] tracking-[0.08em] uppercase opacity-0 transition group-hover:opacity-100">
            {busy === "avatar" ? "…" : t("Replace")}
          </span>
        </button>
        <div className="min-w-0 flex-1">
          <div className="label">{t("Avatar")}</div>
          <div className="mt-1 flex gap-3 text-[13px] font-medium">
            <button type="button" disabled={!!busy} onClick={() => avatarInput.current?.click()} className="text-ink hover:text-accent disabled:opacity-50">
              {busy === "avatar" ? t("Uploading…") : t("Upload image")}
            </button>
            {avatar && (
              <button type="button" disabled={!!busy} onClick={() => setAvatar("")} className="text-muted hover:text-down">
                {t("Remove")}
              </button>
            )}
          </div>
          <p className="mt-0.5 text-[12px] text-muted">{t("PNG, JPG, GIF or WebP. You can crop it before saving.")}</p>
        </div>
        <input ref={avatarInput} type="file" accept="image/png,image/jpeg,image/gif,image/webp" className="hidden" onChange={pick("avatar")} />
      </div>

      <label className="flex flex-col gap-1.5">
        <span className="label">{t("Display name")}</span>
        <input value={name} maxLength={NAME_MAX} onChange={(e) => setName(e.target.value)} placeholder={t("Shown instead of your address")} className={cx(field, "h-9 rounded-full")} />
      </label>

      <label className="flex flex-col gap-1.5">
        <span className="flex items-baseline justify-between">
          <span className="label">{t("Bio")}</span>
          <span className={cx("num text-[11px]", over > 0 ? "text-down" : "text-subtle")}>
            {bioLen}/{BIO_MAX}
          </span>
        </span>
        <textarea value={bio} rows={3} onChange={(e) => setBio(e.target.value)} placeholder={t("A few words about you")} className={cx(field, "resize-none rounded-[16px] py-2 leading-snug")} />
        {over > 0 && <span className="text-[12px] text-down">{t("Your bio is {n} characters over the limit", { n: over })}</span>}
      </label>

      <div className="flex flex-col gap-3 border-t border-line pt-4 sm:flex-row sm:items-center sm:justify-between">
        <p className="text-[12px] leading-snug text-muted">
          {t("Saving asks your wallet to sign a message. It's free and sends no transaction.")} {profile?.pq && t("Your quantum key signs it too.")}
        </p>
        <div className="flex shrink-0 justify-end gap-2">
          <Button variant="ghost" size="sm" onClick={onClose} disabled={busy === "save"}>
            {t("Cancel")}
          </Button>
          <Button size="sm" onClick={save} disabled={!!busy || over > 0}>
            {busy === "save" ? t("Sign in your wallet…") : t("Save")}
          </Button>
        </div>
      </div>
    </div>
  );
}
