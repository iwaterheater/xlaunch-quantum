import { useEffect, useMemo, useRef, useState } from "react";
import { Link } from "react-router";
import { useT } from "@/lib/i18n";
import { isUnlocked, storedKey, unlockKey, WrongPasswordError } from "@/lib/pq/keystore";
import { cssVar } from "@/lib/theme";
import { Button, cx, Modal } from "./ui";

// Pieces of the post-quantum side used on several pages: the dialog that opens a person's quantum key, and the strip a
// signature is drawn as.

let ask: ((wallet: string) => Promise<boolean>) | undefined;
/** Resolves true once this wallet's quantum key is open: at once when it already is, else after its password. False when
 *  the person gave up, or has no key here. */
export const unlockQuantum = (wallet: string): Promise<boolean> => (isUnlocked(wallet) ? Promise.resolve(true) : (ask?.(wallet) ?? Promise.resolve(false)));

export const pwCls =
  "h-10 w-full min-w-0 rounded-full border border-line bg-panel-2 px-4 text-[14px] text-ink outline-none transition placeholder:text-subtle focus:border-accent disabled:opacity-60";

/** The password dialog. Mounted once, in the layout. */
export function QuantumGate() {
  const t = useT();
  const [asked, setAsked] = useState<{ wallet: string; done: (ok: boolean) => void } | null>(null);
  const [password, setPassword] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    ask = (wallet) =>
      new Promise((done) => {
        setPassword("");
        setError("");
        setAsked((old) => {
          old?.done(false);
          return { wallet, done };
        });
      });
    return () => {
      ask = undefined;
    };
  }, []);
  const finish = (ok: boolean) => {
    asked?.done(ok);
    setAsked(null);
    setPassword("");
  };
  const has = !!asked && !!storedKey(asked.wallet);
  return (
    <Modal open={!!asked} onClose={() => finish(false)} title={t("Quantum key")} width={400}>
      {has ? (
        <form
          className="space-y-3.5"
          onSubmit={async (e) => {
            e.preventDefault();
            if (!asked || !password || busy) return;
            setBusy(true);
            setError("");
            try {
              await unlockKey(asked.wallet, password);
              finish(true);
            } catch (err) {
              setError(err instanceof WrongPasswordError ? t("That is not the password of this key.") : t("The key couldn't be opened. Restore it from your backup file."));
            } finally {
              setBusy(false);
            }
          }}
        >
          <p className="text-[13.5px] leading-relaxed text-muted">{t("Enter the password of your quantum key to sign with it. It stays open in this tab for 15 minutes.")}</p>
          <input type="password" autoFocus autoComplete="current-password" className={pwCls} value={password} onChange={(e) => setPassword(e.target.value)} aria-label={t("Password")} placeholder={t("Password")} />
          {error && (
            <p role="alert" className="text-[12.5px] text-down">
              {error}
            </p>
          )}
          <Button type="submit" className="w-full" disabled={!password || busy}>
            {busy ? t("Opening…") : t("Open the key")}
          </Button>
        </form>
      ) : (
        <div className="space-y-3.5">
          <p className="text-[13.5px] leading-relaxed text-muted">{t("This browser has no quantum key for this wallet. Make one, or restore it from its backup file.")}</p>
          <Link to="/quantum#key" onClick={() => finish(false)} className="inline-block text-[13.5px] font-medium text-accent underline underline-offset-4">
            {t("My quantum key")} →
          </Link>
        </div>
      )}
    </Modal>
  );
}

/** One round of the brute-force search on a strip: guessing, then resting on what was found, ms. */
const HUNT_SEARCH = 3800;
const HUNT_ROUND = HUNT_SEARCH + 2600;
/** A steady random number in 0..1 for a pair of whole numbers. */
const noise = (a: number, b: number) => {
  let h = Math.imul(a + 1, 374761393) ^ Math.imul(b + 1, 668265263);
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  return ((h ^ (h >>> 16)) >>> 0) / 4294967296;
};

/**
 * Bytes as a strip of small squares, the way the ground's lattice is drawn: a signature, or the text it covers. When the
 * bytes change, the squares change over in a wave from left to right. `bad` turns it red. `hunt` plays a brute-force
 * search over it, again and again: every column runs through guesses until it locks on its bytes; a bad one never does.
 */
