// The search for an address that ends in 0196: tries salts until the token's CREATE2 address has the ending. Two
// hashes per try, both over a single 136-byte block: the factory first mixes the creator into the salt
// (keccak(creator, salt)), then the deployer's CREATE2 hashes 0xff ++ deployer ++ that ++ the code's hash. Only the
// salt's last word changes from try to try, so the blocks are patched in place instead of encoded again. The hash is an
// unrolled Keccak-f[1600]. Shared by the Web Worker (vanity.worker.ts) and the main-thread fallback (vanity.ts).

export interface MineJob {
  /** The contract that runs CREATE2 (config/contracts.ts: tokenDeployer, taxDeployer). */
  deployer: `0x${string}`;
  creator: `0x${string}`;
  initCodeHash: `0x${string}`;
  /** The last two bytes of the address, as four hex digits. */
  suffix: string;
}

const words = (b: Uint8Array) => {
  const w = new Int32Array(34);
  for (let i = 0; i < 34; i++) w[i] = b[i * 4] | (b[i * 4 + 1] << 8) | (b[i * 4 + 2] << 16) | (b[i * 4 + 3] << 24);
  return w;
};

function hexBytes(hex: string, len: number): Uint8Array {
  if (!new RegExp(`^0x[0-9a-fA-F]{${len * 2}}$`).test(hex)) throw new Error(`Expected ${len} bytes of hex, got ${hex}`);
  return Uint8Array.from({ length: len }, (_, i) => parseInt(hex.slice(2 + i * 2, 4 + i * 2), 16));
}

/** Returns a function that tries `count` more salts and gives back the first that fits as hex, or null. Every searcher
 *  starts at a random salt of its own. */
export function makeSearcher(job: MineJob): (count: number) => `0x${string}` | null {
  const salt = crypto.getRandomValues(new Uint8Array(32));
  // abi.encode(creator, salt), padded
  const a = new Uint8Array(136);
  a.set(hexBytes(job.creator, 20), 12);
  a.set(salt, 32);
  a[64] = 1;
  a[135] = 128;
  const first = words(a);
  // 0xff ++ deployer ++ (the first hash, bytes 21..52) ++ init code hash, padded
  const b = new Uint8Array(136);
  b[0] = 255;
  b.set(hexBytes(job.deployer, 20), 1);
  b.set(hexBytes(job.initCodeHash, 32), 53);
  b[85] = 1;
  b[135] = 128;
  const second = words(b);
  const keep5 = second[5];
  const keep13 = second[13];
  // the address's last two bytes are the top half of the hash's word 7
  const end = parseInt(job.suffix, 16);
  const want = ((end >>> 8) & 255) | ((end & 255) << 8);
  const h = new Int32Array(8);
  const out = new Int32Array(8);
  let n = first[15];
  return (count) => {
    for (let i = 0; i < count; i++) {
      n = (n + 1) | 0;
      first[15] = n;
      permute(first, h);
      second[5] = keep5 | (h[0] << 8);
      for (let k = 0; k < 7; k++) second[6 + k] = (h[k] >>> 24) | (h[k + 1] << 8);
      second[13] = keep13 | (h[7] >>> 24);
      permute(second, out);
      if (out[7] >>> 16 === want) {
        for (let k = 0; k < 4; k++) salt[28 + k] = (n >>> (8 * k)) & 255;
        return `0x${Array.from(salt, (x) => x.toString(16).padStart(2, "0")).join("")}`;
      }
    }
    return null;
  };
}

// Round constants, as (low, high) 32-bit pairs.
const RC = new Int32Array([1, 0, 32898, 0, 32906, 2147483648, 2147516416, 2147483648, 32907, 0, 2147483649, 0, 2147516545, 2147483648, 32777, 2147483648, 138, 0, 136, 0, 2147516425, 0, 2147483658, 0, 2147516555, 0, 139, 2147483648, 32905, 2147483648, 32771, 2147483648, 32770, 2147483648, 128, 2147483648, 32778, 0, 2147483658, 2147483648, 2147516545, 2147483648, 32896, 2147483648, 2147483649, 0, 2147516424, 2147483648]);

