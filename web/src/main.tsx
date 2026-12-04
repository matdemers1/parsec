import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { StrictMode, type ReactNode } from "react";
import { createRoot } from "react-dom/client";
import { BrowserRouter, Route, Routes } from "react-router-dom";
import { Layout, ProjectGate } from "./components/Layout.tsx";
import "./index.css";
import { ToastProvider } from "./lib/toast.tsx";
import Account from "./pages/Account.tsx";
import Board from "./pages/Board.tsx";
import Build from "./pages/Build.tsx";
import Colours from "./pages/Colours.tsx";
import Home from "./pages/Home.tsx";
import Import from "./pages/Import.tsx";
import ImportReview from "./pages/ImportReview.tsx";
import Invite from "./pages/Invite.tsx";
import { KitPage } from "./pages/Kits.tsx";
import Library, { LibraryIndex } from "./pages/Library.tsx";
import Materials from "./pages/Materials.tsx";
import Parts from "./pages/Parts.tsx";
import PlatePage from "./pages/PlatePage.tsx";
import Projects from "./pages/Projects.tsx";
import Queues from "./pages/Queues.tsx";
import Settings from "./pages/Settings.tsx";
import Share from "./pages/Share.tsx";
import Shelf from "./pages/Shelf.tsx";
import SignIn from "./pages/SignIn.tsx";
import Stock from "./pages/Stock.tsx";
import Timeline from "./pages/Timeline.tsx";

const qc = new QueryClient({ defaultOptions: { queries: { retry: 1, refetchOnWindowFocus: true } } });

const gate = (page: ReactNode) => <ProjectGate>{page}</ProjectGate>;

/** One project's pages: at the root for the default project, and under /p/<slug> for any project (PARSEC-T-5.4). */
const projectPages = (
  <>
    <Route index element={gate(<Home />)} />
    <Route path="queues" element={gate(<Queues />)} />
    <Route path="plates/:id" element={gate(<PlatePage />)} />
    <Route path="parts" element={gate(<Parts />)} />
    <Route path="colours" element={gate(<Colours />)} />
    <Route path="materials" element={gate(<Materials />)} />
    <Route path="import" element={gate(<Import />)} />
    <Route path="import/:id" element={gate(<ImportReview />)} />
    <Route path="stock" element={gate(<Stock />)} />
    <Route path="log" element={gate(<Timeline />)} />
    <Route path="build" element={gate(<Build />)} />
    <Route path="steps" element={gate(<Board />)} />
    <Route path="settings" element={gate(<Settings />)} />
  </>
);

createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <QueryClientProvider client={qc}>
      <ToastProvider>
        <BrowserRouter>
          <Routes>
            <Route path="/signin" element={<SignIn />} />
            <Route path="/invite/:token" element={<Invite />} />
            <Route path="/s/:token" element={<Share />} />
            <Route element={<Layout />}>
              <Route path="/">{projectPages}</Route>
              <Route path="/p/:slug">{projectPages}</Route>
              <Route path="/projects" element={<Projects />} />
              <Route path="/account" element={<Account />} />
              <Route path="/filament" element={<Shelf />} />
              <Route path="/library" element={<LibraryIndex />} />
              <Route path="/library/:slug" element={<Library />} />
              <Route path="/library/:slug/kits/:id" element={<KitPage />} />
              <Route path="*" element={<p className="text-muted">Nothing here.</p>} />
            </Route>
          </Routes>
        </BrowserRouter>
      </ToastProvider>
    </QueryClientProvider>
  </StrictMode>,
);
