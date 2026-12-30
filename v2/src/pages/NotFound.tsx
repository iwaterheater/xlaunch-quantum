import { ButtonLink, PixelGlyph } from "@/components/ui";
import { useT } from "@/lib/i18n";
import { useTitle } from "@/lib/title";

export default function NotFound() {
  const t = useT();
  useTitle(t("Not found"));
  return (
    <div className="bg-lattice fade-y flex min-h-[60vh] flex-col items-center justify-center text-center">
      <PixelGlyph seed={404} size={72} className="mb-6" />
      <div className="label">{t("Error 404 · no vector at this point")}</div>
      <h1 className="display mt-3 text-[clamp(36px,6vw,72px)]">{t("Off the lattice")}</h1>
      <p className="mt-3 max-w-[420px] text-muted">{t("This page doesn't exist, or it moved.")}</p>
      <div className="mt-8 flex gap-3">
        <ButtonLink to="/" arrow>
          {t("Home")}
        </ButtonLink>
        <ButtonLink to="/tokens" variant="outline">
          {t("Browse tokens")}
        </ButtonLink>
      </div>
    </div>
  );
}
