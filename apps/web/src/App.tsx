import { BrowserRouter, Navigate, Route, Routes } from "react-router-dom";
import { AuthProvider, useAuth } from "./auth/AuthProvider";
import { SignIn } from "./auth/SignIn";
import { BusinessProvider } from "./business/BusinessProvider";
import { Home } from "./home/Home";
import { Placeholder, SECTIONS } from "./pages/Placeholder";
import { Settings } from "./pages/Settings";
import { Shell } from "./shell/Shell";
import { ThemeProvider } from "./theme/ThemeProvider";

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
          {SECTIONS.map(({ path, ...props }) => <Route key={path} path={path} element={<Placeholder {...props} />} />)}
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
          <Gate />
        </ThemeProvider>
      </AuthProvider>
    </BrowserRouter>
  );
}