// Keccak-f[1600] over a state whose first 34 words are the block (the rest zero); writes the 256-bit digest.
function permute(t: Int32Array, s: Int32Array): void {
  let r = t[0];
  let o = t[1];
  let l = t[2];
  let c = t[3];
  let p = t[4];
  let m = t[5];
  let h = t[6];
  let i = t[7];
  let f = t[8];
  let N = t[9];
  let b = t[10];
  let x = t[11];
  let g = t[12];
  let Y = t[13];
  let He = t[14];
  let S = t[15];
  let Re = t[16];
  let pe = t[17];
  let Ue = t[18];
  let W = t[19];
  let H = t[20];
  let Ne = t[21];
  let xe = t[22];
  let te = t[23];
  let ve = t[24];
  let ke = t[25];
  let se = t[26];
  let M = t[27];
  let B = t[28];
  let v = t[29];
  let ae = t[30];
  let De = t[31];
  let Ve = t[32];
  let ne = t[33];
  let Z = 0;
  let re = 0;
  let ie = 0;
  let K = 0;
  let Ce = 0;
  let Ee = 0;
  let Se = 0;
  let F = 0;
  let L = 0;
  let R = 0;
  let We = 0;
  let O = 0;
  let $ = 0;
  let $e = 0;
  let q = 0;
  let P = 0;
  for (let J = 0; J < 48; J += 2) {
    const Te = r ^ b ^ H ^ ae ^ Se;
    const he = o ^ x ^ Ne ^ De ^ F;
    const C = l ^ g ^ xe ^ Ve ^ L;
    const Q = c ^ Y ^ te ^ ne ^ R;
    const Ie = p ^ He ^ ve ^ Z ^ We;
    const _ = m ^ S ^ ke ^ re ^ O;
    const G = h ^ Re ^ se ^ ie ^ $;
    const Ae = i ^ pe ^ M ^ K ^ $e;
    const oe = f ^ Ue ^ B ^ Ce ^ q;
    const Me = N ^ W ^ v ^ Ee ^ P;
    const T = oe ^ (C << 1 | Q >>> 31);
    const fe = Me ^ (Q << 1 | C >>> 31);
    const le = Te ^ (Ie << 1 | _ >>> 31);
    const U = he ^ (_ << 1 | Ie >>> 31);
    const be = C ^ (G << 1 | Ae >>> 31);
    const X = Q ^ (Ae << 1 | G >>> 31);
    const y = Ie ^ (oe << 1 | Me >>> 31);
    const ce = _ ^ (Me << 1 | oe >>> 31);
    const k = G ^ (Te << 1 | he >>> 31);
    const ge = Ae ^ (he << 1 | Te >>> 31);
    const de = r ^ T;
    const ye = o ^ fe;
    const me = l ^ le;
    const Be = c ^ U;
    const Fe = me << 1 | Be >>> 31;
    const z = Be << 1 | me >>> 31;
    const Ge = p ^ be;
    const Ye = m ^ X;
    const Ze = Ye << 30 | Ge >>> 2;
    const Ke = Ge << 30 | Ye >>> 2;
    const st = h ^ y;
    const at = i ^ ce;
    const n = st << 28 | at >>> 4;
    const d = at << 28 | st >>> 4;
    const u = f ^ k;
    const w = N ^ ge;
    const I = u << 27 | w >>> 5;
    const ee = w << 27 | u >>> 5;
    const D = b ^ T;
    const qe = x ^ fe;
    const Je = qe << 4 | D >>> 28;
    const Qe = D << 4 | qe >>> 28;
    const Xe = g ^ le;
    const nt = Y ^ U;
    const ze = nt << 12 | Xe >>> 20;
    const Le = Xe << 12 | nt >>> 20;
    const Oe = He ^ be;
    const et = S ^ X;
    const ue = Oe << 6 | et >>> 26;
    const it = et << 6 | Oe >>> 26;
    const Xt = Re ^ y;
    const zt = pe ^ ce;
    const ot = zt << 23 | Xt >>> 9;
    const lt = Xt << 23 | zt >>> 9;
    const es = Ue ^ k;
    const ts = W ^ ge;
    const ct = es << 20 | ts >>> 12;
    const dt = ts << 20 | es >>> 12;
    const ss = H ^ T;
    const as = Ne ^ fe;
    const mt = ss << 3 | as >>> 29;
    const ut = as << 3 | ss >>> 29;
    const ns = xe ^ le;
    const rs = te ^ U;
    const pt = ns << 10 | rs >>> 22;
    const xt = rs << 10 | ns >>> 22;
    const is = ve ^ be;
    const os = ke ^ X;
    const ht = os << 11 | is >>> 21;
    const ft = is << 11 | os >>> 21;
    const ls = se ^ y;
    const cs = M ^ ce;
    const bt = ls << 25 | cs >>> 7;
    const gt = cs << 25 | ls >>> 7;
    const ds = B ^ k;
    const ms = v ^ ge;
    const yt = ms << 7 | ds >>> 25;
    const wt = ds << 7 | ms >>> 25;
    const us = ae ^ T;
    const ps = De ^ fe;
    const jt = ps << 9 | us >>> 23;
    const Nt = us << 9 | ps >>> 23;
    const xs = Ve ^ le;
    const hs = ne ^ U;
    const vt = hs << 13 | xs >>> 19;
    const kt = xs << 13 | hs >>> 19;
    const fs = Z ^ be;
    const bs = re ^ X;
    const Ct = fs << 15 | bs >>> 17;
    const Et = bs << 15 | fs >>> 17;
    const gs = ie ^ y;
    const ys = K ^ ce;
    const St = gs << 21 | ys >>> 11;
    const $t = ys << 21 | gs >>> 11;
    const ws = Ce ^ k;
    const js = Ee ^ ge;
    const Tt = ws << 8 | js >>> 24;
    const It = js << 8 | ws >>> 24;
    const Ns = Se ^ T;
    const vs = F ^ fe;
    const At = Ns << 18 | vs >>> 14;
    const Mt = vs << 18 | Ns >>> 14;
    const ks = L ^ le;
    const Cs = R ^ U;
    const Bt = ks << 2 | Cs >>> 30;
    const Ft = Cs << 2 | ks >>> 30;
    const Es = We ^ be;
    const Ss = O ^ X;
    const Lt = Ss << 29 | Es >>> 3;
    const Ot = Es << 29 | Ss >>> 3;
    const $s = $ ^ y;
    const Ts = $e ^ ce;
    const Pt = Ts << 24 | $s >>> 8;
    const _t = $s << 24 | Ts >>> 8;
    const Is = q ^ k;
    const As = P ^ ge;
    const Ht = Is << 14 | As >>> 18;
    const Rt = As << 14 | Is >>> 18;
    r = de ^ ~ze & ht;
    o = ye ^ ~Le & ft;
    l = ze ^ ~ht & St;
    c = Le ^ ~ft & $t;
    p = ht ^ ~St & Ht;
    m = ft ^ ~$t & Rt;
    h = St ^ ~Ht & de;
    i = $t ^ ~Rt & ye;
    f = Ht ^ ~de & ze;
    N = Rt ^ ~ye & Le;
    b = n ^ ~ct & mt;
    x = d ^ ~dt & ut;
    g = ct ^ ~mt & vt;
    Y = dt ^ ~ut & kt;
    He = mt ^ ~vt & Lt;
    S = ut ^ ~kt & Ot;
    Re = vt ^ ~Lt & n;
    pe = kt ^ ~Ot & d;
    Ue = Lt ^ ~n & ct;
    W = Ot ^ ~d & dt;
    H = Fe ^ ~ue & bt;
    Ne = z ^ ~it & gt;
    xe = ue ^ ~bt & Tt;
    te = it ^ ~gt & It;
    ve = bt ^ ~Tt & At;
    ke = gt ^ ~It & Mt;
    se = Tt ^ ~At & Fe;
    M = It ^ ~Mt & z;
    B = At ^ ~Fe & ue;
    v = Mt ^ ~z & it;
    ae = I ^ ~Je & pt;
    De = ee ^ ~Qe & xt;
    Ve = Je ^ ~pt & Ct;
    ne = Qe ^ ~xt & Et;
    Z = pt ^ ~Ct & Pt;
    re = xt ^ ~Et & _t;
    ie = Ct ^ ~Pt & I;
    K = Et ^ ~_t & ee;
    Ce = Pt ^ ~I & Je;
    Ee = _t ^ ~ee & Qe;
    Se = Ze ^ ~ot & yt;
    F = Ke ^ ~lt & wt;
    L = ot ^ ~yt & jt;
    R = lt ^ ~wt & Nt;
    We = yt ^ ~jt & Bt;
    O = wt ^ ~Nt & Ft;
    $ = jt ^ ~Bt & Ze;
    $e = Nt ^ ~Ft & Ke;
    q = Bt ^ ~Ze & ot;
    P = Ft ^ ~Ke & lt;
    r ^= RC[J];
    o ^= RC[J + 1];
  }
  s[0] = r;
  s[1] = o;
  s[2] = l;
  s[3] = c;
  s[4] = p;
  s[5] = m;
  s[6] = h;
  s[7] = i;
}
