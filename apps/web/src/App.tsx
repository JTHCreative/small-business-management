import { BrowserRouter, Navigate, Route, Routes } from "react-router-dom";
import { AuthProvider, useAuth } from "./auth/AuthProvider";
import { SignIn } from "./auth/SignIn";
import { DesktopSignIn } from "./auth/DesktopSignIn";
import type { ReactNode } from "react";
import { BusinessProvider, hasRole, useBusiness } from "./business/BusinessProvider";
import { BrandPage } from "./brand/BrandPage";
import { ClientPage, ClientsPage } from "./clients/ClientsPage";
import { NewClientPage } from "./clients/NewClientPage";
import { EventPage } from "./events/EventPage";
import { EventsPage } from "./events/EventsPage";
import { Home } from "./home/Home";
import { LegalPage } from "./legal/LegalPage";
import { PartnerPage, PartnersPage } from "./partners/PartnersPage";
import { SocialPage } from "./social/SocialPage";
import { InventoryPage } from "./inventory/InventoryPage";
import { MoneyLayout, ReportsPage } from "./money/MoneyPage";
import { IncomePage } from "./money/IncomePage";
import { ExpensesPage } from "./money/ExpensesPage";
import { PlanningPage } from "./money/PlanningPage";
import { NewProductPage } from "./inventory/NewProductPage";
import { ProductPage } from "./inventory/ProductPage";
import { NewOrderPage } from "./orders/NewOrderPage";
import { OrderPage } from "./orders/OrderPage";
import { OrdersPage } from "./orders/OrdersPage";
import { ConnectionsPage } from "./connections/ConnectionsPage";
import { Settings } from "./pages/Settings";
import { Shell } from "./shell/Shell";
import { ThemeProvider } from "./theme/ThemeProvider";

/** Screens that only make changes are not shown to viewers; the security rules enforce the same thing. */
function StaffOnly({ to, children }: { to: string; children: ReactNode }) {
  const { role } = useBusiness();
  return hasRole(role, "staff") ? <>{children}</> : <Navigate to={to} replace />;
}

function Gate() {
  const { user } = useAuth();
  if (user === undefined) return <main className="fullpage"><p className="muted">Loading…</p></main>;
  if (user === null) return <SignIn />;
  return (
    // Keyed by user so one person's business and layout never carry over to the next sign-in.
    <BusinessProvider key={user.uid}>
      <Routes>
        <Route element={<Shell />}>
          <Route index element={<Home />} />
          <Route path="orders" element={<OrdersPage />} />
          <Route path="orders/new" element={<StaffOnly to="/orders"><NewOrderPage /></StaffOnly>} />
          <Route path="orders/:orderId" element={<OrderPage />} />
          <Route path="events" element={<EventsPage />} />
          <Route path="events/:eventId" element={<EventPage />} />
          <Route path="clients" element={<ClientsPage />} />
          <Route path="clients/new" element={<StaffOnly to="/clients"><NewClientPage /></StaffOnly>} />
          <Route path="clients/:clientId" element={<ClientPage />} />
          <Route path="partners" element={<PartnersPage />} />
          <Route path="partners/:partnerId" element={<PartnerPage />} />
          <Route path="social" element={<SocialPage />} />
          <Route path="brand" element={<BrandPage />} />
          <Route path="legal" element={<StaffOnly to="/"><LegalPage /></StaffOnly>} />
          <Route path="money" element={<StaffOnly to="/"><MoneyLayout /></StaffOnly>}>
            <Route index element={<ReportsPage />} />
            <Route path="income" element={<IncomePage />} />
            <Route path="expenses" element={<ExpensesPage />} />
            <Route path="planning" element={<PlanningPage />} />
          </Route>
          <Route path="inventory" element={<InventoryPage />} />
          <Route path="inventory/new" element={<StaffOnly to="/inventory"><NewProductPage /></StaffOnly>} />
          <Route path="inventory/:productId" element={<ProductPage />} />
          <Route path="connections" element={<ConnectionsPage />} />
          <Route path="settings" element={<Settings />} />
          <Route path="*" element={<Navigate to="/" replace />} />
        </Route>
      </Routes>
    </BusinessProvider>
  );
}

export function App() {
  return (
    <BrowserRouter>
      <AuthProvider>
        <ThemeProvider>
          <Routes>
            {/* Opened in the browser by the Windows program; works signed in or out. */}
            <Route path="desktop-sign-in" element={<DesktopSignIn />} />
            <Route path="*" element={<Gate />} />
          </Routes>
        </ThemeProvider>
      </AuthProvider>
    </BrowserRouter>
  );
}
