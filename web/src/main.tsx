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
import { loadTheRest, page } from "./lib/pages.ts";
import SignIn from "./pages/SignIn.tsx";
import NotFound from "./pages/NotFound.tsx";
import { Today } from "./pages/Today.tsx";

// Browser errors go to Admin → Reports (PARSEC-T-21.2).
installDiagnostics();

const MySettings = page(() => import("./pages/settings/Settings.tsx"), "default");
const Hours = page(() => import("./pages/settings/Hours.tsx"), "default");
const Messages = page(() => import("./pages/settings/Messages.tsx"), "default");
const Steps = page(() => import("./pages/project/Steps.tsx"), "default");
const Changes = page(() => import("./pages/Changes.tsx"), "default");
const Booklet = page(() => import("./pages/project/Booklet.tsx"), "default");
const AddFiles = page(() => import("./pages/AddFiles.tsx"), "AddFiles");
const AddReview = page(() => import("./pages/AddFiles.tsx"), "AddReview");
const Invite = page(() => import("./pages/Invite.tsx"), "default");
const ResetPassword = page(() => import("./pages/ResetPassword.tsx"), "default");
const KitPage = page(() => import("./pages/library/Kit.tsx"), "KitPage");
const NewKit = page(() => import("./pages/library/Kit.tsx"), "NewKit");
const ModelSet = page(() => import("./pages/library/ModelSet.tsx"), "ModelSet");
const AddPrint = page(() => import("./pages/library/AddPrint.tsx"), "AddPrint");
const MakeBin = page(() => import("./pages/library/Bin.tsx"), "MakeBin");
const PlanDrawer = page(() => import("./pages/library/Drawer.tsx"), "PlanDrawer");
const LibraryHome = page(() => import("./pages/library/Home.tsx"), "LibraryHome");
const Inserts = page(() => import("./pages/library/Inserts.tsx"), "Inserts");
const Pieces = page(() => import("./pages/project/Pieces.tsx"), "default");
const Arrange = page(() => import("./pages/project/Arrange.tsx"), "default");
const PlatePage = page(() => import("./pages/project/PlatePage.tsx"), "default");
const Plates = page(() => import("./pages/project/Plates.tsx"), "default");
const ProjectHome = page(() => import("./pages/project/Home.tsx"), "ProjectHome");
const ProjectSetup = page(() => import("./pages/NewProject.tsx"), "default");
const NewProjectStart = page(() => import("./pages/NewProject.tsx"), "NewProjectStart");
const Projects = page(() => import("./pages/Projects.tsx"), "default");
const Settings = page(() => import("./pages/project/Settings.tsx"), "default");
const Share = page(() => import("./pages/Share.tsx"), "default");
const FilamentPage = page(() => import("./pages/filament/Filament.tsx"), "FilamentPage");
const SignUp = page(() => import("./pages/SignUp.tsx"), "default");
const Admin = page(() => import("./pages/Admin.tsx"), "default");
const TwoStepSetup = page(() => import("./pages/TwoStepSetup.tsx"), "default");
const Filament = page(() => import("./pages/project/Filament.tsx"), "default");
const Activity = page(() => import("./pages/project/Activity.tsx"), "default");
const DropOffs = page(() => import("./pages/DropOffs.tsx"), "DropOffs");
const AddPrinter = page(() => import("./pages/AddPrinter.tsx"), "AddPrinter");
const PrinterPage = page(() => import("./pages/PrinterPage.tsx"), "PrinterPage");
const Printers = page(() => import("./pages/Printers.tsx"), "Printers");
const Stats = page(() => import("./pages/stats/Stats.tsx"), "Stats");
loadTheRest();

/** A page that moved: the same address after the question mark. */
const Moved = ({ to }: { to: string }) => <Navigate to={to + useLocation().search} replace />;

// Only in development, so a build leaves it out (PARSEC-T-37.4).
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
            <Suspense>
              <Routes>
                {Gallery && <Route path="/gallery" element={<Gallery />} />}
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
            </Suspense>
          </AskProvider>
        </BrowserRouter>
      </ToastProvider>
    </QueryClientProvider>
  </StrictMode>,
);
