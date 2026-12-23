import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { lazy, StrictMode, Suspense, type ReactNode } from "react";
import { createRoot } from "react-dom/client";
import { BrowserRouter, Navigate, Route, Routes, useLocation } from "react-router-dom";
import { Layout, LegacyRedirect, ProjectGate } from "./components/Layout.tsx";
import { ProjectFrame } from "./components/ProjectFrame.tsx";
import "./index.css";
import { You } from "./components/Account.tsx";
import { AskProvider } from "./components/dialog.tsx";
import { ToastProvider } from "./lib/toast.tsx";
import { installDiagnostics } from "./lib/diag.ts";
import MySettings from "./pages/settings/Settings.tsx";
import Hours from "./pages/settings/Hours.tsx";
import Messages from "./pages/settings/Messages.tsx";
import Steps from "./pages/project/Steps.tsx";
import Changes from "./pages/Changes.tsx";
import Booklet from "./pages/project/Booklet.tsx";
import { AddFiles, AddReview } from "./pages/AddFiles.tsx";
import Invite from "./pages/Invite.tsx";
import ResetPassword from "./pages/ResetPassword.tsx";
import { KitPage, NewKit } from "./pages/library/Kit.tsx";
import { ModelSet } from "./pages/library/ModelSet.tsx";
import { AddPrint } from "./pages/library/AddPrint.tsx";
import { MakeBin } from "./pages/library/Bin.tsx";
import { PlanDrawer } from "./pages/library/Drawer.tsx";
import { LibraryHome } from "./pages/library/Home.tsx";
import { Inserts } from "./pages/library/Inserts.tsx";
import Pieces from "./pages/project/Pieces.tsx";
import Arrange from "./pages/project/Arrange.tsx";
import PlatePage from "./pages/project/PlatePage.tsx";
import Plates from "./pages/project/Plates.tsx";
import { ProjectHome } from "./pages/project/Home.tsx";
import ProjectSetup, { NewProjectStart } from "./pages/NewProject.tsx";
import Projects from "./pages/Projects.tsx";
import Settings from "./pages/project/Settings.tsx";
import Share from "./pages/Share.tsx";
import { FilamentPage } from "./pages/filament/Filament.tsx";
import SignIn from "./pages/SignIn.tsx";
import SignUp from "./pages/SignUp.tsx";
import Admin from "./pages/Admin.tsx";
import TwoStepSetup from "./pages/TwoStepSetup.tsx";
import NotFound from "./pages/NotFound.tsx";
import Filament from "./pages/project/Filament.tsx";
import Activity from "./pages/project/Activity.tsx";
import { Today } from "./pages/Today.tsx";
import { DropOffs } from "./pages/DropOffs.tsx";
import { AddPrinter } from "./pages/AddPrinter.tsx";
import { PrinterPage } from "./pages/PrinterPage.tsx";
import { Printers } from "./pages/Printers.tsx";
import { Stats } from "./pages/stats/Stats.tsx";

// Browser errors go to Admin → Diagnostics (PARSEC-T-21.2).
installDiagnostics();

// Only in development, so a build leaves it out (PARSEC-T-37.4).
/** A page that moved: the same address after the question mark. */
const Moved = ({ to }: { to: string }) => <Navigate to={to + useLocation().search} replace />;

const Gallery = import.meta.env.DEV ? lazy(() => import("./pages/Gallery.tsx").then((m) => ({ default: m.Gallery }))) : null;

const qc = new QueryClient({ defaultOptions: { queries: { retry: 1, refetchOnWindowFocus: true } } });

const gate = (page: ReactNode) => <ProjectGate>{page}</ProjectGate>;

