import type { ThemeMode } from './app/store'

export type WorkspaceHostMode = 'browser' | 'desktop'

export interface WorkspaceConnection {
  url: string
  token: string
}

export interface WorkspaceHost {
  mode: WorkspaceHostMode
  /** 侧边栏 / 状态条上的数据源文案，例如“本机服务”或“远程”。 */
  connectionLabel: string
  /** 是否显示“手动填写服务器地址 / Token”的表单。 */
  allowManualConnection: boolean
  /** 桌面宿主提供：打开服务诊断窗口。 */
  openDiagnostics?(): void
  /** 桌面宿主由 preload 提供；浏览器宿主可省略（沿用 URL 参数 / localStorage）。 */
  getInitialConnection?(): Promise<WorkspaceConnection | null>
  /** 主题变化时通知宿主（桌面端用于同步原生窗口底色）。 */
  onThemeChange?(theme: ThemeMode): void
}

const defaultHost: WorkspaceHost = {
  mode: 'browser',
  connectionLabel: '远程',
  allowManualConnection: true
}

let currentHost: WorkspaceHost = defaultHost

export function configureWorkspaceHost(host: WorkspaceHost): void {
  currentHost = host
}

export function getWorkspaceHost(): WorkspaceHost {
  return currentHost
}
