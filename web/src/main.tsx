import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { BrowserRouter, Route, Routes } from "react-router-dom";
import { Layout } from "./components/Layout.tsx";
import "./index.css";
import { ToastProvider } from "./lib/toast.tsx";
import Build from "./pages/Build.tsx";
import Colours from "./pages/Colours.tsx";
import Home from "./pages/Home.tsx";
import Parts from "./pages/Parts.tsx";
import PlatePage from "./pages/PlatePage.tsx";
import Queues from "./pages/Queues.tsx";
import Settings from "./pages/Settings.tsx";
import SignIn from "./pages/SignIn.tsx";
import Stock from "./pages/Stock.tsx";
import Timeline from "./pages/Timeline.tsx";

const qc = new QueryClient({ defaultOptions: { queries: { retry: 1, refetchOnWindowFocus: true } } });

createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <QueryClientProvider client={qc}>
      <ToastProvider>
        <BrowserRouter>
          <Routes>
            <Route path="/signin" element={<SignIn />} />
            <Route element={<Layout />}>
              <Route index element={<Home />} />
              <Route path="/queues" element={<Queues />} />
              <Route path="/plates/:id" element={<PlatePage />} />
              <Route path="/parts" element={<Parts />} />
              <Route path="/colours" element={<Colours />} />
              <Route path="/stock" element={<Stock />} />
              <Route path="/log" element={<Timeline />} />
              <Route path="/build" element={<Build />} />
              <Route path="/settings" element={<Settings />} />
              <Route path="*" element={<p className="text-muted">Nothing here.</p>} />
            </Route>
          </Routes>
        </BrowserRouter>
      </ToastProvider>
    </QueryClientProvider>
  </StrictMode>,
);
