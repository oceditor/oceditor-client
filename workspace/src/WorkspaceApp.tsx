import { Suspense, lazy, useEffect } from 'react'
import { HashRouter, Navigate, Route, Routes } from 'react-router-dom'
import { useAppStore } from './app/store'
import { AppShell } from './layout/AppShell'
import { Spinner } from './components/ui'

const WelcomePage = lazy(() => import('./pages/Welcome').then((module) => ({ default: module.WelcomePage })))
const OverviewPage = lazy(() => import('./pages/Overview').then((module) => ({ default: module.OverviewPage })))
const CharactersPage = lazy(() =>
  import('./pages/Characters').then((module) => ({ default: module.CharactersPage }))
)
const CharacterEditorPage = lazy(() =>
  import('./pages/Characters').then((module) => ({ default: module.CharacterEditorPage }))
)
const WorldPage = lazy(() => import('./pages/World').then((module) => ({ default: module.WorldPage })))
const WorldEditorPage = lazy(() => import('./pages/World').then((module) => ({ default: module.WorldEditorPage })))
const GraphPage = lazy(() => import('./pages/Graph').then((module) => ({ default: module.GraphPage })))
const TimelinePage = lazy(() => import('./pages/Timeline').then((module) => ({ default: module.TimelinePage })))
const MapsPage = lazy(() => import('./pages/Maps').then((module) => ({ default: module.MapsPage })))
const MapEditorPage = lazy(() => import('./pages/Maps').then((module) => ({ default: module.MapEditorPage })))
const WritePage = lazy(() => import('./pages/Write').then((module) => ({ default: module.WritePage })))
const DocumentEditorPage = lazy(() =>
  import('./pages/Write').then((module) => ({ default: module.DocumentEditorPage }))
)
const AssetsPage = lazy(() => import('./pages/Assets').then((module) => ({ default: module.AssetsPage })))
const VersionsPage = lazy(() => import('./pages/Versions').then((module) => ({ default: module.VersionsPage })))
const TrashPage = lazy(() => import('./pages/Trash').then((module) => ({ default: module.TrashPage })))
const ProjectSettingsPage = lazy(() =>
  import('./pages/Settings').then((module) => ({ default: module.ProjectSettingsPage }))
)
const GlobalSettingsPage = lazy(() =>
  import('./pages/GlobalSettings').then((module) => ({ default: module.GlobalSettingsPage }))
)
const ModTabPage = lazy(() => import('./pages/ModTab').then((module) => ({ default: module.ModTabPage })))
const AdminPage = lazy(() => import('./pages/Admin').then((module) => ({ default: module.AdminPage })))

export function WorkspaceApp() {
  const ready = useAppStore((state) => state.ready)

  useEffect(() => {
    const onBeforeUnload = (event: BeforeUnloadEvent) => {
      const state = useAppStore.getState()
      if (state.saveState === 'dirty' || state.saveState === 'error' || state.pendingCount > 0) {
        event.preventDefault()
        event.returnValue = ''
      }
    }
    window.addEventListener('beforeunload', onBeforeUnload)
    return () => window.removeEventListener('beforeunload', onBeforeUnload)
  }, [])

  if (!ready) {
    return (
      <div className="flex min-h-screen items-center justify-center bg-bg">
        <Spinner label="正在准备本地工作台…" />
      </div>
    )
  }

  return (
    <HashRouter>
      <Suspense fallback={<Spinner />}>
        <Routes>
          <Route path="/" element={<WelcomePage />} />
          <Route path="/settings" element={<GlobalSettingsPage />} />
          <Route path="/admin" element={<AdminPage />} />
          <Route path="/p/:pid" element={<AppShell />}>
            <Route index element={<Navigate to="overview" replace />} />
            <Route path="overview" element={<OverviewPage />} />
            <Route path="characters" element={<CharactersPage />} />
            <Route path="characters/:id" element={<CharacterEditorPage />} />
            <Route path="world" element={<WorldPage />} />
            <Route path="world/:id" element={<WorldEditorPage />} />
            <Route path="graph" element={<GraphPage />} />
            <Route path="timeline" element={<TimelinePage />} />
            <Route path="maps" element={<MapsPage />} />
            <Route path="maps/:mid" element={<MapEditorPage />} />
            <Route path="write" element={<WritePage />} />
            <Route path="write/:did" element={<DocumentEditorPage />} />
            <Route path="assets" element={<AssetsPage />} />
            <Route path="versions" element={<VersionsPage />} />
            <Route path="trash" element={<TrashPage />} />
            <Route path="settings" element={<ProjectSettingsPage />} />
            <Route path="mod/:modId/:tabId" element={<ModTabPage />} />
          </Route>
          <Route path="*" element={<Navigate to="/" replace />} />
        </Routes>
      </Suspense>
    </HashRouter>
  )
}
