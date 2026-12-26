import { HashRouter, Navigate, Route, Routes } from 'react-router-dom'
import { AppLayout } from './components/layout/AppLayout'
import { ThemeProvider } from './components/theme-provider'
import DashboardPage from './pages/DashboardPage'
import AccountsPage from './pages/AccountsPage'
import PagesPage from './pages/PagesPage'
import BrowserManagerPage from './pages/BrowserManagerPage'
import MediaLibraryPage from './pages/MediaLibraryPage'
import ReelsManagerPage from './pages/ReelsManagerPage'
import PostManagerPage from './pages/PostManagerPage'
import StoryManagerPage from './pages/StoryManagerPage'
import SchedulerPage from './pages/SchedulerPage'
import HistoryPage from './pages/HistoryPage'
import AutomationPage from './pages/AutomationPage'
import AnalyticsPage from './pages/AnalyticsPage'
import SettingsPage from './pages/SettingsPage'

export default function App() {
  return (
    <ThemeProvider>
      <HashRouter>
        <Routes>
          <Route element={<AppLayout />}>
            <Route path="/" element={<DashboardPage />} />
            <Route path="/accounts" element={<AccountsPage />} />
            <Route path="/pages" element={<PagesPage />} />
            <Route path="/browser" element={<BrowserManagerPage />} />
            <Route path="/media" element={<MediaLibraryPage />} />
            <Route path="/reels" element={<ReelsManagerPage />} />
            <Route path="/posts" element={<PostManagerPage />} />
            <Route path="/stories" element={<StoryManagerPage />} />
            <Route path="/scheduler" element={<SchedulerPage />} />
            <Route path="/history" element={<HistoryPage />} />
            <Route path="/automation" element={<AutomationPage />} />
            <Route path="/analytics" element={<AnalyticsPage />} />
            <Route path="/settings" element={<SettingsPage />} />
            <Route path="*" element={<Navigate to="/" replace />} />
          </Route>
        </Routes>
      </HashRouter>
    </ThemeProvider>
  )
}
