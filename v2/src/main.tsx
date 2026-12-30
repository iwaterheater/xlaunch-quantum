import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { BrowserRouter } from "react-router";
import { restoreWallet } from "@/lib/chain/wallet";
import { I18nProvider, wordsReady } from "@/lib/i18n";
import { App } from "./App";
import "@/styles/index.css";

const queryClient = new QueryClient({
  defaultOptions: { queries: { staleTime: 4_000, refetchOnWindowFocus: false, retry: 1 } },
});

// The last wallet reconnects without a popup.
restoreWallet();

wordsReady.then(() =>
  createRoot(document.getElementById("root")!).render(
    <StrictMode>
      <QueryClientProvider client={queryClient}>
        <I18nProvider>
          <BrowserRouter>
            <App />
          </BrowserRouter>
        </I18nProvider>
      </QueryClientProvider>
    </StrictMode>,
  ),
);
