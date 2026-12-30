import { useEffect } from "react";
import { BRAND } from "@/config/brand";
import { useT } from "./i18n";

/** Sets the tab title for the page: "Title · XLaunch". null is the site's own title; undefined leaves it to a component
 *  further down. */
export function useTitle(title: string | null | undefined) {
  const t = useT();
  const own = `${BRAND}: ${t("launch a token on X Layer")}`;
  useEffect(() => {
    if (title !== undefined) document.title = title ? `${title} · ${BRAND}` : own;
  }, [title, own]);
}