export function SignatureStrip({ bytes, rows = 8, bad, hunt, className }: { bytes: Uint8Array | null; rows?: number; bad?: boolean; hunt?: boolean; className?: string }) {
  const ref = useRef<HTMLCanvasElement>(null);
  const live = useRef<{ now: Float32Array; tone: number }>({ now: new Float32Array(0), tone: 0 });
  // a new array with the same bytes must not start the wave again
  const mark = useMemo(() => (bytes ? `${bytes.length}:${bytes.slice(0, 32).join()}:${bytes.slice(-16).join()}` : ""), [bytes]);
  useEffect(() => {
    const cv = ref.current;
    const g = cv?.getContext("2d");
    if (!cv || !g) return;
    const colors = [cssVar("--grad-3"), cssVar("--accent"), cssVar("--accent-2")];
    const red = cssVar("--down");
    const still = matchMedia("(prefers-reduced-motion: reduce)").matches;
    const hunting = !!hunt && !!bytes && !still;
    let seen = !hunting;
    let raf = 0;
    let start = 0;
    const draw = (t: number) => {
      const w = cv.clientWidth;
      const h = cv.clientHeight;
      const dpr = Math.min(devicePixelRatio || 1, 2);
      if (cv.width !== Math.round(w * dpr) || cv.height !== Math.round(h * dpr)) {
        cv.width = Math.round(w * dpr);
        cv.height = Math.round(h * dpr);
      }
      g.setTransform(dpr, 0, 0, dpr, 0, 0);
      g.clearRect(0, 0, w, h);
      const cell = h / rows;
      const cols = Math.max(1, Math.floor(w / cell));
      const n = cols * rows;
      const L = live.current;
      if (L.now.length !== n) L.now = new Float32Array(n);
      const at = bytes ? (i: number) => bytes[(i * 7 + ((i / bytes.length) | 0)) % bytes.length] / 255 : () => 0;
      start ||= t;
      const wave = still ? cols * 2 : ((t - start) / 420) * cols;
      let moving = hunting || wave < cols + 8;
      const round = Math.floor((t - start) / HUNT_ROUND);
      const into = (t - start) % HUNT_ROUND;
      L.tone += ((bad ? 1 : 0) - L.tone) * (still ? 1 : 0.2);
      if (Math.abs((bad ? 1 : 0) - L.tone) > 0.02) moving = true;
      for (let x = 0; x < cols; x++) {
        // since when this column has its bytes, ms: below 0 it is still guessing
        const lock = 500 + (HUNT_SEARCH - 500) * (0.6 * (x / cols) + 0.4 * noise(x, round));
        const held = !hunting ? Infinity : bad ? -1 : into < (x / cols) * 350 && round > 0 ? 1e6 : into - lock;
        for (let y = 0; y < rows; y++) {
          const i = x * rows + y;
          if (hunting) {
            const to = held >= 0 ? at(i) : 0.85 * noise(i, Math.floor(t / 85 + noise(i, 7)));
            L.now[i] += (to - L.now[i]) * 0.45;
          } else if (x <= wave) L.now[i] += (at(i) - L.now[i]) * (still ? 1 : 0.35);
          // a column that has just locked lights up
          const v = Math.max(L.now[i], held >= 0 && held < 260 ? 1 - held / 260 : 0);
          if (Math.abs(at(i) - v) > 0.02) moving = true;
          g.globalAlpha = 0.06 + 0.9 * v * v;
          g.fillStyle = L.tone > 0.5 ? red : colors[v > 0.82 ? 2 : v > 0.45 ? 1 : 0];
          g.fillRect(x * cell + 0.5, y * cell + 0.5, cell - 1.2, cell - 1.2);
        }
      }
      g.globalAlpha = 1;
      raf = moving && seen ? requestAnimationFrame(draw) : 0;
    };
    const wake = () => {
      if (!raf) raf = requestAnimationFrame(draw);
    };
    wake();
    const ro = new ResizeObserver(wake);
    ro.observe(cv);
    // the search rests while it is out of sight
    const io = new IntersectionObserver(([e]) => {
      seen = !hunting || e.isIntersecting;
      if (seen) wake();
    });
    io.observe(cv);
    return () => {
      cancelAnimationFrame(raf);
      ro.disconnect();
      io.disconnect();
    };
    // `mark` stands for the bytes
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [mark, bad, rows, hunt]);
  return <canvas ref={ref} aria-hidden className={cx("block w-full", className)} />;
}
