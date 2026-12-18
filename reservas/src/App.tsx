import { BrowserRouter, Navigate, Route, Routes } from 'react-router-dom'
import { AuthProvider } from './auth'
import { Topbar } from './components/Topbar'
import { EncargosPage } from './pages/EncargosPage'
import { HomePage } from './pages/HomePage'
import { StaffPage } from './pages/StaffPage'

export default function App() {
  return (
    <AuthProvider>
      <BrowserRouter>
        <Topbar />
        <Routes>
          <Route path="/" element={<HomePage />} />
          <Route path="/reservas" element={<StaffPage />} />
          <Route path="/encargos" element={<EncargosPage />} />
          <Route path="*" element={<Navigate to="/" replace />} />
        </Routes>
      </BrowserRouter>
    </AuthProvider>
  )
}