/** One project's pages, under /p/<slug> inside its header and tabs (PARSEC-T-5.4, T-16.2). */
const projectPages = (
  <>
    <Route index element={gate(<ProjectHome />)} />
    <Route path="queues" element={gate(<Plates />)} />
    <Route path="plates/:id" element={gate(<PlatePage />)} />
    <Route path="plates/:id/arrange" element={gate(<Arrange />)} />
    <Route path="parts" element={gate(<Pieces />)} />
    <Route path="colours" element={<Navigate to="../stock" replace />} />
    <Route path="materials" element={<Navigate to="../stock" replace />} />
    <Route path="stock" element={gate(<Filament />)} />
    <Route path="log" element={gate(<Activity />)} />
    <Route path="build" element={gate(<Booklet />)} />
    <Route path="steps" element={gate(<Steps />)} />
    <Route path="settings" element={gate(<Settings />)} />
  </>
);

/** Where the default project's pages used to live, at the site root; they redirect to /p/<slug>/…. */
const LEGACY = ["queues", "plates/:id", "parts", "colours", "materials", "import", "import/:id", "stock", "log", "build", "steps", "settings"];

createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <QueryClientProvider client={qc}>
      <ToastProvider>
        <BrowserRouter>
          <AskProvider>
            <Routes>
              {Gallery && <Route path="/gallery" element={<Suspense><Gallery /></Suspense>} />}
              <Route path="/signin" element={<SignIn />} />
              <Route path="/signup" element={<SignUp />} />
              <Route path="/invite/:token" element={<Invite />} />
              <Route path="/reset/:token" element={<ResetPassword />} />
              <Route path="/two-step" element={<TwoStepSetup />} />
              <Route path="/s/:token" element={<Share />} />
              {LEGACY.map((p) => (
                <Route key={p} path={`/${p}`} element={<LegacyRedirect />} />
              ))}
              <Route element={<Layout />}>
                <Route path="/" element={<Today />} />
                <Route path="/p/:slug" element={<ProjectFrame />}>
                  {projectPages}
                </Route>
                <Route path="/projects" element={<Projects />} />
                <Route path="/projects/new" element={<NewProjectStart />} />
                {/* The guided New project flow (PARSEC-T-6.7): beside the project frame, which a draft has no use for, and
                    so is adding files to a project that's going. */}
                <Route path="/p/:slug/setup" element={<ProjectSetup />} />
                <Route path="/p/:slug/import" element={gate(<AddFiles />)} />
                <Route path="/p/:slug/import/:id" element={gate(<AddReview />)} />
                <Route path="/schedule" element={<Navigate to="/printers?view=schedule" replace />} />
                <Route path="/printers" element={<Printers />} />
                <Route path="/stats" element={<Stats />} />
                <Route path="/printers/new" element={<AddPrinter />} />
                <Route path="/printers/:code" element={<PrinterPage />} />
                <Route path="/dropoffs" element={<DropOffs />} />
                <Route path="/account" element={<MySettings />} />
                <Route path="/account/hours" element={<Hours />} />
                <Route path="/account/messages" element={<Messages />} />
                <Route path="/account/:tab" element={<MySettings />} />
                <Route path="/you" element={<You />} />
                <Route path="/changes" element={<Changes />} />
                <Route path="/admin" element={<Admin />} />
                <Route path="/admin/:tab" element={<Admin />} />
                <Route path="/admin/:tab/:sub" element={<Admin />} />
                <Route path="/filament" element={<FilamentPage />} />
                <Route path="/filament/:tab" element={<FilamentPage />} />
                <Route path="/common" element={<Moved to="/library" />} />
                <Route path="/library" element={<LibraryHome />} />
                <Route path="/library/add" element={<AddPrint />} />
                <Route path="/library/:slug" element={<ModelSet />} />
                <Route path="/library/:slug/bin" element={<MakeBin />} />
                <Route path="/library/:slug/inserts" element={<Inserts />} />
                <Route path="/library/:slug/new-kit" element={<NewKit />} />
                <Route path="/library/:slug/plan" element={<PlanDrawer />} />
                <Route path="/library/:slug/kits/:id" element={<KitPage />} />
                <Route path="*" element={<NotFound />} />
              </Route>
            </Routes>
          </AskProvider>
        </BrowserRouter>
      </ToastProvider>
    </QueryClientProvider>
  </StrictMode>,
);
