import { BrowserRouter, Navigate, Route, Routes } from 'react-router-dom';
import { MotionConfig } from 'motion/react';
import { Toaster } from 'sonner';
import { AuthProvider, useAuth } from './context/AuthContext.jsx';
import { SocketProvider } from './hooks/useSocket.js';
import { Layout } from './components/Layout.jsx';
import { ProtectedRoute } from './components/ProtectedRoute.jsx';
import { LandingPage } from './pages/LandingPage.jsx';
import { LoginPage } from './pages/LoginPage.jsx';
import { RegisterPage } from './pages/RegisterPage.jsx';
import { DashboardPage } from './pages/DashboardPage.jsx';
import { SettingsPage } from './pages/SettingsPage.jsx';
import { WarRoomPage } from './pages/WarRoomPage.jsx';
import { RunbooksPage } from './pages/RunbooksPage.jsx';
import { ChaosPage } from './pages/ChaosPage.jsx';
import { SuperAdminPage } from './pages/SuperAdminPage.jsx';

function RootWorkspaceGate() {
  const { isAuthenticated } = useAuth();
  return isAuthenticated ? <Layout /> : <LandingPage />;
}

function SuperAdminRoute() {
  const { user } = useAuth();
  if (!user?.isSuperAdmin) {
    return <Navigate to="/" replace />;
  }
  return <SuperAdminPage />;
}

export default function App() {
  return (
    <MotionConfig reducedMotion="user">
      <AuthProvider>
        <SocketProvider>
          <BrowserRouter>
            <Toaster
              theme="dark"
              position="bottom-right"
              toastOptions={{
                style: {
                  background: '#111113',
                  border: '1px solid #27272a',
                  color: '#f4f4f5',
                  borderRadius: '8px',
                  fontSize: '12px',
                },
              }}
            />
            <Routes>
              <Route path="/overview" element={<LandingPage />} />
              <Route path="/login" element={<LoginPage />} />
              <Route path="/register" element={<RegisterPage />} />

              <Route path="/" element={<RootWorkspaceGate />}>
                <Route index element={<DashboardPage />} />
              </Route>

              <Route
                element={
                  <ProtectedRoute>
                    <Layout />
                  </ProtectedRoute>
                }
              >
                <Route path="/settings" element={<SettingsPage />} />
                <Route path="/runbooks" element={<RunbooksPage />} />
                <Route path="/chaos" element={<ChaosPage />} />
                <Route path="/incidents/:id" element={<WarRoomPage />} />
                <Route path="/super-admin" element={<SuperAdminRoute />} />
              </Route>

              <Route path="*" element={<Navigate to="/" replace />} />
            </Routes>
          </BrowserRouter>
        </SocketProvider>
      </AuthProvider>
    </MotionConfig>
  );
}
