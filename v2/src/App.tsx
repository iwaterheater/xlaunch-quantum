import { lazy } from "react";
import { Navigate, Route, Routes, useLocation, useParams } from "react-router";
import { Layout } from "@/components/Layout";
import Landing from "@/pages/Landing";

// Every page lives on one server under its own path. The previous site's addresses (/token/…, /create, /docs, /claim,
// /profile/…) are still the pages' own.
const Tokens = lazy(() => import("@/pages/Tokens"));
const Token = lazy(() => import("@/pages/Token"));
const TokenFees = lazy(() => import("@/pages/TokenFees"));
const Create = lazy(() => import("@/pages/Create"));
const Leaders = lazy(() => import("@/pages/Leaders"));
const Calls = lazy(() => import("@/pages/Calls"));
const Quantum = lazy(() => import("@/pages/Quantum"));
const Claim = lazy(() => import("@/pages/Claim"));
const Docs = lazy(() => import("@/pages/Docs"));
const Legal = lazy(() => import("@/pages/Legal"));
const Profile = lazy(() => import("@/pages/Profile"));
const NotFound = lazy(() => import("@/pages/NotFound"));

/** Sends another name of a page to the page, with its query string (?sort=, ?filter= …). */
function MovedWithQuery({ to }: { to: string }) {
  const { search, hash } = useLocation();
  return <Navigate to={to + search + hash} replace />;
}

/** Sends another name of a page with an address in it to the page. */
function Moved({ to }: { to: (p: Record<string, string | undefined>) => string }) {
  const params = useParams();
  return <Navigate to={to(params)} replace />;
}

export function App() {
  return (
    <Routes>
      <Route element={<Layout />}>
        <Route index element={<Landing />} />
        <Route path="tokens" element={<Tokens />} />
        <Route path="token/:address" element={<Token />} />
        <Route path="token/:address/fees" element={<TokenFees />} />
        <Route path="create" element={<Create />} />
        <Route path="leaders" element={<Leaders />} />
        <Route path="calls" element={<Calls />} />
        <Route path="quantum" element={<Quantum />} />
        <Route path="claim" element={<Claim />} />
        <Route path="docs" element={<Docs />} />
        <Route path="terms" element={<Legal kind="terms" />} />
        <Route path="privacy" element={<Legal kind="privacy" />} />
        <Route path="profile" element={<Profile />} />
        <Route path="profile/:id" element={<Profile />} />

        {/* other names people type or link to */}
        <Route path="explore" element={<MovedWithQuery to="/tokens" />} />
        <Route path="launch" element={<Navigate to="/create" replace />} />
        <Route path="traders" element={<Navigate to="/leaders" replace />} />
        <Route path="u/:address" element={<Moved to={(p) => `/profile/${p.address}`} />} />

        <Route path="*" element={<NotFound />} />
      </Route>
    </Routes>
  );
}
